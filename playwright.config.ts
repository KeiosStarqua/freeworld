import net from 'node:net'
import { defineConfig, devices } from '@playwright/test'

// Never collide with the local Freenet node ports (7509/7510).
const RESERVED_PORTS = new Set([7509, 7510])

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer()
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address()
        const value = typeof address === 'object' && address ? address.port : 0
        probe.close(() => resolve(value))
      })
    })
    if (port && !RESERVED_PORTS.has(port)) return port
  }
}

// Config is re-evaluated in worker processes; reuse the parent's chosen port via env.
// biome-ignore lint/suspicious/noUndeclaredEnvVars: passed by the parent Playwright process and webServer env
let port = Number(process.env.FW_E2E_PORT)
if (!(port > 0) || RESERVED_PORTS.has(port)) {
  port = await freePort()
  process.env.FW_E2E_PORT = String(port)
}
const baseURL = `http://127.0.0.1:${port}/`

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './tests/e2e/.output',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'en-US',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // This machine has full Chromium cached (not chrome-headless-shell); the new
        // headless mode works with SwiftShader for WebGL.
        channel: 'chromium',
        launchOptions: {
          args: [
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
          ],
        },
      },
    },
  ],
  webServer: {
    // Static server reads FW_PORT and FW_WEB_DIR; set FW_WEB_DIR=artifacts/web-vite to
    // run the same baseline specs against the React build (default: artifacts/web).
    command: 'node scripts/dev/serve.ts',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ...(Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ) as Record<string, string>),
      FW_E2E_PORT: String(port),
      FW_PORT: String(port),
    },
  },
})
