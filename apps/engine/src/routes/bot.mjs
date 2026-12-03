// The dispatcher mirrors DS Bot's channel.js switch, but only for endpoints Open Bot
// actually serves. Unknown endpoints are refused instead of failing the request, so a
// newer UI can still boot against an older engine.

import { NOT_IMPLEMENTED, fail, ok } from '../http/envelope.mjs'

export const MVP_ENDPOINTS = new Set([
  'state', 'chat', 'earlier', 'send', 'stop-chat', 'models', 'efforts',
  'approval-answer', 'answer-question', 'dismiss-question', 'new-part',
  'create-bot', 'update-bot', 'delete-bot', 'create-room', 'room-chat',
  'stage-image', 'folder-list', 'notices',
])

// TODO(P1): replace each entry with the real handler as the vertical slice lands.
const handlers = new Map()

export async function handleBot({ endpoint, payload }, ctx) {
  if (typeof endpoint !== 'string' || endpoint === '') {
    return fail('Missing endpoint', 'bot/invalid')
  }
  if (payload !== null && typeof payload !== 'object') {
    return fail('Payload must be an object or null', 'bot/invalid')
  }

  const handler = handlers.get(endpoint)
  if (handler !== undefined) {
    try {
      return ok(await handler(payload ?? {}, ctx))
    } catch (error) {
      ctx.log('error', 'endpoint failed', { endpoint, message: error?.message, code: error?.code })
      if (error?.code === 'opencode/http') return fail('opencode is unavailable', 'bot/unavailable')
      return fail(error?.message ?? 'Request failed', 'bot/internal')
    }
  }

  // Unknown and known-but-unbuilt both land here: the UI must still boot and tell
  // the user which screen is not ready instead of showing a transport error.
  ctx.log('warn', 'unimplemented endpoint', { endpoint, mvp: MVP_ENDPOINTS.has(endpoint) })
  return NOT_IMPLEMENTED(endpoint)
}