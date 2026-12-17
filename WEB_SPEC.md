# WEB_SPEC：把 3D 预览器接到 3d.geekhuang.com 云端上传

现有目录：/vol1/@appdata/trim.hermes/workspace/3dviewer（Vite + three.js，v2 已完成，src/main.js、src/viewer.js、src/loaders.js、src/style.css、index.html）。只改当前目录下文件。

背景：生产站点 https://3d.geekhuang.com 用 nginx 托管 dist，并把 /api/ 反代到后端。后端约定（由我实现，不要写后端）：
- GET /api/health → 200 {\"ok\":true}
- POST /api/upload，请求体是文件原始二进制（application/octet-stream），请求头 X-File-Name: encodeURIComponent(文件名)，无 multipart。成功 200 {\"id\":\"abc123\",\"name\":\"x.stl\",\"size\":123,\"link\":\"https://3d.geekhuang.com/m/abc123\"}；失败非 2xx {\"detail\":\"中文原因\"}（413 超 1G、415 格式不支持）。
- GET /api/model/{id} → 200 {\"id\",\"name\",\"size\",\"ext\",\"created\"}
- GET /api/model/{id}/file → 模型文件二进制
- 页面访问 /m/{id} 时 nginx 会回 index.html。

## 要实现的
1. `vite.config.js` 的 base 改成 '/'（这样 /m/<id> 深链时 ./assets 不会错）。保证 dist 在站点根下和 fpk 的 8901 根下都能用。
2. 启动时探测 `/api/health`（相对路径，超时 2s）；只有可用时才显示「上传分享」按钮（工具栏或右上，内联 SVG 图标，中文 title）。不可用则一切保持离线工具原样，不显示任何云端元素、不发任何请求。
3. 「上传分享」：点按钮选本地模型文件（复用或另建 file input，接受同 SUPPORTED_EXT 的扩展名）。前端先校验 ≤1GiB（1,073,741,824 字节），超限中文提示不发请求。用 XMLHttpRequest POST `/api/upload`，请求头 Content-Type: application/octet-stream、X-File-Name: encodeURIComponent(file.name)，上传时显示百分比进度（加载遮罩文字或按钮旁进度均可，不能卡住界面）。成功后弹出分享面板：显示完整链接（默认 location.origin + /m/{id}，如果返回 link 则用返回的）、「复制链接」按钮（navigator.clipboard，失败回退选中文本）、「关闭」；可顺便加载该模型到当前视图。
4. 深链：页面路径匹配 /m/<id>（也兼容 ?m=<id>），启动时 GET /api/model/<id>，按 name 扩展名取模型：fetch `/api/model/<id>/file` 成 Blob 再 new File([blob], name)，走现有 loadModelFile + viewer.setModel 流程；加载中显示遮罩，失败/404 中文错误（如「模型不存在或链接已失效」）且页面不崩。文件名/信息面板用 meta.name。加载完成后把分享链接（当前页面 URL）保留可复制（比如状态条/分享按钮可再点一次显示，或上传分享按钮变为分享当前文件；简单实现：右上角固定一个小按钮「复制链接」仅深链页显示）。
5. 云端模式下文案仍全中文；不要做登录/口令；不要改动现有 v2 功能（剖切/测距/爆炸/FBX 动画/显示模式）。样式沿用现有深/浅主题 CSS 变量，内联 SVG。
6. 只发相对 /api/ 请求；不要硬编码域名（分享链接用返回的 link，回退用 location.origin）。
7. `npm run build` 必须成功。不要以阻塞方式启动 http.server（上次挂死）。完成后在 README 加「云端部署（3d.geekhuang.com）」一节，说明接口、请求头、1GiB 限制、/m/<id> 深链、离线环境下自动隐藏。
