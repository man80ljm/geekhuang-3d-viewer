/**
 * 3D 模型预览器入口：拖拽/选择加载、工具栏、右侧面板、主题
 */
import './style.css';
import { Viewer } from './viewer.js';
import { loadModelFile, SUPPORTED_EXT } from './loaders.js';

const canvas = document.getElementById('viewport');
const viewer = new Viewer(canvas);

const els = {
  open: document.getElementById('btn-open'),
  sample: document.getElementById('btn-sample'),
  reset: document.getElementById('btn-reset'),
  grid: document.getElementById('btn-grid'),
  autorotate: document.getElementById('btn-autorotate'),
  panel: document.getElementById('btn-panel'),
  theme: document.getElementById('btn-theme'),
  sidePanel: document.getElementById('side-panel'),
  fileInput: document.getElementById('file-input'),
  dropHint: document.getElementById('drop-hint'),
  toast: document.getElementById('toast'),
  loading: document.getElementById('loading'),
  loadingText: document.getElementById('loading-text'),
  name: document.getElementById('info-name'),
  faces: document.getElementById('info-faces'),
  verts: document.getElementById('info-verts'),
  bbox: document.getElementById('info-bbox'),
  time: document.getElementById('info-time'),
  viewPresets: document.getElementById('view-presets'),
  viewAz: document.getElementById('view-az'),
  viewEl: document.getElementById('view-el'),
  viewApply: document.getElementById('btn-view-apply'),
  displayModes: document.getElementById('display-modes'),
  displayHint: document.getElementById('display-hint'),
  clipEnabled: document.getElementById('clip-enabled'),
  clipHelper: document.getElementById('clip-helper'),
  clipAz: document.getElementById('clip-az'),
  clipEl: document.getElementById('clip-el'),
  clipOff: document.getElementById('clip-off'),
  clipAzVal: document.getElementById('clip-az-val'),
  clipElVal: document.getElementById('clip-el-val'),
  clipOffVal: document.getElementById('clip-off-val'),
  clipFlip: document.getElementById('btn-clip-flip'),
  clipHint: document.getElementById('clip-hint'),
  measure: document.getElementById('btn-measure'),
  measureUnit: document.getElementById('measure-unit'),
  measureList: document.getElementById('measure-list'),
  measureClear: document.getElementById('btn-measure-clear'),
  partsHint: document.getElementById('parts-hint'),
  partsList: document.getElementById('parts-list'),
  partsAll: document.getElementById('btn-parts-all'),
  explodeControls: document.getElementById('explode-controls'),
  explodeSlider: document.getElementById('explode-slider'),
  explodeVal: document.getElementById('explode-val'),
  explodePlay: document.getElementById('btn-explode-play'),
  sectionAnim: document.getElementById('section-anim'),
  animClip: document.getElementById('anim-clip'),
  animPlay: document.getElementById('btn-anim-play'),
  animSpeed: document.getElementById('anim-speed'),
  animProgress: document.getElementById('anim-progress'),
  upload: document.getElementById('btn-upload'),
  download: document.getElementById('btn-download'),
  copyLink: document.getElementById('btn-copy-link'),
  uploadInput: document.getElementById('upload-input'),
  sharePanel: document.getElementById('share-panel'),
  shareLink: document.getElementById('share-link'),
  shareCopy: document.getElementById('btn-share-copy'),
  shareClose: document.getElementById('btn-share-close'),
};

/** 1 GiB 前端上传上限 */
const MAX_UPLOAD_BYTES = 1073741824;

let toastTimer = 0;
let dragDepth = 0;
let animSeeking = false;
let clipOffsetScale = 1;
/** 云端 API 是否可用；离线环境保持 false，不发后续 /api 请求 */
let cloudEnabled = false;
/** 深链分享 URL（仅深链页有值） */
let deepShareUrl = '';
/** 当前已加载模型的原始 File，可直接上传分享而无需重新选择/解析 */
let currentModelFile = null;
/** 当前模型的分享链接：深链模型或已上传模型可直接复用 */
let currentModelShareUrl = '';

