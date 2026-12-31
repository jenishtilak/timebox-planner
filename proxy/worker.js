const NVIDIA_ORIGIN = 'https://integrate.api.nvidia.com'
const CHAT_PATH = '/v1/chat/completions'
const ALLOWED_ORIGINS = new Set(['https://jenishtilak.github.io'])
const MAX_TOKENS_CAP = 2048
const DEFAULT_MAX_TOKENS = 900
const MAX_BODY_BYTES = 64 * 1024

function isAllowedOrigin(origin) {
  if (!origin) return false
  if (ALLOWED_ORIGINS.has(origin)) return true
  try {
    const url = new URL(origin)
    return (url.protocol === 'http:' || url.protocol === 'https:') && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function reply(status, message, origin) {
  const headers = { 'Content-Type': 'application/json', ...(origin && isAllowedOrigin(origin) ? corsHeaders(origin) : {}) }
  return new Response(JSON.stringify({ error: { message } }), { status, headers })
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || ''
    const allowed = isAllowedOrigin(origin)
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, configured: Boolean(env.NVIDIA_API_KEY) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (request.method === 'OPTIONS') {
      if (!allowed) return new Response('Forbidden', { status: 403, headers: { Vary: 'Origin' } })
      return new Response(null, { status: 204, headers: corsHeaders(origin) })
    }

    // Browser calls always carry an Origin. Requests without one (curl, scripts) are refused too.
    if (!allowed) return reply(403, 'Origin not allowed', origin)

    if (url.pathname !== CHAT_PATH) return reply(404, 'Not found', origin)
    if (request.method !== 'POST') {
      const res = reply(405, 'Method not allowed', origin)
      res.headers.set('Allow', 'POST, OPTIONS')
      return res
    }

    const serverKey = typeof env.NVIDIA_API_KEY === 'string' ? env.NVIDIA_API_KEY.trim() : ''
    const clientAuth = (request.headers.get('Authorization') || '').trim()
    const authorization = serverKey ? 'Bearer ' + serverKey : clientAuth
    if (!authorization) return reply(503, 'AI relay is not configured', origin)

    const text = await request.text()
    if (text.length > MAX_BODY_BYTES) return reply(413, 'Request too large', origin)
    let payload
    try {
      payload = JSON.parse(text)
    } catch {
      return reply(400, 'Invalid JSON', origin)
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return reply(400, 'Invalid JSON', origin)
    if (typeof payload.model !== 'string' || !payload.model.trim()) return reply(400, 'Missing model', origin)
    if (!Array.isArray(payload.messages) || payload.messages.length === 0 || payload.messages.length > 20) {
      return reply(400, 'Invalid messages', origin)
    }

    const requested = Number(payload.max_tokens)
    payload.max_tokens = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), MAX_TOKENS_CAP) : DEFAULT_MAX_TOKENS
    if (payload.max_completion_tokens != null) {
      const n = Number(payload.max_completion_tokens)
      payload.max_completion_tokens = Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), MAX_TOKENS_CAP) : MAX_TOKENS_CAP
    }
    payload.stream = false
    // Nemotron 3.x reasons by default and can spend the whole token budget thinking,
    // returning empty content. Turn thinking off unless the caller set it explicitly.
    if (/nemotron-3/i.test(payload.model) && payload.chat_template_kwargs == null) {
      payload.chat_template_kwargs = { enable_thinking: false }
    }

    let upstream
    try {
      upstream = await fetch(NVIDIA_ORIGIN + CHAT_PATH, {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      })
    } catch {
      return reply(502, 'Could not reach NVIDIA', origin)
    }

    const headers = new Headers(corsHeaders(origin))
    headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/json')
    headers.set('Cache-Control', 'no-store')
    return new Response(upstream.body, { status: upstream.status, headers })
  },
}
