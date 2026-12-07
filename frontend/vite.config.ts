import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5190,
    // The FastAPI backend: `make up` publishes it on :8040; inside compose dev it is backend:8000.
    proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://localhost:8040' },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
