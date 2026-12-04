
import { readFileSync } from 'node:fs'
const spec = JSON.parse(readFileSync(process.env.TEMP + '/oc-openapi.json', 'utf8'))
for (const p of ['/api/credential', '/api/credential/{credentialID}', '/api/integration', '/api/provider']) {
  const item = spec.paths[p]
  if (!item) { console.log('missing', p); continue }
  console.log('##', p, Object.keys(item).join(','))
  for (const [m, op] of Object.entries(item)) {
    const body = op.requestBody ? JSON.stringify(op.requestBody).slice(0, 500) : ''
    console.log(' ', m.toUpperCase(), body)
  }
}
