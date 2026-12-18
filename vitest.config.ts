import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@lancer-lite/engine': fileURLToPath(new URL('./packages/engine/src/index.ts', import.meta.url)),
      '@lancer-lite/obr': fileURLToPath(new URL('./packages/obr/src/index.ts', import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: [
      'packages/**/*.spec.ts',
      'apps/**/*.spec.ts',
    ],
  },
})
