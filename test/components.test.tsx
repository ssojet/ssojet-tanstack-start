import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  isRedirect,
  RouterProvider,
} from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  type AuthState,
  loginUrl,
  redirectToLogin,
  SignInButton,
  SignOutButton,
  SSOJetProvider,
  useSSOJet,
  useUser,
} from '../src/index'

const SIGNED_IN: AuthState = {
  user: { sub: 'u1', email: 'ada@example.com', name: 'Ada', claims: {} },
  csrfToken: 'tok-123',
}

/** Renders `ui` inside a TanStack Router at `at`, with or without a provider. */
async function render(
  ui: React.ReactNode,
  auth: AuthState | null | 'no-provider' = SIGNED_IN,
  at = '/',
) {
  const rootRoute = createRootRoute({
    component: () =>
      auth === 'no-provider' ? ui : <SSOJetProvider auth={auth}>{ui}</SSOJetProvider>,
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: [at] }),
  })
  await router.load()
  return renderToStaticMarkup(<RouterProvider router={router} />)
}

describe('<SignInButton>', () => {
  it('links to /auth/login, returning to the current page by default', async () => {
    expect(await render(<SignInButton />, null, '/reports?y=1')).toBe(
      '<a href="/auth/login?returnTo=%2Freports%3Fy%3D1" data-ssojet="sign-in">Sign in</a>',
    )
  })

  it('passes returnTo, connection, login hint, params and link attributes', async () => {
    const html = await render(
      <SignInButton
        returnTo="/dash"
        connectionId="c1"
        loginHint="a@b.co"
        params={{ prompt: 'login' }}
        className="btn"
      >
        Go
      </SignInButton>,
    )
    expect(html).toBe(
      '<a class="btn" href="/auth/login?prompt=login&amp;connection_id=c1&amp;login_hint=a%40b.co&amp;returnTo=%2Fdash" data-ssojet="sign-in">Go</a>',
    )
  })

  it.each(['https://evil.com', '//evil.com', '/\\evil.com', '/a\nb', 'rel'])(
    'replaces the unsafe returnTo %j with the current page',
    async (returnTo) => {
      expect(await render(<SignInButton returnTo={returnTo} />, null, '/here')).toContain(
        'returnTo=%2Fhere',
      )
    },
  )

  it('falls back to / when the current page cannot be used', () => {
    expect(loginUrl({}, '//evil.com')).toBe('/auth/login?returnTo=%2F')
    expect(loginUrl({ returnTo: '/' })).toBe('/auth/login?returnTo=%2F')
    expect(loginUrl()).toBe('/auth/login?returnTo=%2F')
  })
})

describe('<SignOutButton>', () => {
  it('is a native POST form with the CSRF token from the provider', async () => {
    expect(await render(<SignOutButton className="x" />)).toBe(
      '<form data-ssojet="sign-out" action="/auth/logout" method="post"><input type="hidden" name="csrf_token" value="tok-123"/><input type="hidden" name="returnTo" value="/"/><button class="x" type="submit">Sign out</button></form>',
    )
  })

  it('takes an explicit token and returnTo, and sanitizes returnTo', async () => {
    expect(await render(<SignOutButton csrfToken="other" returnTo="/bye" />)).toContain(
      'name="csrf_token" value="other"/><input type="hidden" name="returnTo" value="/bye"/>',
    )
    expect(await render(<SignOutButton returnTo="https://evil.com" />)).toContain(
      'name="returnTo" value="/"',
    )
  })

  it('renders an empty token without a provider', async () => {
    expect(await render(<SignOutButton>Bye</SignOutButton>, 'no-provider')).toContain(
      'name="csrf_token" value=""',
    )
  })
})

function Probe() {
  const auth = useSSOJet()
  const user = useUser()
  return <span>{`${auth.isAuthenticated}|${user?.email ?? 'none'}|${auth.csrfToken}`}</span>
}

describe('hooks', () => {
  it('read the provider', async () => {
    expect(await render(<Probe />)).toBe('<span>true|ada@example.com|tok-123</span>')
  })

  it('are signed out without a provider or with a null state', async () => {
    expect(await render(<Probe />, 'no-provider')).toBe('<span>false|none|null</span>')
    expect(await render(<Probe />, null)).toBe('<span>false|none|null</span>')
  })
})

describe('redirectToLogin', () => {
  it('is a document-reloading redirect to /auth/login with a safe returnTo', () => {
    const r = redirectToLogin('/reports?y=1')
    expect(isRedirect(r)).toBe(true)
    expect(r.options.href).toBe('/auth/login?returnTo=%2Freports%3Fy%3D1')
    expect(r.options.reloadDocument).toBe(true)
    expect(redirectToLogin('//evil.com').options.href).toBe('/auth/login?returnTo=%2F')
    expect(redirectToLogin().options.href).toBe('/auth/login?returnTo=%2F')
  })

  it('carries the login options', () => {
    expect(redirectToLogin('/a', { connectionId: 'c1', loginHint: 'a@b.co' }).options.href).toBe(
      '/auth/login?connection_id=c1&login_hint=a%40b.co&returnTo=%2Fa',
    )
  })
})
