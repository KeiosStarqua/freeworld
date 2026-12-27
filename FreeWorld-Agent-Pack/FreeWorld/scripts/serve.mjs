import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
const resources = {
  '/': ['index.html', 'text/html'],
  '/world.js': ['world.js', 'text/javascript'],
  '/world.css': ['world.css', 'text/css'],
}
createServer((req, res) => {
  const route = Object.hasOwn(resources, req.url) && resources[req.url]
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
  res.end(readFileSync('dist/' + file))
}).listen(8080, '127.0.0.1', () =>
  console.log('Solo mode  http://127.0.0.1:8080/'),
)
