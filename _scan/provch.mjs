
import { readFileSync } from 'node:fs'
const ch = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/host/channel.js','utf8')
for (const k of ["case 'providers'", "case 'provider-key'", "case 'provider-add'", "case 'provider-save'", "case 'provider-remove'", "case 'provider-models'", "case 'efforts'", "case 'usage'"]) {
  const i = ch.indexOf(k)
  console.log('##', k, i)
  if (i > 0) console.log(ch.slice(i, i + 600))
}
