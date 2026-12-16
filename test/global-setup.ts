import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Builds the TanStack Start test app once, with the real `vite build`. */
export default function setup(): void {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
  try {
    execFileSync(process.execPath, [vite, 'build', 'test/fixtures/app'], {
      cwd: root,
      stdio: 'pipe',
      encoding: 'utf8',
    })
  } catch (err) {
    const { stderr, stdout } = err as { stderr?: string; stdout?: string }
    throw new Error(`vite build of the test app failed:\n${stderr ?? ''}${stdout ?? ''}`)
  }
}
