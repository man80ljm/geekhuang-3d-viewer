#!/usr/bin/env python3
"""3d.geekhuang.com 模型上传/取回后端（FastAPI）。
本地按 1 天保留，文件同步进七牛私有桶 geekhuang-3d-models；链接永久可用（从七牛回源）。
"""
import os, re, time, uuid, sqlite3, threading, logging, json
from pathlib import Path
from urllib.parse import quote, unquote

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import JSONResponse, StreamingResponse, Response

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("model3d")

BASE = Path(__file__).resolve().parent
DATA = Path(os.environ.get("M3D_DATA", "/data/geekhuang-3d/data"))
UPLOADS = DATA / "uploads"
DB_PATH = DATA / "models.db"
BUCKET = os.environ.get("QINIU_BUCKET", "geekhuang-3d-models")
S3_ENDPOINT = os.environ.get("S3_ENDPOINT", "https://s3.cn-south-1.qiniucs.com")
PUBLIC_BASE = os.environ.get("PUBLIC_BASE", "https://3d.geekhuang.com").rstrip("/")
LIMIT = 1073741824  # 1 GiB
TTL = 24 * 3600
ALLOWED = {"stl", "obj", "3mf", "ply", "glb", "gltf", "fbx", "step", "stp", "iges", "igs"}
MIME = {
    "stl": "model/stl", "obj": "text/plain; charset=utf-8", "3mf": "model/3mf",
    "ply": "application/octet-stream", "glb": "model/gltf-binary", "gltf": "model/gltf+json",
    "fbx": "application/octet-stream", "step": "application/step", "stp": "application/step",
    "iges": "model/iges", "igs": "model/iges",
}

UPLOADS.mkdir(parents=True, exist_ok=True)
DB = sqlite3.connect(DB_PATH, check_same_thread=False)
DB.execute("""CREATE TABLE IF NOT EXISTS models(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, ext TEXT NOT NULL,
  created REAL NOT NULL, key TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0, synced_at REAL)""")
DB.commit()
LOCK = threading.Lock()
WAKE = threading.Event()

_ak = _sk = None
def creds():
    global _ak, _sk
    if _ak is None:
        p = BASE / "qiniu_creds.ini"
        d = {}
        for line in p.read_text().splitlines():
            if "=" in line:
                k, v = line.split("=", 1)
                d[k.strip()] = v.strip()
        _ak, _sk = d.get("ac") or d.get("ak"), d.get("sk")
    return _ak, _sk

def s3():
    ak, sk = creds()
    return boto3.client("s3", endpoint_url=S3_ENDPOINT, aws_access_key_id=ak, aws_secret_access_key=sk,
                        region_name="cn-south-1",
                        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                                      retries={"max_attempts": 3, "mode": "standard"}))

def safe_name(raw: str) -> tuple[str, str]:
    name = (raw or "model").replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip() or "model"
    base, _, ext = name.rpartition(".")
    ext = ext.lower()
    if not base or not ext:
        return name[:120], ""
    return (base[:120] + "." + ext), ext

def row_dict(r):
    return {"id": r[0], "name": r[1], "size": r[2], "ext": r[3], "created": r[4]}

def local_path(mid, ext):
    return UPLOADS / f"{mid}.{ext}"

def get_model(mid):
    with LOCK:
        return DB.execute("SELECT id,name,size,ext,created,key,synced FROM models WHERE id=?", (mid,)).fetchone()

def parse_range(h, total):
    if not h or not h.startswith("bytes="):
        return None
    m = re.match(r"bytes=(\d*)-(\d*)$", h.split(",")[0].strip())
    if not m:
        return None
    a, b = m.group(1), m.group(2)
    if a == "" and b == "":
        return None
    if a == "":
        n = int(b)
        if n <= 0: return None
        start, end = max(0, total - n), total - 1
    else:
        start = int(a)
        end = min(int(b), total - 1) if b else total - 1
    if start > end or start >= total:
        return None
    return start, end

def file_iter(path, start=0, length=None, chunk=1 << 20):
    with open(path, "rb") as f:
        if start:
            f.seek(start)
        left = length
        while True:
            n = chunk if left is None else min(chunk, left)
            if n <= 0: break
            b = f.read(n)
            if not b: break
            if left is not None: left -= len(b)
            yield b

def s3_iter(body, length=None, chunk=1 << 20):
    it = body.iter_chunks(chunk_size=chunk)
    left = length
    for b in it:
        if left is not None:
            if left <= 0: break
            if len(b) > left: b = b[:left]
            left -= len(b)
        yield b

app = FastAPI()

@app.get("/api/health")
def health():
    return {"ok": True}