function formatNum(n) {
  return Number(n).toLocaleString('zh-CN');
}

function formatSize(v) {
  const f = (x) => {
    const a = Math.abs(x);
    if (a >= 100) return x.toFixed(1);
    if (a >= 1) return x.toFixed(2);
    return x.toFixed(3);
  };
  return `${f(v.x)} × ${f(v.y)} × ${f(v.z)}`;
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  els.toast.hidden = false;
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, isError ? 6000 : 3500);
}

function setLoading(on, text = '正在加载…') {
  els.loading.hidden = !on;
  els.loadingText.textContent = text;
}

function updateInfo({ name, triangles, vertices, size, ms }) {
  els.name.textContent = name || '—';
  els.faces.textContent = triangles != null ? formatNum(triangles) : '—';
  els.verts.textContent = vertices != null ? formatNum(vertices) : '—';
  els.bbox.textContent = size ? formatSize(size) : '—';
  els.time.textContent = ms != null ? `${ms.toFixed(0)} ms` : '—';
}

function isSupportedName(name) {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return SUPPORTED_EXT.includes(ext);
}

function refreshMeasureList() {
  els.measureList.innerHTML = '';
  viewer.measurements.forEach((m, i) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = `#${i + 1}  ${viewer.formatDistance(m.distanceMm)}`;
    li.appendChild(span);
    els.measureList.appendChild(li);
  });
}

function refreshPartsUI(parts) {
  els.partsList.innerHTML = '';
  const multi = parts && parts.length > 1;
  if (!parts || parts.length === 0) {
    els.partsHint.hidden = false;
    els.partsHint.textContent = '尚未加载模型';
    els.explodeControls.hidden = true;
    return;
  }
  if (!multi) {
    els.partsHint.hidden = false;
    els.partsHint.textContent = '该模型没有装配结构（单零件），爆炸图不可用';
    els.explodeControls.hidden = true;
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = parts[0].name;
    li.appendChild(span);
    els.partsList.appendChild(li);
    return;
  }

  els.partsHint.hidden = true;
  els.explodeControls.hidden = false;
  parts.forEach((p) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = p.name;
    span.title = p.name;
    const vis = document.createElement('button');
    vis.type = 'button';
    vis.textContent = '显隐';
    vis.addEventListener('click', () => {
      const part = viewer.parts.find((x) => x.id === p.id);
      if (!part) return;
      viewer.setPartVisible(p.id, !part.visible);
    });
    const iso = document.createElement('button');
    iso.type = 'button';
    iso.textContent = '隔离';
    iso.addEventListener('click', () => viewer.isolatePart(p.id));
    li.append(span, vis, iso);
    els.partsList.appendChild(li);
  });
}

function refreshAnimUI(animations) {
  const has = animations && animations.length > 0;
  els.sectionAnim.hidden = !has;
  if (!has) return;

  els.animClip.innerHTML = '';
  animations.forEach((clip, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = clip.name || `片段 ${i + 1}`;
    els.animClip.appendChild(opt);
  });
  els.animPlay.textContent = '暂停';
  els.animPlay.setAttribute('aria-pressed', 'true');
  els.animPlay.classList.add('is-active');
  els.animProgress.value = '0';
}

function syncClipOffsetRange(size) {
  const maxDim = Math.max(size?.x || 1, size?.y || 1, size?.z || 1, 1);
  clipOffsetScale = maxDim / 100;
  els.clipOff.min = '-100';
  els.clipOff.max = '100';
  els.clipOff.value = '0';
  els.clipOffVal.textContent = '0';
}

