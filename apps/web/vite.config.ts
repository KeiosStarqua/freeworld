import { buildSync } from 'esbuild'
// Vite application shell config (React + TanStack Router hash history + Tailwind 4).
// Build-time constants mirror scripts/build/build.ts (esbuild) exactly; the build itself is
// driven by scripts/build/build-vite.ts which adds the single-file pass.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..') + '/'
// FW_RELEASE overrides where artifacts/ inputs are read from (clean-build verification).
const root = process.env.FW_RELEASE ? process.env.FW_RELEASE + '/' : repoRoot
const read = (p: string) => fs.readFileSync(p, 'utf8')
const KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{42,45}$/

const key = read(root + 'artifacts/keys/key').trim()
if (!KEY_RE.test(key)) throw Error('Invalid Freenet key')
// Optional world-chat contract id; empty = no World channel.
const chatKeyPath = root + 'artifacts/keys/worldchat.id'
const chatKey = fs.existsSync(chatKeyPath) ? read(chatKeyPath).trim() : ''
if (chatKey && !KEY_RE.test(chatKey)) throw Error('Invalid world-chat key')

const optionalBase64 = (file: string): string =>
  fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : ''

const notices = (
  read(repoRoot + 'LICENSE') +
  '\n' +
  read(repoRoot + 'third_party/NOTICES.txt')
).replaceAll('*/', '* /')

function inlineWorker(entry:string){
  return JSON.stringify(buildSync({entryPoints:[repoRoot+entry],bundle:true,minify:true,write:false,platform:'browser'}).outputFiles[0].text)
}

export default defineConfig({
  root: here,
  base: './',
  plugins: [
    // Must come before react(). Hash history + no route splitting keep the output one chunk.
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: false,
      routesDirectory: path.join(here, 'src/routes'),
      generatedRouteTree: path.join(here, 'src/app/routeTree.gen.ts'),
      // Repo rule: no `// @ts-nocheck`.
      routeTreeFileHeader: [
        '/* eslint-disable */',
        '// noinspection JSUnusedGlobalSymbols',
        '// `as any` casts are generator boilerplate wiring route nodes into the typed tree.',
      ],
    }),
    react(),
    tailwindcss(),
    {
      // Dev server only: app.html is the Vite shell entry (legacy index.html stays untouched).
      name: 'fw-dev-entry',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/') {
            res.statusCode = 302
            res.setHeader('Location', '/app.html')
            res.end()
            return
          }
          next()
        })
      },
    },
    {
      // Appended after minification (rolldown drops `footer` here) so the license/NOTICES
      // block lands at the end of world.js exactly like the esbuild build.
      name: 'fw-notices',
      enforce: 'post',
      generateBundle(_o, bundle) {
        for (const f of Object.values(bundle))
          if (f.type === 'chunk' && f.isEntry) f.code += '\n/*! ' + notices + ' */\n'
      },
    },
  ],
  define: {
    FW_MESH_WORKER:inlineWorker('packages/renderer-three/src/render/meshWorker.ts'),
    FW_GENERATOR_WORKER:inlineWorker('packages/world-storage/src/generatorWorker.ts'),
    FW_DOMAIN: JSON.stringify(read(root + 'artifacts/genesis/atlas')),
    FW_KEY: JSON.stringify(key),
    FW_CHAT_KEY: JSON.stringify(chatKey),
    FW_WASM: JSON.stringify(fs.readFileSync(root + 'artifacts/wasm/engine.wasm').toString('base64')),
    FW_VAULT_WASM: JSON.stringify(
      fs.readFileSync(root + 'artifacts/wasm/identity-vault.wasm').toString('base64'),
    ),
    FW_VAULT_DELEGATE_WASM: JSON.stringify(
      fs.readFileSync(root + 'artifacts/wasm/identity-vault-delegate.wasm').toString('base64'),
    ),
    // Optional World Storage v1 artifacts (empty when absent so older release trees still build).
    FW_WS1_GAME_WASM: JSON.stringify(optionalBase64(root + 'artifacts/wasm/world-storage-game.wasm')),
    FW_WS1_ENGINE_WASM: JSON.stringify(optionalBase64(root + 'artifacts/wasm/world-storage-engine.wasm')),
    FW_WS1_WORLDGEN_WASM: JSON.stringify(optionalBase64(root + 'artifacts/wasm/worldgen.wasm')),
    FW_WS1_TERRAIN_WASM: JSON.stringify(
      optionalBase64(root + 'artifacts/wasm/world-storage-terrain.wasm'),
    ),
    FW_WS1_ENTITIES_WASM: JSON.stringify(
      optionalBase64(root + 'artifacts/wasm/world-storage-entities.wasm'),
    ),
    FW_WS1_PRESENCE_WASM: JSON.stringify(
      optionalBase64(root + 'artifacts/wasm/world-presence.wasm'),
    ),
    FW_WS1_TERRACE_WORLDGEN_WASM: JSON.stringify(
      optionalBase64(root + 'artifacts/wasm/worldgen-terrace.wasm'),
    ),
    FW_WS1_TERRACE_ENGINE_WASM: JSON.stringify(
      optionalBase64(root + 'artifacts/wasm/world-storage-engine-terrace.wasm'),
    ),
  },
  build: {
    target: 'es2022',
    minify: true,
    sourcemap: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    reportCompressedSize: false,
    rollupOptions: {
      input: path.join(here, 'app.html'),
      external: ['ws'],
      output: {
        format: 'iife',
        entryFileNames: 'world.js',
        chunkFileNames: 'world-[name].js',
        assetFileNames: (info) =>
          info.names.some((n) => n.endsWith('.css')) ? 'world.css' : 'assets/[name][extname]',
      },
    },
  },
})
