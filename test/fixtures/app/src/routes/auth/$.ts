// The four SSOJet routes: GET /auth/login, /auth/callback, /auth/session and
// POST /auth/logout.
import { createFileRoute } from '@tanstack/react-router'
import { ssojet } from '../../lib/ssojet.server'

export const Route = createFileRoute('/auth/$')({
  server: { handlers: ssojet.handlers },
})
