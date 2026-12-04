
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
const roots = ['D:/opencode/third_party/DS-Bot/ds-bot/src/client','D:/opencode/third_party/DS-Bot/app/ui/src']
const files=[]
function walk(d){for(const n of readdirSync(d)){if(n==='node_modules')continue;const p=join(d,n);const st=statSync(p);st.isDirectory()?walk(p):files.push(p)}}
roots.forEach(walk)
for (const f of files) {
  if (!/\.js$/.test(f)) continue
  const t = readFileSync(f,'utf8')
  if (!/effort/i.test(t)) continue
  if (!/call\('send'|send:\s*\(/.test(t)) continue
  console.log('##', f.split(/[\\/]/).slice(-2).join('/'))
  let i = t.search(/effort/i)
  console.log(JSON.stringify(t.slice(Math.max(0,i-240), i+300)))
}
