
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/providers-page.js','utf8')
// every property read on provider/view objects
const props = new Set()
for (const m of t.matchAll(/(?:provider|view|entry|custom)\.([a-zA-Z]+)/g)) props.add(m[1])
console.log('props:', [...props].sort().join(' '))
const i = t.indexOf("if (!view.available)")
console.log(t.slice(i, i + 2600))
