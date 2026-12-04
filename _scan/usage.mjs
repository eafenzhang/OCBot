
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/usage-page.js','utf8')
for (const key of ['actions.usage', 'view.', 'days', 'totals']) {
  const i = t.indexOf(key)
  console.log('##', key, i)
  if (i > 0) console.log(JSON.stringify(t.slice(Math.max(0,i-200), i+400)))
}
