import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Only exists inside Cloudflare.
  resolve: { alias: { 'cloudflare:workers': path.join(import.meta.dirname, 'test/workers-stub.ts') } }
})
