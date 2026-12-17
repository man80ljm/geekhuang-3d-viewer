/**
 * 多格式模型加载：STL / OBJ / 3MF / PLY / GLB / glTF / FBX / STEP / IGES
 * STEP/IGES 使用本地打包的 occt-import-js WASM，无 CDN。
 */
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const DEFAULT_COLOR = 0x7aa2ff;

let occtPromise = null;

/**
 * 以 script 标签加载 public/wasm 下的原版 occt-import-js（避免打包器改写 Emscripten）。
 */
function loadOcctScript() {
  return new Promise((resolve, reject) => {
    if (typeof window.occtimportjs === 'function') {
      resolve(window.occtimportjs);
      return;
    }
    const script = document.createElement('script');
    script.src = new URL('wasm/occt-import-js.js', `${window.location.origin}/`).href;
    script.async = true;
    script.onload = () => {
      if (typeof window.occtimportjs === 'function') resolve(window.occtimportjs);
      else reject(new Error('occt-import-js 加载后未找到全局接口'));
    };
    script.onerror = () => reject(new Error('无法加载 occt-import-js.js（请确认 dist/wasm 完整）'));
    document.head.appendChild(script);
  });
}

/**
 * 懒加载 occt-import-js；WASM 从站点相对路径 wasm/ 提供（public → dist）。
 */
async function getOcct() {
  if (!occtPromise) {
    occtPromise = (async () => {
      const factory = await loadOcctScript();
      const wasm = new URL('wasm/occt-import-js.wasm', `${window.location.origin}/`).href;
      return factory({
        locateFile: (path) => (path.endsWith('.wasm') ? wasm : path),
      });
    })();
  }
  return occtPromise;
}

