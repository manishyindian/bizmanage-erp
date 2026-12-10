import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const backend = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'
  const proxy = Object.fromEntries(
    ['/api', '/health', '/invoice', '/manifest.json', '/sw.js'].map((path) => [
      path,
      { target: backend, changeOrigin: true },
    ]),
  )

  return {
    plugins: [react()],
    server: { proxy },
  }
})
