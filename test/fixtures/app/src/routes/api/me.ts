import { createFileRoute } from '@tanstack/react-router'
import { ssojet } from '../../lib/ssojet.server'

export const Route = createFileRoute('/api/me')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const user = await ssojet.getUser(request)
        if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 })
        return Response.json({ sub: user.sub, email: user.email })
      },
    },
  },
})
