import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@repo': repoRoot } },
  // the site shows the real RTL and tests of the repository (one folder up)
  server: { fs: { allow: [repoRoot] } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
})