function onModelLoaded(stats, fileName, ms) {
  updateInfo({
    name: fileName,
    triangles: stats.triangles,
    vertices: stats.vertices,
    size: stats.size,
    ms,
  });
  syncClipOffsetRange(stats.size);
  refreshPartsUI(stats.parts);
  refreshAnimUI(stats.animations);

  els.clipEnabled.checked = false;
  viewer.setClippingEnabled(false);
  els.clipHint.hidden = stats.isClosed;
  if (!stats.isClosed) {
    els.clipHint.hidden = false;
    els.clipHint.classList.add('is-warn');
    els.clipHint.textContent = '提示：该模型不是封闭实体，剖切将不进行封口';
  } else {
    els.clipHint.classList.remove('is-warn');
    els.clipHint.textContent = '';
  }

  els.displayHint.hidden = true;
  els.explodeSlider.value = '0';
  els.explodeVal.textContent = '0';
  viewer.setExplodeAmount(0);
  viewer.setExplodePlaying(false);
  els.explodePlay.classList.remove('is-active');
  els.explodePlay.setAttribute('aria-pressed', 'false');

  // 默认着色
  setDisplayModeUI('shaded');
  viewer.setDisplayMode('shaded');

  refreshMeasureList();
}

/**
 * @param {FileList|File[]} fileList
 */
async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const modelFiles = files.filter((f) => isSupportedName(f.name));
  const companions = files.filter((f) => !isSupportedName(f.name));

  if (!modelFiles.length) {
    showToast('未识别到支持的 3D 模型文件', true);
    return;
  }

  if (files.length > 1) {
    showToast(`检测到多个文件，仅加载：${modelFiles[0].name}`);
  }

  await loadAndShow(modelFiles[0], companions);
}

async function loadAndShow(file, companions = []) {
  setLoading(true, `正在解析 ${file.name}…`);
  const t0 = performance.now();
  try {
    const { object, animations } = await loadModelFile(file, file.name, {
      companionFiles: companions,
    });
    const stats = viewer.setModel(object, animations);
    const ms = performance.now() - t0;
    onModelLoaded(stats, file.name, ms);
    currentModelFile = file;
    currentModelShareUrl = '';
    deepShareUrl = '';
    els.copyLink.hidden = true;
    if (els.download) els.download.hidden = true;
    showToast(`已加载 ${file.name}`);
  } catch (err) {
    console.error(err);
    const msg =
      err && typeof err === 'object' && 'message' in err && err.message
        ? String(err.message)
        : '模型加载失败，请检查文件是否完整';
    showToast(msg, true);
  } finally {
    setLoading(false);
  }
}

async function loadSample() {
  const sampleName = '蓝色PVC管坐垫_含铁架.step';
  setLoading(true, '正在加载示例 STEP 模型…');
  const t0 = performance.now();
  try {
    const url = new URL('samples/seat.step', `${window.location.origin}/`).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`示例文件请求失败（HTTP ${res.status}）`);
    const blob = await res.blob();
    const file = new File([blob], sampleName, { type: 'model/step' });
    const { object, animations } = await loadModelFile(file, sampleName);
    const stats = viewer.setModel(object, animations);
    onModelLoaded(stats, `${sampleName}（示例）`, performance.now() - t0);
    currentModelFile = file;
    currentModelShareUrl = '';
    deepShareUrl = '';
    els.copyLink.hidden = true;
    if (els.download) els.download.hidden = true;
    showToast('已加载示例 STEP 模型：蓝色PVC管坐垫');
  } catch (err) {
    console.error(err);
    showToast(err?.message || '示例加载失败', true);
  } finally {
    setLoading(false);
  }
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  viewer.setTheme(next);
  try {
    localStorage.setItem('model3d-theme', next);
  } catch {
    /* ignore */
  }
}

function setDisplayModeUI(mode) {
  els.displayModes.querySelectorAll('button').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.mode === mode);
  });
}

function setPanelCollapsed(collapsed) {
  els.sidePanel.classList.toggle('is-collapsed', collapsed);
  els.panel.classList.toggle('is-active', !collapsed);
  els.panel.setAttribute('aria-pressed', collapsed ? 'false' : 'true');
  try {
    localStorage.setItem('model3d-panel', collapsed ? '0' : '1');
  } catch {
    /* ignore */
  }
}

function updateClipFromUI() {
  const az = Number(els.clipAz.value);
  const el = Number(els.clipEl.value);
  const offNorm = Number(els.clipOff.value);
  const offset = offNorm * clipOffsetScale;
  els.clipAzVal.textContent = String(az);
  els.clipElVal.textContent = String(el);
  els.clipOffVal.textContent = offset.toFixed(1);
  viewer.setClipAngles(az, el, offset);
}

