# 3D 模型预览器（Web 静态站）规格

## 目标
做一个纯前端的 3D 模型预览网页，最终交付 `web/dist` 静态目录，由 nginx 容器（映射端口 8901）直接托管，供飞牛 NAS 的「3D 模型预览」fpk 应用打开。
参考产品：fnOS 论坛的 App.Bin.Model3DViewer（支持 STL/STEP/3MF/OBJ，可旋转/缩放/平移、线框/实体切换、重置视角）。

## 技术约束
- 使用 Vite + three.js，`npm install` 在本目录内安装；**禁止任何运行时 CDN 依赖**，所有 JS/WASM/worker 资源必须打包进 `dist`，离线可用。
- 路径别名等不要依赖绝对路径，`vite.config.js` 里 `base: './'`，dist 可放在任意子路径下。
- 支持格式：STL（二进制和 ASCII）、OBJ（可选读取同目录 .mtl）、3MF、PLY、glTF/GLB、STEP/STP/IGES/IGS（用 `occt-import-js` 的 WASM，本地打包）；能加 DAE/3DS/FBX 更好（用 three 自带 loader 的话注意体积，超过 3MB 的格式可不做）。
- 全部静态资源自托管，不引用任何外部域名。
- 运行环境：本机 node v22 在 `/var/apps/nodejs_v24/target/bin`（用前 export PATH），npm 也在那里。

## 交互功能
- 拖拽文件到窗口，或点击按钮选择文件；多文件时只加载第一个并在角落提示。
- OrbitControls：左键旋转、滚轮缩放、右键平移；鼠标悬停时阻止页面滚动。
- 工具栏：重置视角、线框/实体/线框叠加切换、显示/隐藏网格与坐标轴、自动旋转开关。
- 左下角信息面板：文件名、三角面数、顶点数、包围盒尺寸（模型单位）、加载耗时。
- 加载中显示进度/loading 遮罩；解析失败给出中文错误提示（不要只显示 `undefined`）。
- 深浅色主题切换按钮（默认深色），所有文字对比度足够；按钮图标用内联 SVG，不依赖 emoji 字体。
- 响应式布局，手机屏也能看。

## 验收
- `npm run build` 成功，`web/dist/index.html` 存在且无对外 URL（`grep -R "http" dist/assets` 只能出现注释/协议字符串里的少量内容，不能有 cdn 域名）。
- 提供测试模型：自己生成一个最小 ASCII STL（立方体）放 `web/public/samples/cube.stl`，页面可附带一个「加载示例」按钮。
- 用 `npx vite preview --port 5179` 或 Python 静态服务器跑一遍，确认 `index.html` 200。
- 在 README.md 写明：功能、目录结构、`npm run build` 后 dist 如何部署、已知限制。

## 白名单
只可新建/修改当前目录（`/vol1/@appdata/trim.hermes/workspace/3dviewer`）下的文件，不要动其他目录。代码注释和 README 用中文。
