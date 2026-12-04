
const base = 'http://127.0.0.1:47899'
const headers = { 'content-type': 'application/json', cookie: 'ocbot=verify' }
const post = async (endpoint, payload = {}) => (await (await fetch(base + '/api/bot', { method: 'POST', headers, body: JSON.stringify({ endpoint, payload }) })).json())
const prov = await post('providers')
console.log('providers:', JSON.stringify(prov.value).slice(0, 300))
const state = await post('state')
console.log('efforts:', JSON.stringify(state.value?.bots?.[0]?.efforts))
