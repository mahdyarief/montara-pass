import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vite'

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
  // No proxy: like production, the bundle calls the API on its own origin
  // (VITE_API_URL, http://localhost:8080 in development), which must list
  // this app's origin in CORS_ALLOWED_ORIGINS.
  server: {
    port: 3000,
    strictPort: true,
  },
  preview: {
    port: 3000,
    strictPort: true,
  },
})
