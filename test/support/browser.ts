/**
 * A minimal browser for flow tests: a cookie jar for the app, manual
 * redirect following, and the request headers a real browser adds (Origin,
 * Sec-Fetch-Site). The app is addressed by its public origin (APP_ORIGIN) and
 * served in-process by `app`, the built TanStack Start server's fetch. Requests for the
 * identity provider go through fetch (rewritten to the mock provider).
 */
export const APP_ORIGIN = 'https://myapp.test'

export interface StoredCookie {
  value: string
  attributes: string
}

export interface Hop {
  url: string
  status: number
}

export class Browser {
  readonly cookies = new Map<string, StoredCookie>()
  /** Every raw Set-Cookie header the app sent, in order. */
  readonly setCookies: string[] = []

  constructor(private readonly app: (request: Request) => Promise<Response>) {}

  cookieHeader(): string {
    return [...this.cookies].map(([name, c]) => `${name}=${c.value}`).join('; ')
  }

  private store(setCookie: string): void {
    this.setCookies.push(setCookie)
    const [pair = '', ...attrs] = setCookie.split(';')
    const eq = pair.indexOf('=')
    const name = pair.slice(0, eq).trim()
    const value = pair.slice(eq + 1).trim()
    const attributes = attrs.join(';')
    if (/max-age=0(;|$)/i.test(attributes.replace(/\s/g, ''))) this.cookies.delete(name)
    else this.cookies.set(name, { value, attributes })
  }

  /** One request, no redirect following. App cookies are sent and stored. */
  async request(url: string, init: RequestInit = {}): Promise<Response> {
    const isApp = url.startsWith(APP_ORIGIN)
    const headers = new Headers(init.headers)
    if (isApp && this.cookies.size > 0 && !headers.has('cookie')) {
      headers.set('cookie', this.cookieHeader())
    }
    const res = isApp
      ? await this.app(new Request(url, { ...init, headers }))
      : await fetch(url, { ...init, headers, redirect: 'manual' })
    if (isApp) for (const c of res.headers.getSetCookie()) this.store(c)
    return res
  }

  /** GET `url` and follow redirects (app and IdP) until a non-redirect answer. */
  async navigate(
    url: string,
    maxHops = 10,
  ): Promise<{ response: Response; url: string; hops: Hop[] }> {
    let current = url
    const hops: Hop[] = []
    for (let i = 0; i < maxHops; i++) {
      const response = await this.request(current, { headers: { accept: 'text/html' } })
      hops.push({ url: current, status: response.status })
      const location = response.headers.get('location')
      if (response.status < 300 || response.status >= 400 || !location) {
        return { response, url: current, hops }
      }
      await response.body?.cancel()
      current = new URL(location, current).toString()
    }
    throw new Error(`Too many redirects: ${hops.map((h) => h.url).join(' -> ')}`)
  }

  /** Submit a form the way a browser does: same-origin POST, urlencoded body. */
  submitForm(
    path: string,
    fields: Record<string, string>,
    origin: string | null = APP_ORIGIN,
    site: string = origin === APP_ORIGIN ? 'same-origin' : 'cross-site',
  ): Promise<Response> {
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      'sec-fetch-site': site,
    }
    if (origin !== null) headers.origin = origin
    return this.request(`${APP_ORIGIN}${path}`, {
      method: 'POST',
      headers,
      body: new URLSearchParams(fields).toString(),
    })
  }
}
