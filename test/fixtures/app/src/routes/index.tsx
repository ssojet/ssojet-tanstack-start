import { SignInButton, SignOutButton, useUser } from '@ssojet/tanstack-start'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  const user = useUser()
  return (
    <main>
      <p id="status">{user ? `in:${user.email}` : 'out'}</p>
      {user ? (
        <SignOutButton returnTo="/bye" className="sign-out">
          Leave
        </SignOutButton>
      ) : (
        <SignInButton returnTo="/protected" loginHint="ada@example.com" className="sign-in" />
      )}
    </main>
  )
}
