
const base = 'http://127.0.0.1:47899'
const headers = { 'content-type': 'application/json', cookie: 'ocbot=verify' }
const post = async (endpoint, payload = {}) => (await (await fetch(base + '/api/bot', { method: 'POST', headers, body: JSON.stringify({ endpoint, payload }) })).json())

const state = await post('state')
const ids = state.value?.models?.map(m => m.ref).slice(0, 3)
console.log('models:', ids)
console.log('bot efforts:', JSON.stringify(state.value?.bots?.[0]?.efforts))

const prov = await post('providers')
console.log('providers available:', prov.value?.available, 'count:', prov.value?.providers?.length)
for (const p of (prov.value?.providers ?? []).slice(0, 6)) {
  console.log(' -', p.id, p.name, 'models:', p.models.length, 'key:', JSON.stringify(p.key))
}

const first = prov.value?.providers?.[0]
if (first) {
  const detail = await post('provider-detail', { provider: first.id })
  console.log('detail:', JSON.stringify(detail.value).slice(0, 300))
}

const ref = state.value?.models?.[0]?.ref
const eff = await post('efforts', { ref })
console.log('efforts for', ref, ':', JSON.stringify(eff.value))
