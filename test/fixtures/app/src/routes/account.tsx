import { createFileRoute } from '@tanstack/react-router'
import { requireUserFn } from '../lib/auth.functions'

// Guard with a server function: requireUser() runs on the server and throws
// the login redirect itself.
export const Route = createFileRoute('/account')({
  beforeLoad: async ({ location }) => ({ user: await requireUserFn({ data: location.href }) }),
  component: Account,
})

function Account() {
  const { user } = Route.useRouteContext()
  return <p id="account">{user.sub}</p>
}
