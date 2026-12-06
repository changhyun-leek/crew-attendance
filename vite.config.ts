import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const builtAt = Date.now()
const release = { commit: process.env.GITHUB_SHA || new Date(builtAt).toISOString().replace(/\D/g, ''), builtAt }

function buildPwaServiceWorker(): Plugin {
  return {
    name: 'build-attendance-service-worker',
    apply: 'build',
    generateBundle() {
      const template = readFileSync(new URL('./scripts/sw-template.js', import.meta.url), 'utf8')
      this.emitFile({ type: 'asset', fileName: 'deploy-stamp.json', source: JSON.stringify(release) })
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace(/__BUILD_VERSION__/g, release.commit),
      })
    },
  }
}

export default defineConfig({
  base: '/crew-attendance/',
  define: { __APP_RELEASE__: JSON.stringify(release) },
  plugins: [
    react(),
    buildPwaServiceWorker(),
  ],
})
