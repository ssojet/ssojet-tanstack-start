import { toSessionUser } from '@ssojet/tanstack-start/server'
import { createServerFn } from '@tanstack/react-start'
import { ssojet } from './ssojet.server'

/** The browser-safe session (user + logout CSRF token) for the root route. */
export const fetchAuthState = createServerFn({ method: 'GET' }).handler(() => ssojet.getAuthState())

/** Signed-in user for a route's beforeLoad, or a redirect to login back to `returnTo`. */
export const requireUserFn = createServerFn({ method: 'GET' })
  .validator((returnTo: string) => returnTo)
  .handler(async ({ data }) => toSessionUser(await ssojet.requireUser({ returnTo: data })))

/** Private data. Guarded on the server, whatever the route did. */
export const fetchSecret = createServerFn({ method: 'GET' }).handler(async () => {
  const user = await ssojet.requireUser()
  return { email: String(user.email), secret: `secret-for-${user.sub}` }
})

/** Calls an API with the access token. A refreshed session cookie rides on this response. */
export const fetchToken = createServerFn({ method: 'GET' }).handler(async () => ({
  accessToken: await ssojet.getAccessToken(),
}))
