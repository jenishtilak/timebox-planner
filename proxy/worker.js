const NVIDIA_ORIGIN = 'https://integrate.api.nvidia.com'

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
  }
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '*'
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) })
    }
    if (request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers: corsHeaders(origin) })
    }

    const url = new URL(request.url)
    if (url.pathname !== '/v1/chat/completions') {
      return new Response('Not found', { status: 404, headers: corsHeaders(origin) })
    }

    const headers = new Headers()
    const authorization = request.headers.get('Authorization')
    if (authorization) headers.set('Authorization', authorization)
    headers.set('Content-Type', 'application/json')

    const upstream = await fetch(`${NVIDIA_ORIGIN}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: request.body,
    })

    const responseHeaders = new Headers(upstream.headers)
    for (const [key, value] of Object.entries(corsHeaders(origin))) {
      responseHeaders.set(key, value)
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  },
}
