import { defineConfig } from 'tsup'

// react, @tanstack/* and @ssojet/server-js stay external: the first are peer
// dependencies, server-js is a regular dependency. ESM only, like TanStack Start.
export default defineConfig({
  entry: { index: 'src/index.tsx', server: 'src/server.ts' },
  format: ['esm'],
  dts: true,
  clean: true,
  target: 'es2022',
  platform: 'neutral',
  external: [
    'react',
    'react/jsx-runtime',
    '@tanstack/react-router',
    '@tanstack/react-start',
    '@tanstack/react-start/server',
    '@ssojet/server-js',
  ],
  splitting: true,
})