@app.post("/api/upload")
async def upload(request: Request):
    name, ext = safe_name(unquote(request.headers.get("x-file-name", "")))
    if not ext or ext not in ALLOWED:
        raise HTTPException(415, "不支持的文件格式，请上传 " + "/".join(sorted(ALLOWED)))
    try:
        clen = int(request.headers.get("content-length", "0"))
    except ValueError:
        clen = 0
    if clen > LIMIT:
        raise HTTPException(413, "文件超过 1GB 上限")
    if clen == 0:
        raise HTTPException(400, "缺少文件或 Content-Length")
    mid = uuid.uuid4().hex[:12]
    tmp = UPLOADS / f".{mid}.part"
    total = 0
    try:
        with open(tmp, "wb") as f:
            async for chunk in request.stream():
                if not chunk:
                    continue
                total += len(chunk)
                if total > LIMIT:
                    raise HTTPException(413, "文件超过 1GB 上限")
                f.write(chunk)
        if total != clen:
            raise HTTPException(400, "上传中断，文件不完整")
        final = local_path(mid, ext)
        os.replace(tmp, final)
    except HTTPException:
        tmp.unlink(missing_ok=True)
        raise
    except Exception as e:
        tmp.unlink(missing_ok=True)
        log.exception("upload failed")
        raise HTTPException(500, "保存失败，请重试")
    key = f"models/{mid}/{name}"
    with LOCK:
        DB.execute("INSERT INTO models(id,name,size,ext,created,key) VALUES(?,?,?,?,?,?)",
                   (mid, name, total, ext, time.time(), key))
        DB.commit()
    WAKE.set()
    return {"id": mid, "name": name, "size": total, "link": f"{PUBLIC_BASE}/m/{mid}"}

@app.get("/api/model/{mid}")
def meta(mid: str):
    r = get_model(mid)
    if not r:
        raise HTTPException(404, "模型不存在或链接已失效")
    return row_dict(r)

@app.get("/api/model/{mid}/file")
def get_file(mid: str, request: Request, dl: str = ""):
    r = get_model(mid)
    if not r:
        raise HTTPException(404, "模型不存在或链接已失效")
    _, name, size, ext, _, key, synced = r
    lp = local_path(mid, ext)
    ctype = MIME.get(ext, "application/octet-stream")
    fn = quote(name)
    disp = "attachment" if dl else "inline"
    base_headers = {"Accept-Ranges": "bytes", "Content-Type": ctype,
                    "Content-Disposition": f"{disp}; filename*=UTF-8''{fn}",
                    "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*"}
    rng = parse_range(request.headers.get("range"), size)
    def headers_for(start, end):
        h = dict(base_headers)
        if rng:
            h["Content-Range"] = f"bytes {start}-{end}/{size}"
        h["Content-Length"] = str(end - start + 1)
        return h
    if lp.exists():
        start, end = rng if rng else (0, size - 1)
        return StreamingResponse(file_iter(lp, start, end - start + 1), status_code=206 if rng else 200,
                                 headers=headers_for(start, end))
    if not synced:
        raise HTTPException(503, "模型正在同步到云端，请稍后再试")
    try:
        kw = {"Bucket": BUCKET, "Key": key}
        if rng:
            kw["Range"] = f"bytes={rng[0]}-{rng[1]}"
        obj = s3().get_object(**kw)
        if rng:
            start, end = rng
        else:
            start, end = 0, size - 1
            cl = int(obj.get("ContentLength", size))
            end = max(0, cl - 1)
            if cl != size:
                size = cl
        return StreamingResponse(s3_iter(obj["Body"], end - start + 1),
                                 status_code=206 if rng else 200,
                                 headers=headers_for(start, end))
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        log.error("qiniu get failed %s %s", mid, e)
        if code in ("NoSuchKey", "404"):
            raise HTTPException(404, "云端文件不存在")
        raise HTTPException(502, "云端取回失败，请稍后再试")
    except Exception as e:
        log.exception("qiniu get error")
        raise HTTPException(502, "云端取回失败，请稍后再试")

@app.get("/m/{mid}")
def spa(mid: str):
    # nginx 负责返回 index.html；直连后端时给个提示
    return JSONResponse({"link": f"{PUBLIC_BASE}/m/{mid}"})

def sync_one(r):
    mid, name, size, ext, created, key, synced = r
    lp = local_path(mid, ext)
    if not lp.exists():
        return
    try:
        with open(lp, "rb") as f:
            ctype = MIME.get(ext, "application/octet-stream")
            s3().upload_fileobj(f, BUCKET, key, ExtraArgs={"ContentType": ctype})
        with LOCK:
            DB.execute("UPDATE models SET synced=1, synced_at=?, tries=tries+1 WHERE id=?", (time.time(), mid))
            DB.commit()
        log.info("synced %s -> %s (%d bytes)", mid, key, size)
    except Exception as e:
        with LOCK:
            DB.execute("UPDATE models SET tries=tries+1 WHERE id=?", (mid,))
            DB.commit()
        log.error("sync failed %s: %s", mid, e)

def worker():
    last_clean = 0
    while True:
        WAKE.wait(timeout=30)
        WAKE.clear()
        try:
            with LOCK:
                pend = DB.execute("SELECT id,name,size,ext,created,key,synced FROM models WHERE synced=0 ORDER BY created").fetchall()
            for r in pend:
                sync_one(r)
            now = time.time()
            if now - last_clean > 120:
                last_clean = now
                with LOCK:
                    old = DB.execute("SELECT id,name,size,ext,created,key,synced FROM models WHERE created < ?", (now - TTL,)).fetchall()
                for r in old:
                    mid, name, size, ext, created, key, synced = r
                    if not synced:
                        sync_one(r)
                        rr = get_model(mid)
                        synced = rr[6] if rr else 0
                    if synced:
                        lp = local_path(mid, ext)
                        if lp.exists():
                            lp.unlink()
                            log.info("local expired removed %s", mid)
                # 清理超时 .part
                for p in UPLOADS.glob(".*.part"):
                    try:
                        if now - p.stat().st_mtime > 3600: p.unlink()
                    except OSError:
                        pass
        except Exception:
            log.exception("worker loop")

threading.Thread(target=worker, name="sync-cleaner", daemon=True).start()
