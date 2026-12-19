import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [svelte()],
  assetsInclude: ['**/*.glb'],
  server: {
    port: 5173,
    cors: true,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      $lib: fileURLToPath(new URL('./src/lib', import.meta.url)),
      '@lancer-lite/engine': fileURLToPath(new URL('../../packages/engine/src/index.ts', import.meta.url)),
      '@lancer-lite/obr': fileURLToPath(new URL('../../packages/obr/src/index.ts', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        background: fileURLToPath(new URL('./background.html', import.meta.url)),
        action: fileURLToPath(new URL('./action.html', import.meta.url)),
        dice3d: fileURLToPath(new URL('./dice3d.html', import.meta.url)),
      },
    },
  },
})