// —— 事件绑定 ——
els.open.addEventListener('click', () => els.fileInput.click());
els.fileInput.addEventListener('change', () => {
  handleFiles(els.fileInput.files);
  els.fileInput.value = '';
});

els.sample.addEventListener('click', () => loadSample());
els.reset.addEventListener('click', () => viewer.resetView());

els.grid.addEventListener('click', () => {
  const next = !viewer.showHelpers;
  viewer.setHelpersVisible(next);
  els.grid.classList.toggle('is-active', next);
  els.grid.setAttribute('aria-pressed', next ? 'true' : 'false');
});

els.autorotate.addEventListener('click', () => {
  const next = !viewer.controls.autoRotate;
  viewer.setAutoRotate(next);
  els.autorotate.classList.toggle('is-active', next);
  els.autorotate.setAttribute('aria-pressed', next ? 'true' : 'false');
});

els.panel.addEventListener('click', () => {
  const collapsed = !els.sidePanel.classList.contains('is-collapsed');
  setPanelCollapsed(collapsed);
});

els.theme.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

els.viewPresets.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (!btn) return;
  viewer.setViewPreset(btn.dataset.view);
});

els.viewApply.addEventListener('click', () => {
  viewer.setViewAngles(els.viewAz.value, els.viewEl.value);
});

els.displayModes.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-mode]');
  if (!btn) return;
  const { mode, materialFallback } = viewer.setDisplayMode(btn.dataset.mode);
  setDisplayModeUI(mode);
  if (materialFallback) {
    els.displayHint.hidden = false;
    els.displayHint.classList.add('is-warn');
    els.displayHint.textContent = '该模型没有自带材质贴图，已回退到着色模式显示';
    showToast('无自带材质，已回退到着色');
    // 实际仍用 shaded 外观但保持按钮为 material 以反馈用户选择；按 SPEC 退回着色
    viewer.setDisplayMode('shaded');
    setDisplayModeUI('shaded');
  } else {
    els.displayHint.hidden = true;
  }
});

els.clipEnabled.addEventListener('change', () => {
  viewer.setClippingEnabled(els.clipEnabled.checked);
  updateClipFromUI();
});

els.clipHelper.addEventListener('change', () => {
  viewer.setClipShowHelper(els.clipHelper.checked);
});

['clipAz', 'clipEl', 'clipOff'].forEach((key) => {
  els[key].addEventListener('input', updateClipFromUI);
});

els.clipFlip.addEventListener('click', () => {
  viewer.flipClipPlane();
});

els.measure.addEventListener('click', () => {
  const next = !viewer.measureEnabled;
  viewer.setMeasureEnabled(next);
  els.measure.classList.toggle('is-active', next);
  els.measure.setAttribute('aria-pressed', next ? 'true' : 'false');
  els.measure.textContent = next ? '退出测量' : '开始测量';
  if (next) showToast('在模型表面依次点击两点进行测距');
});

els.measureUnit.addEventListener('change', () => {
  viewer.setMeasureUnit(els.measureUnit.value);
  refreshMeasureList();
});

els.measureClear.addEventListener('click', () => {
  viewer.clearMeasurements();
  refreshMeasureList();
});

viewer.onMeasureComplete = () => refreshMeasureList();

els.partsAll.addEventListener('click', () => viewer.showAllParts());

els.explodeSlider.addEventListener('input', () => {
  const v = Number(els.explodeSlider.value);
  els.explodeVal.textContent = v.toFixed(2);
  viewer.setExplodeAmount(v);
});

els.explodePlay.addEventListener('click', () => {
  const next = !viewer._explodePlaying;
  viewer.setExplodePlaying(next);
  els.explodePlay.classList.toggle('is-active', next);
  els.explodePlay.setAttribute('aria-pressed', next ? 'true' : 'false');
  els.explodePlay.textContent = next ? '停止播放' : '自动播放';
});

viewer.onExplodeTick = (amount) => {
  els.explodeSlider.value = String(amount);
  els.explodeVal.textContent = amount.toFixed(2);
};

