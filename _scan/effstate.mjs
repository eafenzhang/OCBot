
const base = 'http://127.0.0.1:47832'
const headers = { 'content-type': 'application/json' }
const post = async (endpoint, payload = {}) => (await (await fetch(base + '/api/bot', { method: 'POST', headers, body: JSON.stringify({ endpoint, payload }) })).json())
for (let i = 0; i < 3; i++) {
  const s = await post('state')
  console.log(i, 'models:', s.value?.models?.length, 'efforts:', JSON.stringify(s.value?.bots?.[0]?.efforts), 'reasoning:', JSON.stringify(s.value?.models?.[0]?.reasoning))
  await new Promise(r => setTimeout(r, 1500))
}
