// Static files and the SPA fallback. The UI is built by ui/ and copied to
// OPENBOT_UI_DIR; when it is missing we serve a placeholder instead of a 404 so the
// shell's acceptance check has something to show.

import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { sendText } from '../http/envelope.mjs'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
}

export function serveStatic(req, res, { uiDir, pathname }) {
  if (!uiDir || !existsSync(uiDir)) return placeholder(res)

  const root = resolve(uiDir)
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const target = resolve(join(root, normalize(relative)))
  if (target !== root && !target.startsWith(root + sep)) return sendText(res, 'forbidden', 403)

  const file = existsSync(target) && statSync(target).isFile() ? target : join(root, 'index.html')
  if (!existsSync(file)) return placeholder(res)

  const type = TYPES[extname(file)] ?? 'application/octet-stream'
  // Only hashed build assets are immutable. bridge.js, brand.css and index.html keep
  // their names across builds, so caching them would pin an old UI in the embed.
  const immutable = pathname.startsWith('/assets/') && !type.startsWith('text/html')
  res.writeHead(200, { 'content-type': type, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-store' })
  createReadStream(file).pipe(res)
}

function placeholder(res) {
  sendText(res, PLACEHOLDER, 200, 'text/html; charset=utf-8')
}

const PLACEHOLDER = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Open Bot</title>
<style>body{font:14px/1.6 system-ui;margin:0;display:grid;place-items:center;height:100vh;background:#111;color:#ddd}
main{max-width:520px;padding:32px}h1{font-size:18px;margin:0 0 8px}code{background:#222;padding:2px 6px;border-radius:4px}</style>
</head><body><main><h1>Open Bot engine is running</h1>
<p>UI 构建产物不存在。运行 <code>pwsh scripts/build.ps1</code> 生成 <code>ui/dist</code>，然后重启引擎。</p>
<p>This placeholder proves the shell → engine → CEF path end to end.</p></main></body></html>`