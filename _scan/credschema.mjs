
import { readFileSync } from 'node:fs'
const spec = JSON.parse(readFileSync(process.env.TEMP + '/oc-openapi.json', 'utf8'))
for (const name of ['Credential.CreateInput', 'Credential', 'Integration']) {
  const s = spec.components.schemas[name]
  if (s) console.log(name, JSON.stringify(s, null, 1).slice(0, 1600))
}
const r = spec.components.schemas['Credential.CreateInput']
console.log('\nCreateInput props:', JSON.stringify(r?.properties, null, 1).slice(0, 1200))
