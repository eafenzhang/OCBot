
const base = 'http://127.0.0.1:64348'
const auth = 'Basic ' + Buffer.from('opencode:VjVPW5h3ubKfQLeTnP5YQFwq1NXQvpKaPmdsSFoxHoA').toString('base64')
const headers = { authorization: auth, accept: 'application/json' }
const r = await fetch(base + '/api/config', { headers })
const body = await r.json()
const docs = Array.isArray(body) ? body : (body.data ?? [])
console.log('documents:', docs.length)
for (const d of docs) {
  const providers = d?.info?.providers
  console.log('provider ids:', providers ? Object.keys(providers).join(',') : 'none')
  if (providers) {
    for (const [id, p] of Object.entries(providers)) {
      console.log(' -', id, 'name:', p.name, 'models:', Object.keys(p.models ?? {}).length, 'key:', JSON.stringify(p.key ?? null).slice(0, 80))
      const first = Object.entries(p.models ?? {})[0]
      if (first) console.log('   model sample:', first[0], JSON.stringify(first[1]).slice(0, 300))
    }
  }
}
