import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The API runs on :8000; proxying /api keeps the browser on one origin (no CORS).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000',
      '/health': 'http://localhost:8000',
    },
  },
})
