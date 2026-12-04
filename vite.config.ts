import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
    proxy: {
      '/ws': {
        target: 'ws://localhost:4444',
        ws: true,
      },
      '/health': {
        target: 'http://localhost:4444',
      },
      '/api': {
        target: 'http://localhost:4444',
      },
    },
  },
});
