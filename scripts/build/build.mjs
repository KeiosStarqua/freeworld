import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..') + '/'
const root = process.env.FW_RELEASE ? process.env.FW_RELEASE + '/' : repoRoot
const read = (p) => fs.readFileSync(p, 'utf8')
const key = read(root + 'artifacts/keys/key').trim()
if (!/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(key))
  throw Error('Invalid Freenet key')
// Optional: world-chat contract id (scripts/build/compile-chat.sh). Empty = no World channel.
const chatKeyPath = root + 'artifacts/keys/worldchat.id'
const chatKey = fs.existsSync(chatKeyPath) ? read(chatKeyPath).trim() : ''
if (chatKey && !/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(chatKey))
  throw Error('Invalid world-chat key')
const { outputFiles } = await build({
  entryPoints: [repoRoot + 'apps/web/src/main.js'],
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  target: 'es2022',
  external: ['ws'],
  define: {
    FW_DOMAIN: JSON.stringify(read(root + 'artifacts/genesis/atlas')),
    FW_KEY: JSON.stringify(key),
    FW_CHAT_KEY: JSON.stringify(chatKey),
    FW_WASM: JSON.stringify(
      fs.readFileSync(root + 'artifacts/wasm/engine.wasm').toString('base64'),
    ),
  },
})
fs.mkdirSync(root + 'artifacts/web', { recursive: true })
const html = read(repoRoot + 'apps/web/index.html'),
  css = read(repoRoot + 'apps/web/src/styles/world.css'),
  js =
    outputFiles[0].text +
    '\n/*! ' +
    (read(repoRoot + 'LICENSE') + '\n' + read(repoRoot + 'third_party/NOTICES.txt')).replaceAll(
      '*/',
      '* /',
    ) +
    ' */\n'
fs.writeFileSync(root + 'artifacts/web/index.html', html)
fs.writeFileSync(root + 'artifacts/web/world.js', js)
fs.writeFileSync(root + 'artifacts/web/world.css', css)
fs.writeFileSync(
  root + 'artifacts/web/FreeWorld.html',
  html
    .replace(
      '<link rel="stylesheet" href="./world.css">',
      () => '<style>' + css + '</style>',
    )
    .replace(
      '<script defer src="./world.js"></script>',
      () =>
        '<script>' + js.replaceAll(/<\/script/gi, '<\\/script') + '</script>',
    ),
)
console.log('Built artifacts/web and standalone artifacts/web/FreeWorld.html for ' + key)
