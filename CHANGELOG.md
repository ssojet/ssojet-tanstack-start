# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
project uses [Semantic Versioning](https://semver.org/).

## 0.1.0 (2026-12-17)


### Features

* auth route handler, session cookies, logout CSRF and safe returnTo ([fa57526](https://github.com/ssojet/ssojet-tanstack-start/commit/fa57526beda6a81a2f1cbe605341c1d729bfd244))
* createSSOJet server entry for TanStack Start ([7c54609](https://github.com/ssojet/ssojet-tanstack-start/commit/7c54609896f6eeafbf6e06895fb979448dbf0b18))
* SSOJetProvider, useUser, SignInButton, SignOutButton and redirectToLogin ([53e3c89](https://github.com/ssojet/ssojet-tanstack-start/commit/53e3c892c4cefea94dd1f2582ab56695bf840741))


### Bug Fixes

* align env var names, routes and login params with other SSOJet SDKs ([6bc790e](https://github.com/ssojet/ssojet-tanstack-start/commit/6bc790e5a59987d14f113eb311597db78c4b5d6b))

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
