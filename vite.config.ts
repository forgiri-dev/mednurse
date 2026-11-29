import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Set VITE_HTTPS=1 to serve the dev client over self-signed HTTPS.
// Android Chrome only allows the microphone and location on secure origins.
const useHttps = process.env.VITE_HTTPS === '1';

export default defineConfig({
  root: 'client',
  // .env lives in the repo root, not in client/.
  envDir: '..',
  plugins: [react(), ...(useHttps ? [basicSsl()] : [])],
  server: {
    host: true,
    port: 5173,
    // The client imports the shared intent code from ../shared.
    fs: { allow: ['..'] },
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
