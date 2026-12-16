import { createCsrfMiddleware, createStart } from '@tanstack/react-start'

// TanStack Start's own protection for server functions. The SSOJet routes
// (/auth/*) are server routes and carry their own logout CSRF check.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
}))
