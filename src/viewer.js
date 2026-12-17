/**
 * three.js 场景：视角、剖切封口、测距、爆炸、显示模式、动画
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEFAULT_COLOR, hasRichMaterial } from './loaders.js';

const THEMES = {
  dark: {
    background: 0x0f1218,
    gridCenter: 0x4a5568,
    grid: 0x2a3344,
  },
  light: {
    background: 0xe9eef5,
    gridCenter: 0x7a8aa0,
    grid: 0xc5ceda,
  },
};

const VIEW_PRESETS = {
  front: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  left: new THREE.Vector3(-1, 0, 0),
  right: new THREE.Vector3(1, 0, 0),
  top: new THREE.Vector3(0, 1, 0),
  bottom: new THREE.Vector3(0, -1, 0),
  iso: new THREE.Vector3(1, 1, 1),
};

const SHADED_COLOR = DEFAULT_COLOR;
const CAP_COLOR = 0xe91e63;
const MEASURE_COLOR = 0xffcc33;

/**
 * 检测三角网格是否封闭（按顶点位置焊接后，每条边恰好被两个三角形共享）
 * 非索引 STL 等重复顶点几何也能正确判断。
 */
export function isGeometryManifoldClosed(geometry) {
  if (!geometry) return false;
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 3) return false;

  const quantize = (v) => Math.round(v * 1e5);
  const vertKey = (i) =>
    `${quantize(pos.getX(i))},${quantize(pos.getY(i))},${quantize(pos.getZ(i))}`;

  const edgeCount = new Map();
  const addEdge = (ka, kb) => {
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
  };

  const addTri = (ia, ib, ic) => {
    const a = vertKey(ia);
    const b = vertKey(ib);
    const c = vertKey(ic);
    if (a === b || b === c || c === a) return;
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  };

  if (geometry.index) {
    const idx = geometry.index;
    for (let i = 0; i < idx.count; i += 3) {
      addTri(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      addTri(i, i + 1, i + 2);
    }
  }

  if (!edgeCount.size) return false;
  for (const n of edgeCount.values()) {
    if (n !== 2) return false;
  }
  return true;
}

function createPlaneStencilGroup(geometry, plane, renderOrder) {
  const group = new THREE.Group();
  group.name = 'stencil-group';

  const baseMat = new THREE.MeshBasicMaterial();
  baseMat.depthWrite = false;
  baseMat.depthTest = false;
  baseMat.colorWrite = false;
  baseMat.stencilWrite = true;
  baseMat.stencilFunc = THREE.AlwaysStencilFunc;

  const matBack = baseMat.clone();
  matBack.side = THREE.BackSide;
  matBack.clippingPlanes = [plane];
  matBack.stencilFail = THREE.IncrementWrapStencilOp;
  matBack.stencilZFail = THREE.IncrementWrapStencilOp;
  matBack.stencilZPass = THREE.IncrementWrapStencilOp;

  const meshBack = new THREE.Mesh(geometry, matBack);
  meshBack.renderOrder = renderOrder;
  meshBack.frustumCulled = false;
  group.add(meshBack);

  const matFront = baseMat.clone();
  matFront.side = THREE.FrontSide;
  matFront.clippingPlanes = [plane];
  matFront.stencilFail = THREE.DecrementWrapStencilOp;
  matFront.stencilZFail = THREE.DecrementWrapStencilOp;
  matFront.stencilZPass = THREE.DecrementWrapStencilOp;

  const meshFront = new THREE.Mesh(geometry, matFront);
  meshFront.renderOrder = renderOrder;
  meshFront.frustumCulled = false;
  group.add(meshFront);

  return group;
}

function cloneMaterialSafe(mat) {
  if (!mat) return null;
  const c = mat.clone();
  return c;
}

export class Viewer {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    this.theme = 'dark';
    this.displayMode = 'shaded'; // wireframe | transparent | shaded | material
    this.showHelpers = true;
    this.modelRoot = null;
    this._savedCamera = null;
    this._gridSize = 20;
    this._modelRadius = 1;
    this._modelCenter = new THREE.Vector3();
    this._clock = new THREE.Clock();

