/**
 * postinstall：将 occt-import-js 的 JS + WASM 复制到 public/wasm，供开发与打包使用。
 */
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'node_modules/occt-import-js/dist');
const destDir = join(root, 'public/wasm');

const files = ['occt-import-js.js', 'occt-import-js.wasm'];

mkdirSync(destDir, { recursive: true });

for (const name of files) {
  const src = join(srcDir, name);
  if (!existsSync(src)) {
    console.warn('[copy-wasm] 未找到', src);
    continue;
  }
  const dest = join(destDir, name);
  copyFileSync(src, dest);
  console.log('[copy-wasm] 已复制到', dest);
}
