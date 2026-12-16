import { fileURLToPath } from 'node:url'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The package under test is resolved from source, under its published names,
// so the app's imports read exactly as a user's would.
const src = (file: string) => fileURLToPath(new URL(`../../../src/${file}`, import.meta.url))

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: {
    alias: [
      { find: /^@ssojet\/tanstack-start\/server$/, replacement: src('server.ts') },
      { find: /^@ssojet\/tanstack-start$/, replacement: src('index.tsx') },
    ],
  },
  plugins: [
    // Readable server function ids, so the flow tests can call them as the browser does.
    tanstackStart({ serverFns: { generateFunctionId: ({ functionName }) => functionName } }),
    viteReact(),
  ],
  logLevel: 'warn',
})
