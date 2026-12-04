
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
const root = 'D:/opencode/third_party/DS-Bot/ds-bot/src/host'
const files=[]
function walk(d){for(const n of readdirSync(d)){if(n==='node_modules')continue;const p=join(d,n);const st=statSync(p);st.isDirectory()?walk(p):files.push(p)}}
walk(root)
for (const f of files) {
  if (!/\.js$/.test(f)) continue
  const t = readFileSync(f,'utf8')
  if (!t.includes('providersView')) continue
  console.log('##', f.replace(root + '/',''))
  const i = t.indexOf('providersView')
  console.log(t.slice(Math.max(0,i-200), i+1800))
}
