import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const webDir = path.resolve(repoRoot, process.env.FW_WEB_DIR || 'artifacts/web')
const port = Number(process.env.FW_PORT || process.env.FW_E2E_PORT || process.env.PORT || 8080)
const resources: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'],
  '/world.js': ['world.js', 'text/javascript'],
  '/world.css': ['world.css', 'text/css'],
}
createServer((req, res) => {
  const route = req.url && Object.hasOwn(resources, req.url) ? resources[req.url] : null
  if (!route) {
    res.writeHead(404)
    res.end()
    return
  }
  const [file, mime] = route
  res.writeHead(200, {
    'Content-Type': mime + '; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(readFileSync(path.join(webDir, file)))
}).listen(port, '127.0.0.1', () =>
  console.log(`Solo mode  http://127.0.0.1:${port}/  (${webDir})`),
)
