import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 개발 서버(npm run dev)에서는 /api 를 로컬 gateway(docker compose)로 넘긴다
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost',
    },
  },
});
