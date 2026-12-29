declare module '*.css'
declare module '*.jpg' {
  const src: string
  export default src
}

// Build-time constants injected by the Vite/esbuild `define` step (scripts/build).
declare const FW_DOMAIN: string
declare const FW_KEY: string
declare const FW_CHAT_KEY: string
declare const FW_WASM: string
declare const FW_VAULT_WASM: string
declare const FW_VAULT_DELEGATE_WASM: string
declare const FW_WS1_GAME_WASM: string
declare const FW_WS1_ENGINE_WASM: string
declare const FW_WS1_WORLDGEN_WASM: string
