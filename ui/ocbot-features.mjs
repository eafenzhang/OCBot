// Build-time removal of the DS Bot surfaces OC Bot does not support.
//
// `third_party/` is read-only, so "delete" here means two things that happen at build
// time and never in the sources:
//
//   - a settings page's lazy export becomes a null component, so its module is never
//     imported and its chunk never reaches `dist`;
//   - the settings navigation and the settings search stop listing the page.
//
// Every transform asserts its anchor. If an upstream upgrade moves one of these
// literals the build fails instead of quietly shipping the pages again.

import { readFileSync } from 'node:fs'

export function ocbotFeatures({ featuresPath }) {
  const features = JSON.parse(readFileSync(featuresPath, 'utf8'))
  const removedPages = new Set([
    ...(features.removed?.pages ?? []),
    ...(features.postponed?.pages ?? []),
  ])
  const removedComponents = new Set(features.removed?.components ?? [])

  const missing = (what, id) => {
    throw new Error(`ocbot-features: ${what} not found in ${id}; upstream layout changed`)
  }

  return {
    name: 'ocbot-features',
    enforce: 'pre',
    transform(code, id) {
      const file = id.replaceAll('\\', '/')
      let out = null
      if (file.endsWith('/app/ui/src/settings-pages-lazy.js')) {
        out = stubLazyExports(code, removedComponents, file, missing)
      } else if (file.endsWith('/ds-bot/src/client/settings.js')) {
        out = filterList(code, 'const NAV_GROUPS = [', removedPages, file, missing,
          'group', '.map((group) => ({ ...group, pages: group.pages.filter(([page]) => !__ocbotRemovedPages.has(page)) })).filter((group) => group.pages.length > 0)')
      } else if (file.endsWith('/ds-bot/src/client/settings-palette.js')) {
        out = filterList(code, 'export const SEARCH_ENTRIES = [', removedPages, file, missing,
          'entry', '.filter((entry) => !__ocbotRemovedPages.has(entry.page))')
      } else if (file.endsWith('/ds-bot/src/client/about.js')) {
        // The About page links to the feedback page, which no longer exists, and imports
        // one date helper from it; inlining the helper keeps feedback.js out of dist.
        out = code.includes('inlineFeedback ? null :')
          ? code.replace('inlineFeedback ? null :', 'true ? null :')
          : null
        const source = out ?? code
        const withHelper = source
          .replace(/import \{ whenText \} from '\.\/feedback\.js'\n?/, '')
          .replace(
            /^(?:import[^\n]*\n)+/,
            (imports) => imports + "const whenText = (time) => { const d = new Date(time); const today = new Date().toDateString() === d.toDateString(); const clock = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); return today ? clock : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + clock }\n",
          )
        if (withHelper !== source) out = withHelper
      } else if (file.endsWith('/ds-bot/src/client/details-drawer.js')) {
        // The details panel offers a working-folder picker (no host support), a memory
        // row (no store) and a schedule summary that polls an endpoint this engine does
        // not serve. Drop the two that are unconditional here; memory hides itself via
        // the roster flag.
        out = dropLines(code, ['h(ScheduleSummary,'], file, missing)
        out = dropCalls(out, ["h('div', { key: 'folder', className: 'bt-drawer-model' }"], file, missing)
      } else if (file.endsWith('/ds-bot/src/client/create-bot.js')) {
        // No agent presets, no local-agent routes and no avatar library on this host:
        // hide those controls instead of letting them answer "not implemented".
        out = dropLines(code, [
          'h(RunModeSwitch,',
        ], file, missing)
        out = out.replace("!local ? h('div', { className: 'bt-field' },", "false ? h('div', { className: 'bt-field' },")
      } else if (file.endsWith('/ds-bot/src/client/new-chat.js')) {
        // Group chats and a DSH agent have no host here; their menu entries would open
        // flows that answer bot/not-implemented.
        out = dropLines(code, [
          "options.push({ key: 'agent'",
        ], file, missing)
      } else if (file.endsWith('/ds-bot/src/client/sidebar.js')) {
        out = dropLines(code, [
          "[t('Connectors'), ConnectorIcon,",
        ], file, missing)
      } else if (file.endsWith('/ds-bot/src/client/settings-overview.js')) {
        out = dropCalls(code, [
          'h(Tile, { icon: icons.connectors,',
          'h(Tile, { icon: icons.capabilities,',
          "h('span', null, t('Group chats · {count}'",
        ], file, missing)
      } else if (file.endsWith('/ds-bot/src/client/text.js')) {
        out = enhanceRunStats(code, file, missing)
      }

      // No DSH engine: none of its settings sections has data behind it.
      if (file.endsWith('/ds-bot/src/client/settings.js')) {
        const src = out ?? code
        const anchor = 'const extra = dshPages(dsh)'
        if (src.includes(anchor)) out = src.replace(anchor, 'const extra = []')
      }

      // The product is OC Bot; upstream names itself in user-facing strings only.
      const branded = (out ?? code).replaceAll('DS Bot', 'OC Bot')
      if (branded !== code) out = branded
      else if (out === null) return null
      if (out === code) return null
      return { code: out, map: null }
    },
  }
}

