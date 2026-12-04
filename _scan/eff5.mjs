
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/model-menu.js','utf8')
for (const key of ['onEffort', 'setEffort', 'effort:', 'patch', 'updateBot']) {
  const i = t.indexOf(key)
  console.log('##', key, i)
  if (i > 0) console.log(JSON.stringify(t.slice(Math.max(0, i-260), i+340)))
}
