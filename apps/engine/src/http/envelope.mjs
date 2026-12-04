// DS Bot's client expects HTTP 200 with { ok: true, value } or
// { ok: false, error: { code, message } }. Anything else surfaces as NETWORK.
// Keeping the envelope here means routes never hand-roll status codes.

export const ok = (value) => ({ ok: true, value })

export const fail = (message, code = 'bot/error', details) => ({
  ok: false,
  error: { code, message, ...(details === undefined ? {} : { details }) },
})

export const NOT_IMPLEMENTED = (endpoint) =>
  fail(`OC Bot does not implement "${endpoint}" yet`, 'bot/not-implemented')

// A feature OC Bot will never offer (DS Bot's own services). Kept apart from
// NOT_IMPLEMENTED so logs say "never" instead of "not yet".
export const UNSUPPORTED = (endpoint) =>
  fail(`"${endpoint}" is not part of OC Bot`, 'bot/unsupported')

export function sendJson(res, body, status = 200) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

export function sendText(res, text, status = 200, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}