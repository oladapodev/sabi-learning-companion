import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true, // keep the browser's Host header: the account API compares it with Origin to refuse cross-site requests
    proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false }, '/voice-sample.mp3': { target: 'http://127.0.0.1:8787', changeOrigin: false } } },
  test: { environment: 'jsdom', include: ['tests/**/*.test.ts?(x)'] },
} as any);
