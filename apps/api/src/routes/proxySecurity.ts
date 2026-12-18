const PRIVATE_IPV4_RANGES = [
  /^0\./,
  /^10\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^192\.168\./,
  /^198\.(1[89])\./,
  /^22[4-9]\./,
  /^23\d\./,
  /^24\d\./,
  /^25[0-5]\./,
]

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
])

export function isBlockedHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (!clean) return true
  if (BLOCKED_HOSTNAMES.has(clean)) return true
  if (clean.endsWith('.localhost') || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return true
  }
  if (clean === '::1' || clean === '::' || clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true
  }
  if (clean.startsWith('::ffff:')) {
    const mapped = clean.slice(7)
    if (PRIVATE_IPV4_RANGES.some(rx => rx.test(mapped))) return true
  }
  return PRIVATE_IPV4_RANGES.some(rx => rx.test(clean))
}

export function validateExternalImageUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('URL de imagem inválida.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas URLs http/https são permitidas.')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenciais em URL não são permitidas.')
  }
  if (isBlockedHost(parsed.hostname)) {
    throw new Error('Host bloqueado por política anti-SSRF.')
  }
  return parsed
}

export function normalizeShareCode(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '')
  if (cleaned.length < 4 || cleaned.length > 64) {
    throw new Error('ShareCode inválido.')
  }
  return cleaned
}
