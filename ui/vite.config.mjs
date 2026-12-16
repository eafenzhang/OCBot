// Builds DS Bot's UI without forking it.
//
// `third_party/DS-Bot/app/vite.config.js` already resolves the DSH packages and
// extracts the static CSS in the right cascade order. Rather than duplicate that
// (it is ~11 KB and changes upstream), this config loads it, then overrides only
// root/outDir and adds OC Bot's bridge + brand layer.
//
// TODO(P1): verify against the pinned DS-Bot version; upstream may export a function
// or rely on `root` defaults. Keep the diff to this file small and reviewed on upgrade.

import { existsSync, readFileSync } from 'node:fs'
import { ocbotFeatures } from './ocbot-features.mjs'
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
  resolve: {
    ...(base.resolve ?? {}),
    dedupe: ['react', 'react-dom'],
    alias: {
      ...(base.resolve && !Array.isArray(base.resolve.alias) && base.resolve.alias ? base.resolve.alias : {}),
      react: resolve(upstreamApp, 'node_modules/react'),
    },
  },
  plugins: [
    {
      name: 'ocbot-tools-page',
      enforce: 'pre',
      resolveId(id) {
        if (id === 'ocbot-tools-page') return resolve(here, 'src', 'ocbot-tools-page.js')
      },
    },
    // Runs first: it rewrites upstream modules before any other plugin sees them.
    ocbotFeatures({ featuresPath: resolve(here, 'features.json') }),
    ...(base.plugins ?? []),
    {
      name: 'ocbot-brand',
      // Inject in <head> ahead of the deferred app module. Do not rewrite the main
      // script tag: upstream's own plugins may have replaced it already.
      transformIndexHtml(html) {
        return html
          .replace('<title>DS Bot</title>', '<title>OC Bot</title>')
          .replace(
            '</head>',
            '    <link rel="icon" type="image/png" sizes="24x24" href="/ocbot-icon-24.png?v=5">\n'
            + '    <link rel="icon" type="image/png" sizes="32x32" href="/ocbot-icon-32.png?v=5">\n'
            + '    <link rel="icon" type="image/png" sizes="48x48" href="/ocbot-icon-48.png?v=5">\n'
            + '    <link rel="icon" type="image/png" sizes="64x64" href="/ocbot-icon-64.png?v=5">\n'
            + '    <link rel="icon" type="image/png" sizes="256x256" href="/ocbot-icon.png?v=5">\n'
            + '    <link rel="icon" type="image/x-icon" sizes="any" href="/favicon.ico?v=5">\n'
            + '    <link rel="apple-touch-icon" href="/ocbot-icon.png?v=5">\n'
            + '    <link rel="stylesheet" href="/brand.css">\n'
            + '    <script src="/bridge.js"></script>\n'
            + '  </head>',
          )
      },
      // OC Bot shows tool cards in Bot mode too. Upstream deliberately renders non-Bot
      // tools silently there; this build-time transform removes only that gate, leaving
      // the sources under third_party untouched.
      transform(code, id) {
        const file = id.replaceAll('\\', '/');
        if (!file.endsWith('/app/ui/src/session-chat.js')) return null;
        let out = code;
        out = out.replace(
          /if \(row\.kind === 'tool' && !classic\) \{\s*if \(!hasBotToolInTree\(row\.block\)\) \{\s*if \(row\.block\?\.kind === 'tool-result'\) return \[\]\s*silentTool = true\s*\}\s*\}/g,
          '/* OC Bot: settled tools stay visible in Bot mode. */',
        );
        out = out.replace(
          /if \(row\.kind === 'tool' && !classic\) \{\s*if \(!hasBotToolInTree\(row\.block\)\) \{\s*if \(row\.block\?\.kind === 'tool-result'\) continue\s*silentTool = true\s*\}\s*\}/g,
          '/* OC Bot: settled tools stay visible in Bot mode. */',
        );
        // In Bot mode SessionToolRow always delegates to DS Bot's ToolCell, which draws
        // only Bot-level tools. Use the classic ToolCallCard/GenericToolCard path so
        // opencode's read/execute/edit calls get a card too.
        out = out.replace(
          "  if (!classic) {\n    const callId = row.block?.callId || row.callId || ''",
          "  if (false) {\n    const callId = row.block?.callId || row.callId || ''",
        );
        return out === code ? null : { code: out, map: null };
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
        this.emitFile({
          type: 'asset',
          fileName: 'favicon.ico',
          source: readFileSync(resolve(here, '..', 'packaging', 'ocbot.ico')),
        })
        for (const name of ['ocbot-icon.png', 'ocbot-icon-24.png', 'ocbot-icon-32.png', 'ocbot-icon-48.png', 'ocbot-icon-64.png']) {
          this.emitFile({
            type: 'asset',
            fileName: name,
            source: readFileSync(resolve(here, 'src', name)),
          })
        }
      },
    },
  ],
  // The bridge must be a same-origin script: the upstream CSP forbids inline script.
  publicDir: resolve(here, 'public'),
})