// Adds opencode's context buckets and instruction entries to the details status line.
function enhanceRunStats(code, file, missing) {
  const anchor = "  const used = pressure?.projectedTokens ?? pressure?.pressureTokens\n  if (Number.isFinite(used) && pressure.contextWindow > 0) {\n    shown.push({\n      key: 'context',\n      text: t('Context {percent}%', { percent: Math.min(100, Math.round((used / pressure.contextWindow) * 100)) }),\n      title: t('{used} of {total} tokens of context in use', { used: formatTokens(used), total: formatTokens(pressure.contextWindow) }),\n    })\n  }\n  return shown"
  if (!code.includes(anchor)) missing('runStatsOf context block', file)
  const replacement = "  const used = pressure?.projectedTokens ?? pressure?.pressureTokens\n  if (Number.isFinite(used) && pressure.contextWindow > 0) {\n    const bucketText = Array.isArray(values?.contextBuckets)\n      ? values.contextBuckets.slice(0, 4).map((bucket) => String(bucket?.id ?? '') + ' ' + formatTokens(Number(bucket?.tokens) || 0)).filter((line) => line.trim() !== '').join(', ')\n      : ''\n    const baseTitle = t('{used} of {total} tokens of context in use', { used: formatTokens(used), total: formatTokens(pressure.contextWindow) })\n    shown.push({\n      key: 'context',\n      text: t('Context {percent}%', { percent: Math.min(100, Math.round((used / pressure.contextWindow) * 100)) }),\n      title: bucketText === '' ? baseTitle : baseTitle + ' — ' + bucketText,\n    })\n  }\n  const instructions = Array.isArray(values?.instructions) ? values.instructions : []\n  if (instructions.length > 0) {\n    shown.push({\n      key: 'instructions',\n      text: t('{count} instructions', { count: instructions.length }),\n      title: instructions.map((entry) => String(entry?.key ?? entry)).join(', '),\n    })\n  }\n  return shown"
  return code.replace(anchor, replacement)
}

// Inserts the removed-page set before `anchor` and appends a filter to the array literal
// it starts. The array is found by bracket matching, so reformatting upstream is fine.
function filterList(code, anchor, removed, file, missing, itemName, chain) {
  const at = code.indexOf(anchor)
  if (at < 0) missing(anchor, file)
  const open = code.indexOf('[', at)
  const close = findClose(code, open)
  if (close < 0) missing(`${anchor} end`, file)
  const head = `const __ocbotRemovedPages = new Set(${JSON.stringify([...removed])})\n`
  return code.slice(0, at) + head + code.slice(at, close + 1) + chain + code.slice(close + 1)
}

