// 15-minute Strata browser soak on a real GPU (or FW_GPU=swiftshader).
// Serves the built app from artifacts/web, enters solo, switches styles/detail,
// walks periodically and records memory/stats samples to JSON.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const root = path.resolve('artifacts/web')
const out = process.env.FW_OUT ?? 'verification/evidence/strata-v1/soak-gpu.json'
const minutes = Number(process.env.FW_SOAK_MINUTES ?? 15)
const gpuMode = process.env.FW_GPU ?? 'hardware-vulkan'
const gpuArgs =
  gpuMode === 'hardware-gl'
    ? ['--use-gl=angle', '--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist']
    : gpuMode === 'swiftshader'
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
      : ['--use-gl=angle', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist']

const mime: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
  const full = path.join(root, file)
  if (!full.startsWith(root) || !fs.existsSync(full)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, { 'Content-Type': mime[path.extname(full)] ?? 'application/octet-stream' })
  fs.createReadStream(full).pipe(res)
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const port = (server.address() as { port: number }).port
const browser = await chromium.launch({ channel: 'chromium', args: gpuArgs })
const errors: string[] = []
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    // The tiny static server has no favicon; Chromium reports its 404 as a console error.
    const url = (m.location() as { url?: string }).url ?? ''
    if (url.endsWith('/favicon.ico')) return
    errors.push(m.text())
  })
  await page.goto(`http://127.0.0.1:${port}/?fwtest`)
  await page.locator('[data-testid=hud]').waitFor({ timeout: 60000 })
  await page.locator('[data-testid=profile-button]').click()
  await page.getByText('Strata Surface', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => {
      const s = (globalThis as { __fwScene?: { stats(): { chunks: { chunks: number }; scheduler: { busy: boolean } } } }).__fwScene?.stats()
      return s?.chunks.chunks >= 20 && !s.scheduler.busy
    },
    null,
    { timeout: 120000 },
  )
  const samples: unknown[] = []
  const start = Date.now()
  const end = start + minutes * 60_000
  let tick = 0
  const sample = async () => {
    const value = await page.evaluate(() => {
      const w = globalThis as {
        __fwScene?: {
          stats(): Record<string, unknown>
          info(): { pos: [number, number]; target: [number, number] }
          setStyle?(s: string): void
          setQuality?(q: string): void
        }
        performance?: { memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number } }
      }
      const s = w.__fwScene?.stats()
      return {
        atMs: Date.now(),
        pos: w.__fwScene?.info().pos,
        resources: (s as { resources?: unknown } | undefined)?.resources,
        chunks: (s as { chunks?: unknown } | undefined)?.chunks,
        counters: (s as { counters?: unknown } | undefined)?.counters,
        frame: (s as { frame?: unknown } | undefined)?.frame,
        heap: w.performance?.memory
          ? {
              used: w.performance.memory.usedJSHeapSize,
              total: w.performance.memory.totalJSHeapSize,
            }
          : null,
      }
    })
    samples.push(value)
  }
  await sample()
  while (Date.now() < end) {
    const elapsed = (Date.now() - start) / 1000
    // Stress style/detail transitions and movement without touching durable state.
    if (tick % 6 === 0) {
      await page.evaluate((t) => {
        const w = globalThis as {
          __fwScene?: { setStyle?(s: string): void; setQuality?(q: string): void }
        }
        w.__fwScene?.setStyle?.(t % 12 === 0 ? 'strata' : 'original')
        w.__fwScene?.setQuality?.(t % 18 === 0 ? 'auto' : 'high')
      }, tick)
    }
    if (tick % 2 === 0) {
      await page.keyboard.down('KeyW')
      await page.waitForTimeout(1200)
      await page.keyboard.up('KeyW')
    } else {
      await page.waitForTimeout(1500)
    }
    tick++
    if (tick % 20 === 0) await sample()
    if (tick === 1) await sample()
  }
  await sample()
  const report = {
    date: new Date().toISOString(),
    minutes,
    gpuMode,
    gpu: await page.evaluate(() => {
      const canvas = document.querySelector('canvas')
      const gl = canvas?.getContext('webgl2')
      const ext = gl?.getExtension('WEBGL_debug_renderer_info')
      return ext && gl
        ? { vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL), renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) }
        : null
    }),
    viewport: { width: 960, height: 540 },
    browser: browser.version(),
    errors,
    samples,
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n')
  if (errors.length) throw Error('console/page errors: ' + errors.join(' | '))
  console.log(JSON.stringify({ out, samples: samples.length, minutes, gpu: report.gpu, errors: errors.length }))
} finally {
  await browser.close()
  server.close()
}
