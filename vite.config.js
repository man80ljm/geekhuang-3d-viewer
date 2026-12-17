import { defineConfig } from 'vite';
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));

/** 构建前后把 occt JS+WASM 拷进 public / dist，保证离线可用（不经打包器改写） */
function copyOcctAssets(targetDir) {
  const srcDir = join(rootDir, 'node_modules/occt-import-js/dist');
  mkdirSync(targetDir, { recursive: true });
  for (const name of ['occt-import-js.js', 'occt-import-js.wasm']) {
    const src = join(srcDir, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, join(targetDir, name));
  }
}

export default defineConfig({
  base: '/',
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0,
    target: 'es2022',
  },
  plugins: [
    {
      name: 'copy-occt-assets',
      buildStart() {
        copyOcctAssets(join(rootDir, 'public/wasm'));
      },
      closeBundle() {
        copyOcctAssets(join(rootDir, 'dist/wasm'));
      },
    },
  ],
  server: {
    port: 5173,
  },
});
