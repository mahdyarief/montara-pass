import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

// The Go API answers under /v1; override the target when it is not on :8080.
const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:8080'

export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
    }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
    // packages/shared imports these too: one copy each, or its form and query
    // contexts would not be the app's.
    dedupe: ['react', 'react-dom', '@tanstack/react-form', '@tanstack/react-query'],
  },
  server: {
    port: 3000,
    strictPort: true,
    // The production bundle calls the API's own origin; in development the
    // dev server proxies /v1 there, so no CORS either way.
    proxy: {
      '/v1': { target: apiTarget, changeOrigin: true },
    },
  },
  preview: {
    port: 3000,
    strictPort: true,
  },
})
