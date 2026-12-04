// Builds DS Bot's UI without forking it.
//
// `third_party/DS-Bot/app/vite.config.js` already resolves the DSH packages and
// extracts the static CSS in the right cascade order. Rather than duplicate that
// (it is ~11 KB and changes upstream), this config loads it, then overrides only
// root/outDir and adds Open Bot's bridge + brand layer.
//
// TODO(P1): verify against the pinned DS-Bot version; upstream may export a function
// or rely on `root` defaults. Keep the diff to this file small and reviewed on upgrade.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '..')
const upstreamApp = resolve(repo, 'third_party/DS-Bot/app')
const upstreamConfig = resolve(upstreamApp, 'vite.config.js')

if (!existsSync(upstreamConfig)) {
  throw new Error('third_party/DS-Bot is missing; run `pwsh scripts/fetch-third-party.ps1`')
}

const upstream = (await import(`file://${upstreamConfig.replaceAll('\\', '/')}`)).default
const base = typeof upstream === 'function' ? await upstream({ command: 'build', mode: 'production' }) : upstream

// A plain object: this file lives outside the app's node_modules, so importing
// `vite` here would resolve from D:\opencode\ui and fail. Vite accepts either form.
export default ({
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
      // Inject in <head> ahead of the deferred app module. Do not rewrite the main
      // script tag: upstream's own plugins may have replaced it already.
      transformIndexHtml(html) {
        return html
          .replace('<title>DS Bot</title>', '<title>Open Bot</title>')
          .replace(
            '</head>',
            '    <link rel="stylesheet" href="/brand.css">\n'
            + '    <script src="/bridge.js"></script>\n'
            + '  </head>',
          )
      },
      // Emit from the sources so the build never depends on a manual copy step.
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'bridge.js',
          source: readFileSync(resolve(here, 'src/bridge.js'), 'utf8'),
        })
        this.emitFile({
          type: 'asset',
          fileName: 'brand.css',
          source: readFileSync(resolve(here, 'src/brand.css'), 'utf8'),
        })
      },
    },
  ],
  // The bridge must be a same-origin script: the upstream CSP forbids inline script.
  publicDir: resolve(here, 'public'),
})