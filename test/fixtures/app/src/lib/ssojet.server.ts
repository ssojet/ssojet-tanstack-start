// In an app: `import { createSSOJet } from '@ssojet/tanstack-start/server'`.
// The `.server.ts` name keeps this module out of the client bundle.
import { createSSOJet } from '@ssojet/tanstack-start/server'

// Reads SSOJET_* and APP_BASE_URL from process.env, and throws at startup when
// they are missing.
export const ssojet = createSSOJet({ forwardLoginParams: ['login_hint'] })