els.animClip.addEventListener('change', () => {
  const idx = Number(els.animClip.value) || 0;
  viewer.playAnimation(idx, viewer.animPlaying);
  els.animProgress.value = '0';
});

els.animPlay.addEventListener('click', () => {
  const next = !viewer.animPlaying;
  viewer.setAnimPlaying(next);
  els.animPlay.textContent = next ? '暂停' : '播放';
  els.animPlay.classList.toggle('is-active', next);
  els.animPlay.setAttribute('aria-pressed', next ? 'true' : 'false');
});

els.animSpeed.addEventListener('change', () => {
  viewer.setAnimSpeed(Number(els.animSpeed.value));
});

els.animProgress.addEventListener('pointerdown', () => {
  animSeeking = true;
});
els.animProgress.addEventListener('pointerup', () => {
  animSeeking = false;
});
els.animProgress.addEventListener('input', () => {
  const t = Number(els.animProgress.value) / 1000;
  viewer.seekAnim(t);
});

viewer.onAnimTick = (prog) => {
  if (animSeeking) return;
  els.animProgress.value = String(Math.round((prog.t || 0) * 1000));
};

// 拖拽
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth += 1;
  els.dropHint.hidden = false;
});
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropHint.hidden = true;
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  els.dropHint.hidden = true;
  handleFiles(e.dataTransfer.files);
});

// 初始主题 / 面板
try {
  const saved = localStorage.getItem('model3d-theme');
  applyTheme(saved === 'light' ? 'light' : 'dark');
} catch {
  applyTheme('dark');
}

try {
  const panel = localStorage.getItem('model3d-panel');
  if (panel === '0' || (panel == null && window.matchMedia('(max-width: 640px)').matches)) {
    setPanelCollapsed(true);
  } else {
    setPanelCollapsed(false);
  }
} catch {
  setPanelCollapsed(false);
}

updateInfo({});

// —— 云端：健康探测 / 上传分享 / 深链 ——

function parseDeepLinkId() {
  const pathMatch = window.location.pathname.match(/\/m\/([^/]+)\/?$/);
  if (pathMatch) {
    try {
      return decodeURIComponent(pathMatch[1]);
    } catch {
      return pathMatch[1];
    }
  }
  const q = new URLSearchParams(window.location.search).get('m');
  return q || null;
}

async function checkApiHealth() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try {
    const res = await fetch('/api/health', { signal: ctrl.signal });
    if (!res.ok) return false;
    const data = await res.json();
    return !!(data && data.ok === true);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through：回退选中文本 */
  }
  try {
    // 优先选中分享面板中的链接输入框（若已打开）
    if (!els.sharePanel.hidden) {
      els.shareLink.value = text;
      els.shareLink.focus();
      els.shareLink.select();
      if (document.execCommand('copy')) return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function showSharePanel(link) {
  els.shareLink.value = link;
  els.sharePanel.hidden = false;
}

function hideSharePanel() {
  els.sharePanel.hidden = true;
}

function parseJsonSafe(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function uploadFileXhr(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.responseType = 'text';
    xhr.upload.addEventListener('progress', (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.min(100, Math.round((e.loaded / e.total) * 100));
      onProgress?.(pct);
    });
    xhr.addEventListener('load', () => {
      const body = parseJsonSafe(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body || {});
        return;
      }
      const detail = body && body.detail ? String(body.detail) : '';
      reject(new Error(detail || `上传失败（HTTP ${xhr.status}）`));
    });
    xhr.addEventListener('error', () => reject(new Error('网络错误，上传失败')));
    xhr.addEventListener('abort', () => reject(new Error('上传已取消')));
    xhr.send(file);
  });
}

