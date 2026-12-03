// Builds DS Bot's UI without forking it.
//
// `third_party/DS-Bot/app/vite.config.js` already resolves the DSH packages and
// extracts the static CSS in the right cascade order. Rather than duplicate that
// (it is ~11 KB and changes upstream), this config loads it, then overrides only
// root/outDir and adds Open Bot's bridge + brand layer.
//
// TODO(P1): verify against the pinned DS-Bot version; upstream may export a function
// or rely on `root` defaults. Keep the diff to this file small and reviewed on upgrade.

import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..')
const upstreamApp = resolve(repo, 'third_party/DS-Bot/app')
const upstreamConfig = resolve(upstreamApp, 'vite.config.js')

if (!existsSync(upstreamConfig)) {
  throw new Error('third_party/DS-Bot is missing; run `pwsh scripts/fetch-third-party.ps1`')
}

const upstream = (await import(`file://${upstreamConfig.replaceAll('\\', '/')}`)).default
const base = typeof upstream === 'function' ? await upstream({ command: 'build', mode: 'production' }) : upstream

export default defineConfig({
  ...base,
  root: resolve(upstreamApp, 'ui'),
  build: {
    ...base.build,
    outDir: resolve(here, 'dist'),
    emptyOutDir: true,
  },
  plugins: [
    ...(base.plugins ?? []),
    {
      name: 'openbot-brand',
      transformIndexHtml(html) {
        return html
          .replace('<title>DS Bot</title>', '<title>Open Bot</title>')
          .replace(
            '</head>',
            '    <link rel="stylesheet" href="/brand.css">\n  </head>',
          )
          // The bridge must exist before the app module runs, and the upstream CSP
          // forbids inline script, so it is a same-origin file.
          .replace(
            '<script type="module" src="./src/main.js"></script>',
            '<script src="/bridge.js"></script>\n<script type="module" src="./src/main.js"></script>',
          )
      },
    },
  ],
  // The bridge must be a same-origin script: the upstream CSP forbids inline script.
  publicDir: resolve(here, 'public'),
})