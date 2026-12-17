# 3D 模型预览器 v2 需求（在现有 3dviewer 项目上扩展）

现有实现：Vite + three.js 静态站，入口 index.html，src/{main.js,viewer.js,loaders.js,style.css}，产物 dist/。
先通读现有代码再改，保持已有功能（拖拽/上传、STL/OBJ/3MF/PLY/GLB/GLTF/STEP/IGES、线框切换、重置、网格、自动旋转、深浅主题、信息面板、示例模型）不倒退。

## 本轮新增功能
1. 视角控制
   - 预设视角按钮/菜单：前、后、左、右、顶、底、等轴（斜 45°）；平滑或直接切换均可，需把相机看向包围盒中心并适配大小。
   - 允许输入旋转角度（水平角/仰角两个数字输入 + 应用按钮）来自定义观察方向。
2. 单平面任意角度剖切
   - 一个剖切平面，方向不能用只有 X/Y/Z 三轴：提供绕轴旋转的角度控制（如方位角 0-360°、倾角 -90-90° 两个滑杆 + 偏移滑杆，可再加翻转按钮），并提供平面可视化辅助（半透明平面框/PlaneHelper），可开关剖切与显示平面。
   - 启用剖切后，对被剖切的模型开启局部裁剪（renderer.localClippingEnabled + material.clippingPlanes）。
   - 封口：实体（封闭网格）剖面必须有封口面，不能看起来像一个空心片体。参考 three.js webgl_clipping_stencil 的模板缓冲方法（stencil back/front + cap plane）实现；对非封闭网格（开放边无法封口）允许不封口，但要在界面提示该模型不是封闭实体。
   - 剖切与旋转、缩放、网格、量尺、显示模式要能同时工作（至少不崩）。
3. 两点测距
   - 测量模式开关；在模型表面任意点点击两次，取射线求交的三维点（吸附表面），画线段和两端点标记，显示距离数值。
   - 单位默认毫米 mm，用户可切换 cm / m；换算约定 1 模型单位 = 1 mm（cm 显示为 mm/10，m 为 mm/1000），保留合理小数位。
   - 支持多条测量并列出、可清除全部；再点“测量”退出测量模式。
4. 装配/零件与爆炸图
   - 加载后遍历场景，把每个独立 mesh 作为零件（有父级分组的沿用其节点名做名称）；只有一个零件时不做爆炸/零件列表（提示该模型没有装配结构）。
   - 多零件时显示零件列表：每项可切换显示/隐藏、隔离/全部显示。
   - 爆炸图：滑条控制 0-1 爆炸程度（可附带自动播放按钮），每个零件沿其包围盒中心相对整体中心的径向方向散开，并保留原始位置用于恢复。
5. 显示模式
   - 四种：线框、半透明、着色、材质。
   - 着色沿用现有统一材质着色；材质模式显示模型自带 UV/贴图/顶点色等 PBR 材质（glTF/GLB、FBX、OBJ+MTL 等）；若模型没有材质贴图，材质模式退回着色并给出提示。
   - 与剖切、爆炸、隐藏/显示共存。
6. FBX 格式与动画
   - 新增 .fbx 支持：用 three/examples/jsm/loaders/FBXLoader.js，按需引入（打包本地，禁 CDN）。
   - 若 FBX（或其他支持动画的格式如 glTF）含 AnimationClip：显示动画控制条：片段选择下拉、播放/暂停按钮、进度条（可拖动 seek）、倍速（0.5x/1x/2x）。循环播放。
   - 无动画则隐藏动画控制条。
7. 界面
   - 工具按钮多了，别把顶部塞满：可折叠的右侧控制面板（分组：视角、显示、剖切、测量、零件/爆炸、动画）；移动端可收起。
   - 深浅色主题都要可读，按钮图标用内联 SVG，不依赖 emoji 字体。
   - 中文界面和中文错误提示。

## 约束
- 所有依赖打包进 dist，无运行时 CDN；禁外部网络请求。
- 单文件 1GB 以内可加载（至少不因大小检查拒载；大模型卡顿可接受，给加载遮罩并分步渲染）。
- 保留 1.0.2 的构建：npm run build 成功，产物在 dist/。
- 只改动当前 3dviewer 目录下的文件（src/、index.html、package.json、dist、README.md 等）。系统 node/npm 在 /var/apps/nodejs_v24/target/bin，先 export PATH；npm 源可设 https://registry.npmmirror.com。
- 完成后 npm run build；用 python3 静态服务器 + Playwright（本机 venv：/vol1/@appdata/trim.hermes/workspace/.venv/bin/python，PLAYWRIGHT_BROWSERS_PATH=/vol1/@appdata/trim.hermes/workspace/.pw-browsers）实测：加载示例 STL、开剖切看封口、量一条距离、切显示模式不报错。把截图或检查结果写进 README。

## 已确认口径
- 剖切同时 1 个平面，但角度任意可旋转。
- 量尺吸附任意表面点。
- 模型本身无装配结构（单 mesh）就不显示爆炸。
- 单位换算按 1 单位 = 1mm。
