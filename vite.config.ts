import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin, ViteDevServer } from 'vite'
import { profileSegment } from './client/src/lib/normalizeGithubInput.js'

// Vite's static middleware decodes the path before SPA fallback. Keep the
// browser URL intact while serving the shell for malformed profile segments.
function profileFallback(): Plugin {
  const install = (server: Pick<ViteDevServer, 'middlewares'>) => {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split('?')[0]
      if (req.method === 'GET' && path?.startsWith('/u/') && !profileSegment(path.slice(3).replace(/\/+$/, ''))) {
        req.url = '/index.html'
      }
      next()
    })
  }
  return {
    name: 'arsenic-profile-fallback',
    configureServer: install,
    configurePreviewServer: install,
  }
}

export default defineConfig({
  root: 'client',
  plugins: [profileFallback(), react()],
  publicDir: '../public',
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
        xfwd: true,
      },
      '/auth': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
        xfwd: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  test: {
    // Vite's root is client/, but the tests live in /tests at the project root.
    root: '.',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
