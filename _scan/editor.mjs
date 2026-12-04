
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/providers-page.js','utf8')
const i = t.indexOf('function ProviderEditor')
const seg = t.slice(i, i + 6000)
for (const key of ['detail.key', 'setProviderKey', 'key.configured', 'fields', 'detail.models']) {
  const at = seg.indexOf(key)
  console.log('##', key, at)
  if (at > 0) console.log(JSON.stringify(seg.slice(Math.max(0, at - 260), at + 420)))
}
