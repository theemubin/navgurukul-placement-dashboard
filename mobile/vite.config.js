import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app is served from inside the APK, so all asset paths must be relative.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 3100 },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600
  }
});
