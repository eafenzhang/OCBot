
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/team-core/actions.js','utf8')
const i = t.indexOf('effort')
console.log(JSON.stringify(t.slice(Math.max(0,i-300), i+400)))
