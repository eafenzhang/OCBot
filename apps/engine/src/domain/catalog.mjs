// The model catalog opencode already knows: `/api/config` returns its documents, each
// with providers and their models. DS Bot wants a flat list of `{ ref, provider, ... }`.
//
// A freshly started `opencode serve` answers `/api/config` before it has loaded provider
// auth: the first answer is just the config folder, with no providers. So an empty read
// is not cached as "no models"; it waits and asks again for a few seconds.

const TTL_MS = 60_000
const EMPTY_RETRY_MS = 500
const EMPTY_WAIT_MS = 8_000

export function createCatalog({ opencode, log }) {
  let cache = { at: 0, models: [] }
  let reading = null

  async function read() {
    let documents = []
    try {
      const raw = await opencode.request('/config')
      documents = Array.isArray(raw) ? raw : (raw?.data ?? [])
    } catch (error) {
      log('warn', 'model catalog read failed', { message: error?.message })
      return cache.models
    }

    const models = []
    for (const document of documents) {
      const providers = document?.info?.providers
      if (providers === null || typeof providers !== 'object') continue
      for (const [providerId, provider] of Object.entries(providers)) {
        const entries = provider?.models
        if (entries === null || typeof entries !== 'object') continue
        for (const [modelId, model] of Object.entries(entries)) {
          if (model?.disabled === true) continue
          // Decisions and embeddings are not chat models; DS Bot's picker would offer
          // them and then fail on the first prompt.
          if (typeof model?.type === 'string' && model.type !== 'text' && model.type !== 'chat') continue
          models.push({
            ref: `${providerId}/${modelId}`,
            provider: providerId,
            providerName: provider?.name ?? providerId,
            name: model?.name ?? modelId,
            model: modelId,
            needsKey: false,
            ...(Array.isArray(model?.capabilities?.reasoning?.effort)
              ? { efforts: model.capabilities.reasoning.effort }
              : {}),
          })
        }
      }
    }

    cache = { at: Date.now(), models }
    return models
  }

  async function list() {
    if (cache.models.length > 0 && Date.now() - cache.at < TTL_MS) return cache.models
    if (reading !== null) return reading

    reading = (async () => {
      const deadline = Date.now() + EMPTY_WAIT_MS
      let previous = -1
      let stable = 0
      for (;;) {
        const models = await read()
        // A server still loading provider auth answers with a partial provider list, so
        // one non-empty answer is not enough: take the first count that holds still.
        stable = models.length > 0 && models.length === previous ? stable + 1 : 0
        previous = models.length
        if (stable >= 1 || Date.now() >= deadline) return models
        await new Promise((resolve) => setTimeout(resolve, EMPTY_RETRY_MS))
      }
    })().finally(() => { reading = null })

    return reading
  }

  function invalidate() {
    cache = { at: 0, models: [] }
  }

  // State answers from the cache immediately; a cold opencode server warms it in the
  // background so the window is not held up for several seconds on boot.
  function peek() {
    if (cache.models.length > 0 && Date.now() - cache.at < TTL_MS) return cache.models
    if (reading === null) void list().catch(() => {})
    return cache.models
  }

  return { list, peek, invalidate }
}