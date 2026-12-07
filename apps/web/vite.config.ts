import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command }) => {
  // Older .env files (copied from .env.example before Phase 4) contain
  // NODE_ENV=development for the API. Vite would read that and make
  // `npm run build` a slow development build, so builds ignore it.
  if (command === 'build') process.env.VITE_USER_NODE_ENV = '';
  return {
    plugins: [react(), tailwindcss()],
    // Read VITE_* variables from the repo root .env so there is one env file.
    envDir: '../..',
    server: {
      port: 5173,
      proxy: { '/api': 'http://localhost:8787' },
    },
    preview: {
      port: 4173,
      proxy: { '/api': 'http://localhost:8787' },
    },
  };
});
