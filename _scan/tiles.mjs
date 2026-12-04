
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/settings-overview.js','utf8')
const i = t.indexOf("h(Tile, {")
let at = i, n = 0
while (at >= 0 && n < 8) {
  console.log('---', JSON.stringify(t.slice(at, at + 120)))
  at = t.indexOf("h(Tile, {", at + 1)
  n++
}
