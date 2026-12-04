
import { readFileSync } from 'node:fs'
const root = 'D:/opencode/third_party/DS-Bot/ds-bot/src/client/'
const t = readFileSync(root + 'providers-page.js','utf8')
console.log('LEN', t.length)
for (const key of ['providers', 'needsKey', 'key.', 'roster.models', 'actions.provider']) {
  const i = t.indexOf(key)
  console.log('##', key, i)
  if (i > 0) console.log(JSON.stringify(t.slice(Math.max(0,i-300), i+400)))
}
