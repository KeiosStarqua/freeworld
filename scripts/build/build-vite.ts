// Vite build of the React/TS shell. Emits the same artifact set as build.mjs, into
// artifacts/web-vite/ (never artifacts/web/ until the migration cuts over):
//   index.html + world.js + world.css (split) and FreeWorld.html (single standalone file).
// Two passes share apps/web/vite.config.ts: a split pass, and a vite-plugin-singlefile pass.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..') + '/'
const root = process.env.FW_RELEASE ? process.env.FW_RELEASE + '/' : repoRoot
const configFile = repoRoot + 'apps/web/vite.config.ts'
const outDir = root + 'artifacts/web-vite'
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fw-vite-'))

// Same `</script` escaping the esbuild build applies before inlining JS into HTML.
const escapeScriptClose = {
  name: 'fw-escape-script-close',
  enforce: 'post',
  generateBundle(_o, bundle) {
    for (const f of Object.values(bundle))
      if (f.type === 'chunk') f.code = f.code.replaceAll(/<\/script/gi, '<\\/script')
  },
}

const run = (dir, plugins) =>
  build({
    configFile,
    logLevel: 'warn',
    plugins,
    build: { outDir: dir, emptyOutDir: true },
  })

try {
  const split = path.join(tmp, 'split')
  const single = path.join(tmp, 'single')
  await run(split, [])
  await run(single, [escapeScriptClose, viteSingleFile()])

  // Classic deferred script + plain stylesheet: works from file:// (module scripts with a
  // src are blocked cross-origin there) and matches the legacy index.html shape.
  const html = fs
    .readFileSync(path.join(split, 'app.html'), 'utf8')
    .replace(/<script type="module" crossorigin src="\.\/world\.js"><\/script>/, '')
    .replace(/<link rel="stylesheet" crossorigin href="\.\/world\.css">/, '<link rel="stylesheet" href="./world.css">')
    .replace('</body>', '<script defer src="./world.js"></script></body>')
  if (!html.includes('<script defer src="./world.js">') || !html.includes('href="./world.css"'))
    throw Error('Unexpected split HTML shape')

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'index.html'), html)
  fs.copyFileSync(path.join(split, 'world.js'), path.join(outDir, 'world.js'))
  fs.copyFileSync(path.join(split, 'world.css'), path.join(outDir, 'world.css'))
  fs.copyFileSync(path.join(single, 'app.html'), path.join(outDir, 'FreeWorld.html'))
  for (const d of fs.readdirSync(split)) {
    // Non-inlined assets (none expected: assetsInlineLimit is unbounded) would land here.
    if (!['app.html', 'world.js', 'world.css'].includes(d))
      fs.cpSync(path.join(split, d), path.join(outDir, d), { recursive: true })
  }
  console.log('Built artifacts/web-vite and standalone artifacts/web-vite/FreeWorld.html')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
