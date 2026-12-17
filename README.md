# 3D 模型预览器 v2

在线体验：https://3d.geekhuang.com/ （支持上传模型生成分享链接，单文件 ≤ 1GB）

许可证：MIT（见 LICENSE）。

纯前端静态网页：拖拽或选择本地 3D 模型即可预览。基于 **Vite + three.js**，STEP/IGES 通过本地打包的 `occt-import-js` WASM 解析，**无运行时 CDN**，`dist/` 可完全离线使用。

## 功能

### 基础（保留自 v1）

- 拖拽或按钮选择文件加载模型；多文件时只加载第一个并提示
- 支持格式：`stl` / `obj`（可同批带 `.mtl`）/ `3mf` / `ply` / `glb` / `gltf` / **`fbx`** / `step` / `stp` / `iges` / `igs`
- OrbitControls：左键旋转、滚轮缩放、右键平移；画布上滚轮不滚动页面
- 工具栏：打开、示例、重置视角、网格与坐标轴、自动旋转、控制面板开关、深浅色主题
- 左下角信息面板：文件名、三角面数、顶点数、包围盒尺寸、加载耗时
- 加载遮罩与中文错误提示；「示例」按钮加载内置 ASCII 立方体 STL
- 内联 SVG 图标（不依赖 emoji）；深浅主题可读

### v2 新增

1. **视角控制**（右侧面板）  
   预设：前 / 后 / 左 / 右 / 顶 / 底 / 等轴；也可输入水平角、仰角后「应用视角」。

2. **单平面任意角度剖切**  
   方位角、倾角、偏移滑杆 + 翻转；可开关剖切与平面辅助（PlaneHelper）。  
   封闭实体使用模板缓冲（stencil back/front + 封口平面）封口；非封闭网格仍可剖切但不封口，并给出中文提示。

3. **表面两点测距**  
   测量模式开关；射线吸附模型表面，画线段与端点；支持多条记录与清除。  
   单位 mm / cm / m 切换，约定 **1 模型单位 = 1 mm**。

4. **零件列表与爆炸图**  
   多 Mesh 装配显示零件列表（显隐 / 隔离 / 全部显示）；滑条 0–1 爆炸 + 自动播放。  
   单零件模型提示无装配结构，不显示爆炸控件。

5. **四种显示模式**  
   线框 / 半透明 / 着色 / 材质。材质模式优先显示自带贴图/顶点色等；若无贴图则回退着色并提示。

6. **FBX 与动画**  
   按需动态加载 `FBXLoader`（打进 `dist`，无 CDN）。  
   glTF/FBX 含 `AnimationClip` 时显示动画区：片段选择、播放/暂停、进度条 seek、倍速 0.5× / 1× / 2×，循环播放。

7. **可折叠右侧控制面板**  
   分组：视角、显示、剖切、测量、零件/爆炸、动画；移动端默认可收起。

8. **云端上传分享**（可选，需后端 `/api`）  
   健康探测通过后显示「上传分享」；深链 `/m/<id>` 或 `?m=<id>` 自动加载云端模型。离线环境自动隐藏。

## 目录结构

```
.
├── index.html
├── package.json          # v2.0.0
├── vite.config.js        # base: '/'，产物输出到 dist/
├── public/
│   ├── samples/cube.stl
│   └── wasm/             # occt WASM（构建时写入）
├── scripts/copy-wasm.js
├── src/
│   ├── main.js           # UI 与交互
│   ├── viewer.js         # 场景 / 剖切封口 / 测距 / 爆炸 / 动画
│   ├── loaders.js        # 各格式加载器（含按需 FBX）
│   └── style.css
├── dist/                 # npm run build 产物
├── docs-screenshots/     # 冒烟截图
├── SPEC.md / SPEC_V2.md
└── fpkbuild/
```

## 开发与构建

```bash
export PATH="/var/apps/nodejs_v24/target/bin:$PATH"
# 可选镜像：
# npm config set registry https://registry.npmmirror.com

npm install
npm run build        # 生成 dist/
```

## 部署

1. `npm run build` 得到 `dist/`。
2. 将整个 `dist` 交给任意静态服务器（站点根路径）。
3. `base: '/'`，适合挂在站点根（如 `https://3d.geekhuang.com/`）或 fpk 的 8901 根路径。
4. 确认 `dist/wasm/occt-import-js.js`、`.wasm` 与 `dist/samples/cube.stl` 存在。

本地验证（注意：不要长时间阻塞挂起 http.server；用完即退）：

```bash
cd dist && timeout 8 python3 -m http.server 8901 --bind 127.0.0.1
# 另开浏览器访问 http://127.0.0.1:8901/
```