async function handleUploadFile(file, { reload = true } = {}) {
  if (!file) return;
  if (!isSupportedName(file.name)) {
    showToast('不支持的文件格式', true);
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    showToast('文件超过 1 GiB 上限，无法上传', true);
    return;
  }

  setLoading(true, '正在上传 0%…');
  try {
    const result = await uploadFileXhr(file, (pct) => {
      setLoading(true, `正在上传 ${pct}%…`);
    });
    const id = result?.id;
    const link =
      (result && result.link) ||
      (id ? `${window.location.origin}/m/${id}` : '');
    if (!link) throw new Error('服务器未返回分享链接');

    setLoading(false);
    showSharePanel(link);
    showToast('上传成功');
    currentModelFile = file;
    // 分享当前已加载的模型时不重新解析；无模型时选文件上传后才加载
    if (reload) await loadAndShow(file);
    currentModelShareUrl = link;
  } catch (err) {
    console.error(err);
    showToast(err?.message || '上传失败', true);
    setLoading(false);
  }
}

async function loadCloudModel(id) {
  setLoading(true, '正在获取模型信息…');
  try {
    const metaRes = await fetch(`/api/model/${encodeURIComponent(id)}`);
    if (metaRes.status === 404) {
      throw new Error('模型不存在或链接已失效');
    }
    if (!metaRes.ok) {
      let detail = '';
      try {
        const body = await metaRes.json();
        detail = body?.detail || '';
      } catch {
        /* ignore */
      }
      throw new Error(detail || `获取模型信息失败（HTTP ${metaRes.status}）`);
    }
    const meta = await metaRes.json();
    const name = meta?.name || `model-${id}`;

    setLoading(true, `正在下载 ${name}…`);
    const fileRes = await fetch(`/api/model/${encodeURIComponent(id)}/file`);
    if (fileRes.status === 404) {
      throw new Error('模型不存在或链接已失效');
    }
    if (!fileRes.ok) {
      throw new Error(`下载模型失败（HTTP ${fileRes.status}）`);
    }
    const blob = await fileRes.blob();
    const file = new File([blob], name);

    await loadAndShow(file);

    deepShareUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
    currentModelShareUrl = deepShareUrl;
    els.copyLink.hidden = false;
    if (els.download) {
      els.download.href = `/api/model/${encodeURIComponent(id)}/file?dl=1`;
      els.download.setAttribute('download', name);
      els.download.hidden = false;
    }
  } catch (err) {
    console.error(err);
    showToast(err?.message || '模型不存在或链接已失效', true);
    setLoading(false);
  }
}

els.upload.addEventListener('click', async () => {
  if (!cloudEnabled) return;
  // 深链/已上传模型：直接展示已有分享链接，不重复上传
  if (currentModelShareUrl) {
    showSharePanel(currentModelShareUrl);
    return;
  }
  // 当前已加载模型：直接上传原始 File，不弹选择框、不重新解析
  if (currentModelFile) {
    await handleUploadFile(currentModelFile, { reload: false });
    return;
  }
  // 尚未加载任何模型：才弹文件选择框
  els.uploadInput.click();
});

els.uploadInput.addEventListener('change', () => {
  const file = els.uploadInput.files?.[0];
  els.uploadInput.value = '';
  if (file) handleUploadFile(file);
});

els.shareCopy.addEventListener('click', async () => {
  const text = els.shareLink.value;
  const ok = await copyText(text);
  showToast(ok ? '链接已复制' : '复制失败，请手动选择复制', !ok);
});

els.shareClose.addEventListener('click', hideSharePanel);

els.sharePanel.addEventListener('click', (e) => {
  if (e.target === els.sharePanel) hideSharePanel();
});

els.copyLink.addEventListener('click', async () => {
  const url = deepShareUrl || window.location.href;
  const ok = await copyText(url);
  if (ok) {
    showToast('链接已复制');
  } else {
    showSharePanel(url);
    showToast('请手动复制链接', true);
  }
});

(async function initCloud() {
  const deepId = parseDeepLinkId();
  const ok = await checkApiHealth();
  if (!ok) {
    // 离线：不显示任何云端 UI，也不再发 /api 请求
    cloudEnabled = false;
    els.upload.hidden = true;
    els.copyLink.hidden = true;
    if (els.download) els.download.hidden = true;
    return;
  }

  cloudEnabled = true;
  els.upload.hidden = false;

  if (deepId) {
    await loadCloudModel(deepId);
  }
})();
