
const base = 'http://127.0.0.1:64348'
const auth = 'Basic ' + Buffer.from('opencode:VjVPW5h3ubKfQLeTnP5YQFwq1NXQvpKaPmdsSFoxHoA').toString('base64')
const headers = { authorization: auth, accept: 'application/json' }
const body = await (await fetch(base + '/api/config', { headers })).json()
const docs = Array.isArray(body) ? body : (body.data ?? [])
const providers = docs[0]?.info?.providers ?? {}
const p = providers['opencode-go']
const copy = { ...p, models: Object.fromEntries(Object.entries(p.models ?? {}).slice(0, 2)) }
console.log(JSON.stringify(copy, null, 1).slice(0, 2500))
console.log('doc keys:', Object.keys(docs[0] ?? {}))
console.log('info keys:', Object.keys(docs[0]?.info ?? {}))