function createDefaultMaterial() {
  return new THREE.MeshStandardMaterial({
    color: DEFAULT_COLOR,
    metalness: 0.15,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
}

function geometryToGroup(geometry, name = 'mesh') {
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const mesh = new THREE.Mesh(geometry, createDefaultMaterial());
  mesh.name = name;
  mesh.userData.isDefaultMaterial = true;
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

function markDefaultMaterials(root) {
  root.traverse((child) => {
    if (!child.isMesh) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    const allDefault = mats.every((m) => m && !hasRichMaterial(m));
    child.userData.isDefaultMaterial = allDefault;
  });
}

function hasRichMaterial(mat) {
  if (!mat) return false;
  if (mat.vertexColors) return true;
  return !!(
    mat.map ||
    mat.normalMap ||
    mat.roughnessMap ||
    mat.metalnessMap ||
    mat.emissiveMap ||
    mat.aoMap ||
    mat.alphaMap ||
    mat.bumpMap ||
    mat.displacementMap ||
    mat.lightMap ||
    mat.envMap
  );
}

function occtMeshesToGroup(result, label) {
  if (!result || result.success === false) {
    throw new Error(`${label} 解析失败：文件可能损坏或不受支持`);
  }
  const meshes = result.meshes || [];
  if (!meshes.length) {
    throw new Error(`${label} 中未找到可渲染的几何体`);
  }

  const group = new THREE.Group();
  meshes.forEach((m, i) => {
    const positions = m.attributes?.position?.array;
    if (!positions?.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const normals = m.attributes?.normal?.array;
    if (normals?.length) {
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    } else {
      geo.computeVertexNormals();
    }
    if (m.index?.array?.length) {
      geo.setIndex(Array.from(m.index.array));
    }
    const mesh = new THREE.Mesh(geo, createDefaultMaterial());
    mesh.name = m.name || `${label}_${i}`;
    mesh.userData.isDefaultMaterial = true;
    group.add(mesh);
  });

  if (!group.children.length) {
    throw new Error(`${label} 几何数据为空`);
  }
  return group;
}

function extOf(filename) {
  const i = filename.lastIndexOf('.');
  return i >= 0 ? filename.slice(i + 1).toLowerCase() : '';
}

function wrapResult(object, animations = [], meta = {}) {
  markDefaultMaterials(object);
  return { object, animations: animations || [], meta };
}

/**
 * @param {File|Blob} file
 * @param {string} filename
 * @param {{ companionFiles?: File[] }} [options]
 * @returns {Promise<{ object: THREE.Object3D, animations: THREE.AnimationClip[], meta: object }>}
 */
export async function loadModelFile(file, filename, options = {}) {
  const ext = extOf(filename);
  const buffer = await file.arrayBuffer();

  switch (ext) {
    case 'stl': {
      const geo = new STLLoader().parse(buffer);
      return wrapResult(geometryToGroup(geo, filename));
    }
    case 'ply': {
      const geo = new PLYLoader().parse(buffer);
      return wrapResult(geometryToGroup(geo, filename));
    }
    case 'obj': {
      const text = new TextDecoder().decode(buffer);
      const loader = new OBJLoader();
      const companions = options.companionFiles || [];
      const mtlFile = companions.find((f) => extOf(f.name) === 'mtl');
      if (mtlFile) {
        try {
          const mtlText = await mtlFile.text();
          const mtlLoader = new MTLLoader();
          const materials = mtlLoader.parse(mtlText, '');
          materials.preload();
          loader.setMaterials(materials);
        } catch {
          // MTL 失败时仍加载几何
        }
      }
      const obj = loader.parse(text);
      obj.traverse((child) => {
        if (child.isMesh && !child.material) {
          child.material = createDefaultMaterial();
          child.userData.isDefaultMaterial = true;
        }
        if (child.isMesh && child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((mat) => {
            mat.side = THREE.DoubleSide;
          });
        }
      });
      return wrapResult(obj);
    }
    case '3mf': {
      const object = new ThreeMFLoader().parse(buffer);
      object.rotation.set(-Math.PI / 2, 0, 0);
      object.traverse((child) => {
        if (child.isMesh) {
          if (!child.material) {
            child.material = createDefaultMaterial();
            child.userData.isDefaultMaterial = true;
          }
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((mat) => {
            mat.side = THREE.DoubleSide;
          });
        }
      });
      return wrapResult(object);
    }
    case 'glb':
    case 'gltf': {
      const loader = new GLTFLoader();
      const gltf = await new Promise((resolve, reject) => {
        loader.parse(
          buffer,
          '',
          (result) => resolve(result),
          (err) => reject(err instanceof Error ? err : new Error(String(err))),
        );
      });
      const scene = gltf.scene || gltf.scenes?.[0] || new THREE.Group();
      return wrapResult(scene, gltf.animations || []);
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      const loader = new FBXLoader();
      const object = loader.parse(buffer, '');
      object.traverse((child) => {
        if (child.isMesh) {
          if (!child.material) {
            child.material = createDefaultMaterial();
            child.userData.isDefaultMaterial = true;
          }
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((mat) => {
            if (mat) mat.side = THREE.DoubleSide;
          });
        }
      });
      return wrapResult(object, object.animations || []);
    }
    case 'step':
    case 'stp': {
      const occt = await getOcct();
      const result = occt.ReadStepFile(new Uint8Array(buffer), null);
      return wrapResult(occtMeshesToGroup(result, 'STEP'));
    }
    case 'iges':
    case 'igs': {
      const occt = await getOcct();
      const result = occt.ReadIgesFile(new Uint8Array(buffer), null);
      return wrapResult(occtMeshesToGroup(result, 'IGES'));
    }
    default:
      throw new Error(
        `不支持的格式：.${ext || '未知'}。请使用 STL/OBJ/3MF/PLY/GLB/glTF/FBX/STEP/IGES`,
      );
  }
}

export const SUPPORTED_EXT = [
  'stl',
  'obj',
  '3mf',
  'ply',
  'glb',
  'gltf',
  'fbx',
  'step',
  'stp',
  'iges',
  'igs',
];

export { hasRichMaterial, DEFAULT_COLOR };