function stubLazyExports(code, removed, file, missing) {
  let out = code
  // These loaders only served the two connector pages; leaving them would keep their
  // dynamic imports alive and the chunks in dist.
  for (const name of ['loadConnectorsChunk', 'loadImChunk']) out = dropConst(out, name)

  const marker = '\nexport const '
  const parts = out.split(marker)
  if (parts.length < 2) missing('lazy page exports', file)

  const found = new Set()
  const rebuilt = parts.map((part, index) => {
    if (index === 0) return part
    const eq = part.indexOf('=')
    const name = eq > 0 ? part.slice(0, eq).trim() : ''
    if (!removed.has(name)) return marker + part
    found.add(name)
    return `${marker}${name} = () => null\n`
  })

  const absent = [...removed].filter((name) => !found.has(name))
  if (absent.length > 0) missing(`lazy exports (${absent.join(', ')})`, file)
  return rebuilt.join('')
}

// Removes whole lines that start with one of these anchors. Used for array entries that
// upstream writes one per line.
function dropLines(code, anchors, file, missing) {
  let out = code
  for (const anchor of anchors) {
    const at = out.indexOf(anchor)
    if (at < 0) missing(anchor, file)
    const lineStart = out.lastIndexOf('\n', at) + 1
    const lineEnd = out.indexOf('\n', at)
    const next = lineEnd < 0 ? out.length : lineEnd + 1
    out = out.slice(0, lineStart) + out.slice(next)
  }
  return out
}

// Removes a call expression starting at `anchor` (for example an h(Tile, …) entry).
function dropCalls(code, anchors, file, missing) {
  let out = code
  for (const anchor of anchors) {
    const at = out.indexOf(anchor)
    if (at < 0) missing(anchor, file)
    const open = out.indexOf('(', at)
    const close = findClose(out, open)
    if (close < 0) missing(`${anchor} end`, file)
    let end = close + 1
    while (end < out.length && (out[end] === ' ' || out[end] === '\t')) end += 1
    if (out[end] === ',') end += 1
    let start = at
    while (start > 0 && (out[start - 1] === ' ' || out[start - 1] === '\t')) start -= 1
    out = out.slice(0, start) + out.slice(end)
  }
  return out
}

function dropConst(code, name) {
  const anchor = `const ${name} =`
  const at = code.indexOf(anchor)
  if (at < 0) return code
  const end = statementEnd(code, at + anchor.length)
  if (end < 0) return code
  return code.slice(0, at) + code.slice(end + 1)
}

// Index of the bracket that closes the one at `start`, skipping strings and comments.
function findClose(code, start) {
  const open = code[start]
  const close = open === '[' ? ']' : open === '{' ? '}' : ')'
  let depth = 0
  for (let i = start; i < code.length; i += 1) {
    const c = code[i]
    if (c === '/' && code[i + 1] === '/') { const nl = code.indexOf('\n', i); i = nl < 0 ? code.length : nl; continue }
    if (c === '/' && code[i + 1] === '*') { const end = code.indexOf('*/', i + 2); i = end < 0 ? code.length : end + 1; continue }
    if (c === "'" || c === '"' || c === '`') { i = skipString(code, i); continue }
    if (c === open) depth += 1
    else if (c === close) { depth -= 1; if (depth === 0) return i }
  }
  return -1
}

// Index of the newline that ends the statement starting at `start`, at depth zero.
function statementEnd(code, start) {
  let depth = 0
  for (let i = start; i < code.length; i += 1) {
    const c = code[i]
    if (c === '/' && code[i + 1] === '/') { const nl = code.indexOf('\n', i); i = nl < 0 ? code.length : nl; continue }
    if (c === '/' && code[i + 1] === '*') { const end = code.indexOf('*/', i + 2); i = end < 0 ? code.length : end + 1; continue }
    if (c === "'" || c === '"' || c === '`') { i = skipString(code, i); continue }
    if (c === '(' || c === '[' || c === '{') depth += 1
    else if (c === ')' || c === ']' || c === '}') depth -= 1
    else if (c === '\n' && depth === 0) return i
  }
  return -1
}

function skipString(code, start) {
  const quote = code[start]
  for (let i = start + 1; i < code.length; i += 1) {
    if (code[i] === '\\') { i += 1; continue }
    if (code[i] === quote) return i
  }
  return code.length
}