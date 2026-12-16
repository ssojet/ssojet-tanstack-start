import { createFileRoute } from '@tanstack/react-router'
import { ssojet } from '../../lib/ssojet.server'

export const Route = createFileRoute('/api/token')({
  server: {
    handlers: {
      // getAccessToken() adds the refreshed session cookie to this response.
      GET: async () => Response.json({ accessToken: await ssojet.getAccessToken() }),
    },
  },
})
