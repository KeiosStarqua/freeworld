import fs from 'node:fs'
import { build } from 'esbuild'
const read = (p) => fs.readFileSync(p, 'utf8')
const root = (process.env.FW_RELEASE || '.') + '/'
const key = read(root + 'bin/key').trim()
if (!/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(key))
  throw Error('Invalid Freenet key')
// Optional: world-chat contract id (scripts/compile-chat.sh). Empty = no World channel.
const chatKeyPath = root + 'bin/worldchat.id'
const chatKey = fs.existsSync(chatKeyPath) ? read(chatKeyPath).trim() : ''
if (chatKey && !/^[1-9A-HJ-NP-Za-km-z]{42,45}$/.test(chatKey))
  throw Error('Invalid world-chat key')
const { outputFiles } = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  write: false,
  format: 'iife',
  minify: true,
  target: 'es2022',
  external: ['ws'],
  define: {
    FW_DOMAIN: JSON.stringify(read(root + 'bin/atlas')),
    FW_KEY: JSON.stringify(key),
    FW_CHAT_KEY: JSON.stringify(chatKey),
    FW_WASM: JSON.stringify(
      fs.readFileSync(root + 'bin/engine.wasm').toString('base64'),
    ),
  },
})
fs.mkdirSync(root + 'dist', { recursive: true })
const html = read('src/index.html'),
  css = read('src/world.css'),
  js =
    outputFiles[0].text +
    '\n/*! ' +
    (read('LICENSE') + '\n' + read('third_party/NOTICES.txt')).replaceAll(
      '*/',
      '* /',
    ) +
    ' */\n'
fs.writeFileSync(root + 'dist/index.html', html)
fs.writeFileSync(root + 'dist/world.js', js)
fs.writeFileSync(root + 'dist/world.css', css)
fs.writeFileSync(
  root + 'FreeWorld.html',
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
console.log('Built dist and standalone FreeWorld.html for ' + key)
