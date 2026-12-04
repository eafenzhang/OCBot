
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/model-menu.js','utf8')
const i = t.indexOf('effort')
console.log(t.slice(Math.max(0, i - 1200), i + 2600))
