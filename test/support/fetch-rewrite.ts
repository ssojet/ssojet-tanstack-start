/**
 * Sends requests for the fake SSOJet tenant (`https://test-tenant.auth.ssojet.com/`)
 * to the local mock OIDC provider. Nothing ever reaches the network: any other
 * https URL is refused, so a test cannot silently call a real service.
 */
export const MOCK_DOMAIN = 'test-tenant.auth.ssojet.com'
export const MOCK_ISSUER = `https://${MOCK_DOMAIN}/`

export function rewriteUrl(url: string, target: string): string {
  return url.startsWith(MOCK_ISSUER)
    ? `${target.replace(/\/$/, '')}/${url.slice(MOCK_ISSUER.length)}`
    : url
}

/** Patches globalThis.fetch. Returns a function that restores the original. */
export function installFetchRewrite(
  target: string,
  passThrough: (url: string) => boolean = (url) => url.startsWith('http://127.0.0.1'),
): () => void {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const rewritten = rewriteUrl(url, target)
    if (rewritten === url && !passThrough(url)) {
      throw new TypeError(`Test fetch refused a non-local URL: ${url}`)
    }
    if (input instanceof Request) return original(new Request(rewritten, input), init)
    return original(rewritten, init)
  }) as typeof fetch
  return () => {
    globalThis.fetch = original
  }
}
