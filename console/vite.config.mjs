import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'console',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../app/console-dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    strictPort: true
  }
})
