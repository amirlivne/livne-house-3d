import { defineConfig } from 'vite';
import path from 'node:path';
import fs from 'node:fs';

const hasNodeModulesThree = fs.existsSync(path.resolve('node_modules/three'));

export default defineConfig({
  base: './',
  publicDir: 'public',
  server: {
    port: 5173,
    strictPort: false,
    cors: true,
  },
  resolve: {
    alias: hasNodeModulesThree
      ? {}
      : {
          'three/addons/controls/OrbitControls.js': path.resolve('src/vendor/OrbitControls.js'),
          three: path.resolve('src/vendor/three.module.min.js'),
        },
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
});
