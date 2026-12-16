# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

### Added

- `createSSOJet()` (`@ssojet/tanstack-start/server`): `handlers` for a `/auth/$` server
  route serving `GET /auth/login`, `GET /auth/callback`, `GET /auth/session` and
  `POST /auth/logout`; `getUser()`, `requireUser()`, `getAuthState()`, `getSession()` and
  `getAccessToken()` for server functions, server routes and SSR.
- `requireUser()` throws a TanStack Router redirect to `/auth/login` that reloads the
  document and returns the user to a same-origin `returnTo`.
- `<SSOJetProvider>`, `useUser()`, `useSSOJet()`, `<SignInButton>`, `<SignOutButton>` and
  `redirectToLogin()` (`@ssojet/tanstack-start`), with no server code in the client entry.
- Encrypted session cookie, PKCE, state, nonce and ID token checks from `@ssojet/server-js`;
  CSRF-protected logout and open-redirect-safe `returnTo`.
- Tested with TanStack Start 1.170.1 and TanStack Router 1.171.0.
