import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (/[\/](react|react-dom|react-router|scheduler)[\/]/.test(id)) return 'react';
          // Dexie (offline register database) stays out of the shared chunk so the public shop never downloads it.
          if (/[\/]dexie[\/]/.test(id)) return 'offline-db';
          if (/[\/](@tanstack|zustand|zod)[\/]/.test(id)) return 'data';
          return undefined;
        },
      },
    },
  },
  server: { port: 5173, strictPort: true, proxy: { '/api': { target: 'http://localhost:8787', changeOrigin: true } } },
});
