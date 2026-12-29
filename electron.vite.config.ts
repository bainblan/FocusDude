import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// Has to be absolute, or the dev server can't find the pages to prepare their libraries before they load.
const page = (name: string): string => path.join(import.meta.dirname, 'src/renderer', name)

export default defineConfig({
  main: {},
  // Sandboxed preload scripts must be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: page('index.html'), overlay: page('overlay.html') } }
    }
  }
})
