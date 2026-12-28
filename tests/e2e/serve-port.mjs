// Preload for scripts/dev/serve.mjs: its listen port is hardcoded to 8080, so map that
// first argument to FW_E2E_PORT to let Playwright run it on a dynamically chosen free port.
// Remove once serve.mjs accepts FW_PORT/PORT itself.
import net from 'node:net'

// biome-ignore lint/suspicious/noUndeclaredEnvVars: Playwright passes this dynamic e2e server port
const port = Number(process.env.FW_E2E_PORT)
if (port > 0) {
  const listen = net.Server.prototype.listen
  net.Server.prototype.listen = function (...args) {
    if (args[0] === 8080) args[0] = port
    return listen.apply(this, args)
  }
}
