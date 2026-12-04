
const base = 'http://127.0.0.1:64348'
const auth = 'Basic ' + Buffer.from('opencode:VjVPW5h3ubKfQLeTnP5YQFwq1NXQvpKaPmdsSFoxHoA').toString('base64')
const headers = { authorization: auth, accept: 'application/json' }
const r = await fetch(base + '/api/integration', { headers })
const body = await r.json()
const list = body.data ?? body
console.log('count:', Array.isArray(list) ? list.length : typeof list)
const sample = (Array.isArray(list) ? list : []).slice(0, 6)
console.log(JSON.stringify(sample, null, 1).slice(0, 2500))
