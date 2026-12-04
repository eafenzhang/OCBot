
import { readFileSync } from 'node:fs'
const t = readFileSync('D:/opencode/third_party/DS-Bot/ds-bot/src/client/providers-page.js','utf8')
const i = t.indexOf('export function ProviderPage')
console.log(t.slice(i, i + 4200))