## 云端部署（3d.geekhuang.com）

生产站点用 nginx 托管 `dist/`，并将 `/api/` 反代到后端。前端只发相对路径 `/api/...`，不硬编码域名。

### 后端接口约定

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/health` | 探测云端是否可用，成功返回 `{"ok":true}` |
| `POST` | `/api/upload` | 原始二进制上传（`Content-Type: application/octet-stream`），请求头 `X-File-Name: encodeURIComponent(文件名)`，**无 multipart** |
| `GET` | `/api/model/{id}` | 模型元信息：`id` / `name` / `size` / `ext` / `created` |
| `GET` | `/api/model/{id}/file` | 模型文件二进制 |

上传成功 `200`：`{"id","name","size","link"}`；失败非 2xx：`{"detail":"中文原因"}`（如 413 超 1G、415 格式不支持）。

### 前端行为

- **启动探测**：页面加载时对 `/api/health` 做约 2 秒超时探测；仅当可用时显示「上传分享」按钮。
- **离线自动隐藏**：探测失败时完全不显示任何云端 UI，也不再发 `/api` 请求，行为与纯离线工具一致。
- **上传分享**：前端校验文件 ≤ **1 GiB**（1,073,741,824 字节），超限中文提示且不发请求；用 `XMLHttpRequest` 上传并显示百分比进度；成功弹出分享面板（完整链接、「复制链接」、「关闭」）。
- **分享链接**：优先使用接口返回的 `link`，否则回退为 `location.origin + /m/{id}`。
- **深链**：支持 `/m/<id>`（nginx 需回 `index.html`）与查询参数 `?m=<id>`；拉取元信息与文件后走现有本地加载流程；深链页提供「复制链接」。
- 深链页提供「下载模型」按钮（`/api/model/{id}/file?dl=1`，`Content-Disposition: attachment`），可直接取回原始文件。
- 云端文案全中文；不涉及登录；v2 剖切 / 测距 / 爆炸 / FBX 动画 / 显示模式等功能全部保留。


## 后端（七牛私桶同步）

`server/server.py` 是 FastAPI 后端，供 `https://3d.geekhuang.com` 的 `/api/` 使用，实现：

- `POST /api/upload` 原始二进制流式接收，单文件上限 1 GiB，格式白名单（stl/obj/3mf/ply/glb/gltf/fbx/step/stp/iges/igs），无口令；
- 文件先写到香港服务器本地目录，后台线程用 S3 协议（`s3.cn-south-1.qiniucs.com`）分片同步到七牛**私有桶**（`geekhuang-3d-models`，不绑定公开域名）；
- 本地文件保留 1 天后自动清理（后台线程每 30 秒检查并重试未完成的同步），元数据保留在 SQLite；
- 链接 `/api/model/{id}/file` 支持 Range（`206`）：本地已清理后自动从七牛私有桶回源流式取回，分享链接不会过期；
- 上传需经 nginx 关闭请求缓冲（`proxy_request_buffering off`）与 `client_max_body_size 1025m`，`/api/upload` 超时设长。

部署示例（不包含任何密钥）：

```bash
python3 -m venv .venv && .venv/bin/pip install -r server/requirements.txt
cp server/env.example server/env            # 修改站点域名 / 数据目录 / 桶
cp server/qiniu_creds.ini.example server/qiniu_creds.ini   # 两行：ac=... sk=...，chmod 600
cd server && ../.venv/bin/uvicorn server:app --host 127.0.0.1 --port 18450
```

systemd、nginx 配置模板见 `server/`。七牛 AK/SK 只存服务器本地文件，未入库。

## 冒烟检查（v2）

本机构建后用 Playwright 短时服务实测（`PLAYWRIGHT_BROWSERS_PATH` 指向本机浏览器缓存）：

- 加载示例 `cube.stl` 成功（12 三角面 / 36 顶点）
- 封闭实体判定为封闭；开启剖切后无页面报错（模板封口路径生效）
- 显示模式线框 / 半透明 / 着色 / 材质可切换；无贴图时材质回退到着色并提示
- 测量模式两点点击可生成一条距离记录
- 截图：`docs-screenshots/v2-smoke.png`

## 已知限制

- OBJ 材质贴图若引用外部图片路径，本地选文件通常无法解析贴图
- 超大 STEP/IGES 三角化可能较慢或占内存
- 非封闭 / 非流形网格剖切不封口（界面会提示）
- 爆炸图仅在多 Mesh 装配时可用
- 动画控件仅在模型含 AnimationClip 时显示

## 许可说明

- three.js：MIT
- occt-import-js / Open CASCADE：请遵循其 npm 包内附带的许可证文件
