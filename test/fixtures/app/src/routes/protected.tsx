import { redirectToLogin } from '@ssojet/tanstack-start'
import { createFileRoute } from '@tanstack/react-router'
import { fetchSecret } from '../lib/auth.functions'

// Guard in beforeLoad from the root context (no extra request), and guard the
// data on the server in fetchSecret.
export const Route = createFileRoute('/protected')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) throw redirectToLogin(location.href)
  },
  loader: () => fetchSecret(),
  component: Protected,
})

function Protected() {
  const data = Route.useLoaderData()
  return <p id="email">{data.email}</p>
}
