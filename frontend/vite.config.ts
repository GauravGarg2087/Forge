
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: process.env.FORGE_GATEWAY_PROXY_TARGET || 'http://localhost:8080',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/chat-api': {
          target: process.env.FORGE_CHAT_PROXY_TARGET || 'http://localhost:8082',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/chat-api/, '/channels'),
        },
        '/chat-auth': {
          target: process.env.FORGE_CHAT_PROXY_TARGET || 'http://localhost:8082',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/chat-auth/, '/auth'),
        },
        '/chat-ws': {
          target: process.env.FORGE_CHAT_PROXY_TARGET || 'http://localhost:8082',
          changeOrigin: true,
          ws: true,
          rewrite: (path) => path.replace(/^\/chat-ws/, '/ws'),
        },
      },
    },
})
