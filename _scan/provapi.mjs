
const base = 'http://127.0.0.1:64348'
const auth = 'Basic ' + Buffer.from('opencode:VjVPW5h3ubKfQLeTnP5YQFwq1NXQvpKaPmdsSFoxHoA').toString('base64')
const headers = { authorization: auth, accept: 'application/json' }
for (const path of ['/api/provider', '/api/credential', '/api/model']) {
  const r = await fetch(base + path, { headers })
  const text = await r.text()
  console.log('##', path, r.status, text.slice(0, 1200))
}
