import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  // Sandboxed preload scripts must be CommonJS.
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: 'src/renderer/index.html', overlay: 'src/renderer/overlay.html' } }
    }
  }
})
