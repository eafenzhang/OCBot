
const base = 'http://127.0.0.1:47832'
const headers = { 'content-type': 'application/json' }
const post = async (endpoint, payload = {}) => (await (await fetch(base + '/api/bot', { method: 'POST', headers, body: JSON.stringify({ endpoint, payload }) })).json())
const state = await post('state')
const bot = state.value.bots[0]
console.log('efforts:', JSON.stringify(bot.efforts), 'effort:', bot.effort)
console.log('models reasoning:', JSON.stringify(state.value.models?.[0]?.reasoning))
const eff = await post('efforts', { ref: bot.model })
console.log('efforts endpoint:', JSON.stringify(eff.value))
const upd = await post('update-bot', { botId: bot.id, patch: { effort: 'high' } })
console.log('update-bot ok:', upd.ok, 'bot effort:', upd.value?.effort)
const after = await post('state')
console.log('state effort:', after.value.bots[0].effort)