    // 零件 / 爆炸
    this.parts = [];
    this.explodeAmount = 0;
    this._explodePlaying = false;
    this._explodeDir = 1;

    // 剖切
    this.clipEnabled = false;
    this.clipShowHelper = true;
    this.clipAzimuth = 0;
    this.clipElevation = 90;
    this.clipOffset = 0;
    this.clipFlipped = false;
    this.isModelClosed = true;
    this.clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);

    // 测距
    this.measureEnabled = false;
    this.measureUnit = 'mm';
    this.measurements = [];
    this._measurePending = null;

    // 动画
    this.mixer = null;
    this.animations = [];
    this.currentAction = null;
    this.animPlaying = false;
    this.animSpeed = 1;
    this._animDuration = 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
    this.camera.position.set(2.5, 2, 3.5);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 1.2;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 1.1);
    this.dir = new THREE.DirectionalLight(0xffffff, 1.4);
    this.dir.position.set(5, 10, 7);
    this.scene.add(this.hemi, this.dir, this.dir.target);

    this.grid = new THREE.GridHelper(20, 20, 0x4a5568, 0x2a3344);
    this.axes = new THREE.AxesHelper(2);
    this.scene.add(this.grid, this.axes);

    this.modelGroup = new THREE.Group();
    this.modelGroup.name = 'modelGroup';
    this.scene.add(this.modelGroup);

    this.stencilRoot = new THREE.Group();
    this.stencilRoot.name = 'stencilRoot';
    this.scene.add(this.stencilRoot);

    this.capMesh = null;
    this.planeHelper = null;

    this.measureGroup = new THREE.Group();
    this.measureGroup.name = 'measureGroup';
    this.scene.add(this.measureGroup);

    this.raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();

    this._applyTheme('dark');
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
      },
      { passive: false },
    );

    this._onPointerDown = (e) => this._handleMeasurePointer(e);
    this.canvas.addEventListener('pointerdown', this._onPointerDown);

    this._raf = 0;
    this._animate = this._animate.bind(this);
    this._animate();
  }

  _animate() {
    this._raf = requestAnimationFrame(this._animate);
    const delta = this._clock.getDelta();

    if (this.mixer && this.animPlaying) {
      this.mixer.update(delta);
      if (typeof this.onAnimTick === 'function') {
        this.onAnimTick(this.getAnimProgress());
      }
    }

    if (this._explodePlaying && this.parts.length > 1) {
      this.explodeAmount += delta * 0.35 * this._explodeDir;
      if (this.explodeAmount >= 1) {
        this.explodeAmount = 1;
        this._explodeDir = -1;
      } else if (this.explodeAmount <= 0) {
        this.explodeAmount = 0;
        this._explodeDir = 1;
      }
      this._applyExplode();
      if (typeof this.onExplodeTick === 'function') {
        this.onExplodeTick(this.explodeAmount);
      }
    }

    this._syncCapPlane();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const parent = this.canvas.parentElement || document.body;
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }

  setTheme(theme) {
    this._applyTheme(theme === 'light' ? 'light' : 'dark');
  }

  _applyTheme(theme) {
    this.theme = theme;
    const t = THEMES[theme];
    this.scene.background = new THREE.Color(t.background);
    this.scene.remove(this.grid);
    this.grid.dispose?.();
    this.grid = new THREE.GridHelper(this._gridSize || 20, 20, t.gridCenter, t.grid);
    this.grid.visible = this.showHelpers;
    this.scene.add(this.grid);
    if (theme === 'light') {
      this.hemi.color.set(0xffffff);
      this.hemi.groundColor.set(0xb0b8c4);
      this.hemi.intensity = 1.2;
      this.dir.intensity = 1.15;
    } else {
      this.hemi.color.set(0xffffff);
      this.hemi.groundColor.set(0x445566);
      this.hemi.intensity = 1.1;
      this.dir.intensity = 1.4;
    }
  }

  setHelpersVisible(visible) {
    this.showHelpers = visible;
    this.grid.visible = visible;
    this.axes.visible = visible;
  }

  setAutoRotate(on) {
    this.controls.autoRotate = !!on;
  }

  /** @deprecated 兼容旧 API，映射到显示模式 */
  setWireMode(mode) {
    if (mode === 'wire') this.setDisplayMode('wireframe');
    else if (mode === 'both') this.setDisplayMode('wireframe');
    else this.setDisplayMode('shaded');
  }

  cycleWireMode() {
    const order = ['shaded', 'wireframe', 'transparent', 'material'];
    const next = order[(order.indexOf(this.displayMode) + 1) % order.length];
    this.setDisplayMode(next);
    return next;
  }

  /**
   * @param {'wireframe'|'transparent'|'shaded'|'material'} mode
   * @returns {{ mode: string, materialFallback: boolean }}
   */
  setDisplayMode(mode) {
    const allowed = ['wireframe', 'transparent', 'shaded', 'material'];
    this.displayMode = allowed.includes(mode) ? mode : 'shaded';
    const materialFallback = this._applyDisplayMode();
    this._applyClippingToMaterials();
    return { mode: this.displayMode, materialFallback };
  }

  _applyDisplayMode() {
    let materialFallback = false;
    const wantsMaterial = this.displayMode === 'material';
    const hasNative = this._modelHasNativeMaterials();

    if (wantsMaterial && !hasNative) {
      materialFallback = true;
    }

    this.modelGroup.traverse((child) => {
      if (!child.isMesh || child.userData.isHelperMesh) return;
      if (child.name === 'wire-overlay') return;

      // 清理旧线框叠加
      if (child.userData._wireOverlay) {
        child.remove(child.userData._wireOverlay);
        child.userData._wireOverlay.material?.dispose?.();
        child.userData._wireOverlay = null;
      }

      const originals = child.userData._originalMaterials;
      if (!originals) return;

      const useMaterial = wantsMaterial && hasNative;
      const mats = (useMaterial ? originals : originals).map((om) => {
        if (useMaterial) return cloneMaterialSafe(om);
        // 着色 / 线框 / 半透明：统一标准材质
        const m = new THREE.MeshStandardMaterial({
          color: SHADED_COLOR,
          metalness: 0.15,
          roughness: 0.55,
          side: THREE.DoubleSide,
        });
        return m;
      });

      // 释放上一次非原始材质
      const prev = Array.isArray(child.material) ? child.material : [child.material];
      prev.forEach((m) => {
        if (!m) return;
        if (m.userData?._viewerManaged) m.dispose?.();
      });

      mats.forEach((m) => {
        if (!m) return;
        m.userData = m.userData || {};
        m.userData._viewerManaged = !useMaterial;
        if (this.displayMode === 'wireframe') {
          m.wireframe = true;
          m.transparent = false;
          m.opacity = 1;
        } else if (this.displayMode === 'transparent') {
          m.wireframe = false;
          m.transparent = true;
          m.opacity = 0.38;
          m.depthWrite = false;
        } else {
          m.wireframe = false;
          m.transparent = !!m.transparent && useMaterial;
          if (!useMaterial) {
            m.opacity = 1;
            m.depthWrite = true;
          }
        }
        m.needsUpdate = true;
      });

      child.material = mats.length === 1 ? mats[0] : mats;
    });

    return materialFallback;
  }

  _modelHasNativeMaterials() {
    let found = false;
    this.modelGroup.traverse((child) => {
      if (!child.isMesh || child.userData.isHelperMesh) return;
      const originals = child.userData._originalMaterials || [];
      for (const m of originals) {
        if (hasRichMaterial(m)) found = true;
      }
    });
    return found;
  }

  clearModel() {
    this._clearClippingVisuals();
    this.clearMeasurements();
    this._stopAnimation();

    while (this.modelGroup.children.length) {
      const obj = this.modelGroup.children[0];
      this.modelGroup.remove(obj);
      obj.traverse((child) => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((m) => m?.dispose?.());
        }
      });
    }
    this.modelRoot = null;
    this.parts = [];
    this.explodeAmount = 0;
    this._explodePlaying = false;
  }

  /**
   * @param {THREE.Object3D} object
   * @param {THREE.AnimationClip[]} [animations]
   * @returns {{ triangles: number, vertices: number, size: THREE.Vector3, parts: object[], isClosed: boolean, hasNativeMaterials: boolean, animations: THREE.AnimationClip[] }}
   */
  setModel(object, animations = []) {
    this.clearModel();
    this.modelRoot = object;
    this.modelGroup.add(object);

    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(object);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    object.position.sub(center);
    object.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(object);
    object.position.y -= box2.min.y;

    // 备份原始材质与零件变换
    this.parts = [];
    let partIndex = 0;
    let closedAll = true;
    let meshCount = 0;

    object.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      if (child.name === 'wire-overlay') return;
      meshCount += 1;

      const mats = Array.isArray(child.material) ? child.material : [child.material];
      child.userData._originalMaterials = mats.map((m) => (m ? m.clone() : createShadedMat()));
      if (child.userData.isDefaultMaterial == null) {
        child.userData.isDefaultMaterial = mats.every((m) => m && !hasRichMaterial(m));
      }

      const closed = isGeometryManifoldClosed(child.geometry);
      child.userData.isClosed = closed;
      if (!closed) closedAll = false;

      child.updateMatrixWorld(true);
      const pb = new THREE.Box3().setFromObject(child);
      const pCenter = pb.getCenter(new THREE.Vector3());
      const parentName =
        child.parent && child.parent !== object && child.parent.name
          ? child.parent.name
          : null;
      const name = child.name || parentName || `零件 ${partIndex + 1}`;

      this.parts.push({
        id: partIndex,
        name,
        mesh: child,
        originalPosition: child.position.clone(),
        center: pCenter.clone(),
        visible: true,
      });
      partIndex += 1;
    });

    this.isModelClosed = meshCount === 0 ? true : closedAll;

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    this._modelRadius = maxDim;
    this._gridSize = Math.max(10, Math.ceil(maxDim * 4));
    this._applyTheme(this.theme);
    this.axes.scale.setScalar(Math.max(1, maxDim * 0.15));

    object.updateMatrixWorld(true);
    const box3 = new THREE.Box3().setFromObject(this.modelGroup);
    this._modelCenter = box3.getCenter(new THREE.Vector3());

    // 零件中心相对整体
    this.parts.forEach((p) => {
      p.mesh.updateMatrixWorld(true);
      const pb = new THREE.Box3().setFromObject(p.mesh);
      p.center = pb.getCenter(new THREE.Vector3());
      const dir = p.center.clone().sub(this._modelCenter);
      if (dir.lengthSq() < 1e-10) {
        dir.set(0, 1, 0);
      } else {
        dir.normalize();
      }
      p.explodeDir = dir;
      p.originalPosition = p.mesh.position.clone();
    });

    this.clipOffset = 0;
    this._updateClipPlaneFromAngles();
    this._rebuildPlaneHelper();

    this.fitCameraToModel();
    this._applyDisplayMode();
    this._setupAnimation(object, animations);

    let triangles = 0;
    let vertices = 0;
    object.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      const geo = child.geometry;
      const pos = geo.getAttribute('position');
      if (!pos) return;
      vertices += pos.count;
      if (geo.index) triangles += geo.index.count / 3;
      else triangles += pos.count / 3;
    });

    return {
      triangles: Math.round(triangles),
      vertices,
      size,
      parts: this.parts.map((p) => ({ id: p.id, name: p.name })),
      isClosed: this.isModelClosed,
      hasNativeMaterials: this._modelHasNativeMaterials(),
      animations: this.animations.slice(),
    };
  }

  _setupAnimation(root, animations) {
    this._stopAnimation();
    this.animations = Array.isArray(animations) ? animations.slice() : [];
    if (!this.animations.length) return;

    this.mixer = new THREE.AnimationMixer(root);
    this.playAnimation(0, true);
  }

  _stopAnimation() {
    if (this.currentAction) {
      this.currentAction.stop();
      this.currentAction = null;
    }
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.animPlaying = false;
    this._animDuration = 0;
  }

  getAnimationClips() {
    return this.animations.map((c, i) => ({
      index: i,
      name: c.name || `片段 ${i + 1}`,
      duration: c.duration,
    }));
  }

  playAnimation(index = 0, autoplay = true) {
    if (!this.mixer || !this.animations.length) return null;
    const clip = this.animations[index];
    if (!clip) return null;
    if (this.currentAction) this.currentAction.stop();
    this.currentAction = this.mixer.clipAction(clip);
    this.currentAction.reset();
    this.currentAction.setLoop(THREE.LoopRepeat, Infinity);
    this.currentAction.clampWhenFinished = false;
    this.currentAction.play();
    this.currentAction.paused = !autoplay;
    this.animPlaying = !!autoplay;
    this.mixer.timeScale = this.animSpeed;
    this._animDuration = clip.duration || 0;
    return {
      index,
      name: clip.name || `片段 ${index + 1}`,
      duration: this._animDuration,
    };
  }

  setAnimPlaying(playing) {
    this.animPlaying = !!playing;
    if (this.currentAction) {
      this.currentAction.paused = !this.animPlaying;
    }
  }

  setAnimSpeed(speed) {
    this.animSpeed = Number(speed) || 1;
    if (this.mixer) this.mixer.timeScale = this.animSpeed;
  }

  /**
   * @param {number} t 0..1
   */
  seekAnim(t) {
    if (!this.mixer || !this.currentAction || !this._animDuration) return;
    const time = Math.max(0, Math.min(1, t)) * this._animDuration;
    const prevScale = this.mixer.timeScale;
    this.mixer.timeScale = 1;
    this.mixer.setTime(time);
    this.mixer.timeScale = prevScale;
  }

  getAnimProgress() {
    if (!this.currentAction || !this._animDuration) return { time: 0, duration: 0, t: 0 };
    const time = this.currentAction.time % this._animDuration;
    return {
      time,
      duration: this._animDuration,
      t: this._animDuration ? time / this._animDuration : 0,
    };
  }

  // —— 视角 ——
  fitCameraToModel() {
    if (!this.modelRoot) {
      this.camera.position.set(2.5, 2, 3.5);
      this.controls.target.set(0, 0.5, 0);
      this.controls.update();
      return;
    }
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    this._modelCenter.copy(center);
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    this._modelRadius = maxDim;
    const dist = maxDim / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    const offset = dist * 1.45;
    this.camera.near = maxDim / 100;
    this.camera.far = maxDim * 100;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(center.x + offset * 0.7, center.y + offset * 0.55, center.z + offset * 0.7);
    this.controls.target.copy(center);
    this.controls.maxDistance = maxDim * 40;
    this.controls.minDistance = maxDim * 0.05;
    this.controls.update();

    this._savedCamera = {
      position: this.camera.position.clone(),
      target: this.controls.target.clone(),
      near: this.camera.near,
      far: this.camera.far,
    };
  }

  resetView() {
    if (this._savedCamera) {
      this.camera.position.copy(this._savedCamera.position);
      this.controls.target.copy(this._savedCamera.target);
      this.camera.near = this._savedCamera.near;
      this.camera.far = this._savedCamera.far;
      this.camera.updateProjectionMatrix();
      this.controls.update();
    } else {
      this.fitCameraToModel();
    }
  }

  /**
   * @param {keyof typeof VIEW_PRESETS} name
   */
  setViewPreset(name) {
    const dir = VIEW_PRESETS[name];
    if (!dir) return;
    this._setCameraFromDirection(dir.clone().normalize());
  }

  /**
   * @param {number} azimuthDeg 水平角
   * @param {number} elevationDeg 仰角
   */
  setViewAngles(azimuthDeg, elevationDeg) {
    const az = THREE.MathUtils.degToRad(Number(azimuthDeg) || 0);
    const el = THREE.MathUtils.degToRad(Number(elevationDeg) || 0);
    const dir = new THREE.Vector3(
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      Math.cos(el) * Math.cos(az),
    );
    this._setCameraFromDirection(dir.normalize());
  }

  _setCameraFromDirection(dir) {
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const dist = maxDim / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    const offset = dist * 1.55;
    this.camera.position.copy(center).addScaledVector(dir, offset);
    this.controls.target.copy(center);
    this.controls.update();
  }

  // —— 剖切 ——
  setClippingEnabled(on) {
    this.clipEnabled = !!on;
    this.renderer.localClippingEnabled = true;
    if (this.clipEnabled) {
      this._rebuildStencilCaps();
      this._applyClippingToMaterials();
      this._rebuildPlaneHelper();
    } else {
      this._clearClippingVisuals();
      this._clearMaterialClipping();
    }
  }

  setClipShowHelper(on) {
    this.clipShowHelper = !!on;
    if (this.planeHelper) this.planeHelper.visible = this.clipEnabled && this.clipShowHelper;
  }

  setClipAngles(azimuth, elevation, offset) {
    if (azimuth != null) this.clipAzimuth = Number(azimuth);
    if (elevation != null) this.clipElevation = Number(elevation);
    if (offset != null) this.clipOffset = Number(offset);
    this._updateClipPlaneFromAngles();
    if (this.clipEnabled) {
      this._rebuildPlaneHelper();
    }
  }

  flipClipPlane() {
    this.clipFlipped = !this.clipFlipped;
    this._updateClipPlaneFromAngles();
    this._rebuildPlaneHelper();
  }

  _updateClipPlaneFromAngles() {
    const az = THREE.MathUtils.degToRad(this.clipAzimuth);
    const el = THREE.MathUtils.degToRad(this.clipElevation);
    const normal = new THREE.Vector3(
      Math.cos(el) * Math.sin(az),
      Math.sin(el),
      Math.cos(el) * Math.cos(az),
    ).normalize();
    if (this.clipFlipped) normal.negate();

    const center = this._modelCenter.clone();
    const point = center.addScaledVector(normal, this.clipOffset);
    this.clipPlane.setFromNormalAndCoplanarPoint(normal, point);
  }

  _rebuildPlaneHelper() {
    if (this.planeHelper) {
      this.scene.remove(this.planeHelper);
      this.planeHelper.dispose?.();
      this.planeHelper = null;
    }
    if (!this.clipEnabled) return;
    const size = Math.max(this._modelRadius * 1.6, 1);
    this.planeHelper = new THREE.PlaneHelper(this.clipPlane, size, 0x4fc3f7);
    this.planeHelper.visible = this.clipShowHelper;
    this.scene.add(this.planeHelper);
  }

  _clearClippingVisuals() {
    while (this.stencilRoot.children.length) {
      const g = this.stencilRoot.children[0];
      this.stencilRoot.remove(g);
      g.traverse((c) => {
        if (c.material) {
          const mats = Array.isArray(c.material) ? c.material : [c.material];
          mats.forEach((m) => m?.dispose?.());
        }
      });
    }
    if (this.capMesh) {
      this.scene.remove(this.capMesh.parent || this.capMesh);
      this.capMesh.geometry?.dispose?.();
      this.capMesh.material?.dispose?.();
      this.capMesh = null;
    }
    // cap 可能挂在临时 group
    const capGroups = this.scene.children.filter((c) => c.name === 'capGroup');
    capGroups.forEach((g) => {
      this.scene.remove(g);
      g.traverse((c) => {
        c.geometry?.dispose?.();
        c.material?.dispose?.();
      });
    });
    if (this.planeHelper) {
      this.scene.remove(this.planeHelper);
      this.planeHelper.dispose?.();
      this.planeHelper = null;
    }
  }

  _rebuildStencilCaps() {
    this._clearClippingVisuals();
    if (!this.clipEnabled || !this.modelRoot) return;

    // 仅对封闭实体做模板封口；开放网格仍裁剪但不封口
    const meshes = [];
    this.modelGroup.traverse((child) => {
      if (!child.isMesh || !child.geometry) return;
      if (child.userData.isHelperMesh || child.name === 'wire-overlay') return;
      if (!child.visible) return;
      meshes.push(child);
    });

    let order = 1;
    meshes.forEach((mesh) => {
      if (!mesh.userData.isClosed) return;
      // 将 stencil mesh 放到与模型相同的世界变换下：挂到 stencilRoot，
      // 每帧同步矩阵（见 _syncStencilTransforms）
      const stencilGroup = createPlaneStencilGroup(mesh.geometry, this.clipPlane, order);
      stencilGroup.userData.sourceMesh = mesh;
      this.stencilRoot.add(stencilGroup);
      order += 1;
    });

    const planeGeom = new THREE.PlaneGeometry(1, 1);
    const planeMat = new THREE.MeshStandardMaterial({
      color: CAP_COLOR,
      metalness: 0.1,
      roughness: 0.65,
      clippingPlanes: [],
      stencilWrite: true,
      stencilRef: 0,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp,
      stencilZFail: THREE.ReplaceStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
      side: THREE.DoubleSide,
    });
    const po = new THREE.Mesh(planeGeom, planeMat);
    po.name = 'clip-cap';
    po.renderOrder = order + 0.1;
    po.frustumCulled = false;
    po.onAfterRender = (renderer) => {
      renderer.clearStencil();
    };
    const poGroup = new THREE.Group();
    poGroup.name = 'capGroup';
    poGroup.add(po);
    this.scene.add(poGroup);
    this.capMesh = po;

    this._rebuildPlaneHelper();
    this._syncCapPlane();
    this._syncStencilTransforms();
  }

  _syncStencilTransforms() {
    this.stencilRoot.children.forEach((group) => {
      const src = group.userData.sourceMesh;
      if (!src) return;
      src.updateMatrixWorld(true);
      group.matrix.copy(src.matrixWorld);
      group.matrixAutoUpdate = false;
      group.matrixWorldNeedsUpdate = true;
    });
  }

  _syncCapPlane() {
    if (!this.capMesh || !this.clipEnabled) return;
    this._syncStencilTransforms();
    const size = Math.max(this._modelRadius * 2.5, 1);
    this.capMesh.scale.set(size, size, 1);
    this.clipPlane.coplanarPoint(this.capMesh.position);
    this.capMesh.lookAt(
      this.capMesh.position.x - this.clipPlane.normal.x,
      this.capMesh.position.y - this.clipPlane.normal.y,
      this.capMesh.position.z - this.clipPlane.normal.z,
    );
  }

  _applyClippingToMaterials() {
    const planes = this.clipEnabled ? [this.clipPlane] : [];
    this.modelGroup.traverse((child) => {
      if (!child.isMesh) return;
      if (child.userData.isHelperMesh || child.name === 'wire-overlay') return;
      // 与 three.js clipping_stencil 示例一致：实体网格在模板/封口之后绘制
      child.renderOrder = this.clipEnabled ? 6 : 0;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat) return;
        mat.clippingPlanes = planes;
        mat.clipShadows = true;
        mat.needsUpdate = true;
      });
      if (child.userData._wireOverlay?.material) {
        child.userData._wireOverlay.material.clippingPlanes = planes;
      }
    });
  }

  _clearMaterialClipping() {
    this.modelGroup.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat) return;
        mat.clippingPlanes = [];
        mat.needsUpdate = true;
      });
    });
  }

  // —— 测距 ——
  setMeasureEnabled(on) {
    this.measureEnabled = !!on;
    this._measurePending = null;
    this.controls.enabled = true;
  }

  setMeasureUnit(unit) {
    if (unit === 'cm' || unit === 'm' || unit === 'mm') {
      this.measureUnit = unit;
    }
  }

  formatDistance(mm) {
    if (this.measureUnit === 'cm') {
      const v = mm / 10;
      return `${v.toFixed(v >= 10 ? 2 : 3)} cm`;
    }
    if (this.measureUnit === 'm') {
      const v = mm / 1000;
      return `${v.toFixed(v >= 1 ? 3 : 4)} m`;
    }
    return `${mm.toFixed(mm >= 100 ? 1 : 2)} mm`;
  }

  clearMeasurements() {
    while (this.measureGroup.children.length) {
      const o = this.measureGroup.children[0];
      this.measureGroup.remove(o);
      o.traverse((c) => {
        c.geometry?.dispose?.();
        c.material?.dispose?.();
      });
    }
    this.measurements = [];
    this._measurePending = null;
  }

  _handleMeasurePointer(e) {
    if (!this.measureEnabled || e.button !== 0) return;
    if (!this.modelRoot) return;

    const rect = this.canvas.getBoundingClientRect();
    this._pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this._pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this._pointer, this.camera);

    const targets = [];
    this.modelGroup.traverse((c) => {
      if (c.isMesh && c.visible && !c.userData.isHelperMesh && c.name !== 'wire-overlay') {
        targets.push(c);
      }
    });
    const hits = this.raycaster.intersectObjects(targets, false);
    if (!hits.length) return;

    const point = hits[0].point.clone();
    e.stopPropagation();

    if (!this._measurePending) {
      this._measurePending = point;
      this._addMeasureMarker(point);
      return;
    }

    const a = this._measurePending;
    const b = point;
    const dist = a.distanceTo(b); // 1 unit = 1 mm
    this._addMeasureMarker(b);
    this._addMeasureLine(a, b, dist);
    this.measurements.push({ a: a.clone(), b: b.clone(), distanceMm: dist });
    this._measurePending = null;

    if (typeof this.onMeasureComplete === 'function') {
      this.onMeasureComplete(this.measurements);
    }
  }

  _addMeasureMarker(point) {
    const r = Math.max(this._modelRadius * 0.012, 0.02);
    const geo = new THREE.SphereGeometry(r, 12, 12);
    const mat = new THREE.MeshBasicMaterial({
      color: MEASURE_COLOR,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(point);
    mesh.renderOrder = 20;
    mesh.userData.isHelperMesh = true;
    this.measureGroup.add(mesh);
  }

  _addMeasureLine(a, b, distMm) {
    const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    const mat = new THREE.LineBasicMaterial({ color: MEASURE_COLOR, depthTest: false });
    const line = new THREE.Line(geo, mat);
    line.renderOrder = 20;
    line.userData.isHelperMesh = true;
    this.measureGroup.add(line);

    // 中点标签用 sprite 太重，改由 UI 列表显示；场景中放小球即可
    void distMm;
  }

  // —— 零件 / 爆炸 ——
  setPartVisible(id, visible) {
    const part = this.parts.find((p) => p.id === id);
    if (!part) return;
    part.visible = !!visible;
    part.mesh.visible = part.visible;
    if (this.clipEnabled) this._rebuildStencilCaps();
  }

  isolatePart(id) {
    this.parts.forEach((p) => {
      p.visible = p.id === id;
      p.mesh.visible = p.visible;
    });
    if (this.clipEnabled) this._rebuildStencilCaps();
  }

  showAllParts() {
    this.parts.forEach((p) => {
      p.visible = true;
      p.mesh.visible = true;
    });
    if (this.clipEnabled) this._rebuildStencilCaps();
  }

  setExplodeAmount(amount) {
    this.explodeAmount = Math.max(0, Math.min(1, Number(amount) || 0));
    this._applyExplode();
  }

  setExplodePlaying(on) {
    this._explodePlaying = !!on;
    if (on) this._explodeDir = this.explodeAmount >= 1 ? -1 : 1;
  }

  _applyExplode() {
    if (this.parts.length <= 1) return;
    const distance = this._modelRadius * 0.85 * this.explodeAmount;
    this.parts.forEach((p) => {
      const offset = p.explodeDir.clone().multiplyScalar(distance);
      p.mesh.position.copy(p.originalPosition).add(offset);
    });
    if (this.clipEnabled) {
      this._syncStencilTransforms();
    }
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.clearModel();
    this.controls.dispose();
    this.renderer.dispose();
  }
}

function createShadedMat() {
  return new THREE.MeshStandardMaterial({
    color: SHADED_COLOR,
    metalness: 0.15,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
}
