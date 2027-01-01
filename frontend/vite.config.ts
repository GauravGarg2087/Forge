
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
        '/chat-api': {
          target: 'http://localhost:8082',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/chat-api/, '/channels'),
        },
        '/chat-auth': {
          target: 'http://localhost:8082',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/chat-auth/, '/auth'),
        },
        '/chat-ws': {
          target: 'http://localhost:8082',
          changeOrigin: true,
          ws: true,
          rewrite: (path) => path.replace(/^\/chat-ws/, '/ws'),
        },
      },
    },
})
