// The model catalog opencode already knows: `/api/config` returns its documents, each
// with providers and their models. DS Bot wants a flat list of `{ ref, provider, ... }`.

const TTL_MS = 60_000

export function createCatalog({ opencode, log }) {
  let cache = { at: 0, models: [] }

  async function list() {
    if (Date.now() - cache.at < TTL_MS) return cache.models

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

  return { list }
}