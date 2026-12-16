/// <reference types="vite/client" />
import { SSOJetProvider } from '@ssojet/tanstack-start'
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { fetchAuthState } from '../lib/auth.functions'

export const Route = createRootRoute({
  beforeLoad: async () => ({ auth: await fetchAuthState() }),
  head: () => ({ meta: [{ charSet: 'utf-8' }, { title: 'SSOJet test app' }] }),
  shellComponent: RootDocument,
  component: RootComponent,
})

function RootComponent() {
  const { auth } = Route.useRouteContext()
  return (
    <SSOJetProvider auth={auth}>
      <Outlet />
    </SSOJetProvider>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
