import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_WIDGET_BASE ?? '/embed/',
  server: {
    port: 5173,
    proxy:{
      '/api': 'http://localhost:3000',
      '/socket.io': {
        target: 'http://localhost:3000',
        ws: true,
      }
    }
  },
  build: {
    outDir: '../public',
    emptyOutDir: true,
  },
})
