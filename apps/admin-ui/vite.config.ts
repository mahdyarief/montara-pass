import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => ({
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
    port: 3001,
    strictPort: true,
    // The production bundle calls the API's own origin; in development the
    // dev server proxies /v1 there, so no CORS either way.
    proxy: {
      '/v1': {
        // The montara-pass API answers under /v1. It defaults to :8080, like
        // this repo's webhook: give one of them another port when both run.
        target: loadEnv(mode, process.cwd(), '').VITE_API_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 3001,
    strictPort: true,
  },
}))
