// Same synchronous JSON ABI as packages/wasm-bindings/src/core.ts, with stage timings and WASM
// memory page visibility for P01 measurements. Test/benchmark only.
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export async function createInstrumentedEngine(wasm, domain) {
  const {
    instance: { exports: w },
  } = await WebAssembly.instantiate(wasm, {})
  const memoryPages = () => w.memory.buffer.byteLength / 65536

  function call(op, params = {}) {
    const data = encoder.encode(JSON.stringify({ ...params, domain, op }))
    const ptr = w.reserve(data.length)
    new Uint8Array(w.memory.buffer, ptr, data.length).set(data)
    const out = w.run(ptr, data.length)
    const result = JSON.parse(
      decoder.decode(new Uint8Array(w.memory.buffer, out, w.size())),
    )
    if (result.error) throw new Error(result.error)
    return result
  }

  function callTimed(op, params = {}) {
    const start = performance.now()
    const requestString = JSON.stringify({ ...params, domain, op })
    const data = encoder.encode(requestString)
    const encoded = performance.now()
    const ptr = w.reserve(data.length)
    new Uint8Array(w.memory.buffer, ptr, data.length).set(data)
    const copied = performance.now()
    const out = w.run(ptr, data.length)
    const outputView = new Uint8Array(w.memory.buffer, out, w.size())
    const ran = performance.now()
    const result = JSON.parse(decoder.decode(outputView))
    const decoded = performance.now()
    if (result.error) throw new Error(result.error)
    return {
      result,
      timings: {
        js_request_encode_ms: encoded - start,
        wasm_copy_in_ms: copied - encoded,
        wasm_run_ms: ran - copied,
        wasm_boundary_ms: ran - encoded,
        js_response_decode_ms: decoded - ran,
        total_ms: decoded - start,
      },
      bytes: {
        request_json: requestString.length,
        request_utf8: data.length,
        response_utf8: outputView.length,
      },
      memoryPages: memoryPages(),
    }
  }

  return {
    call,
    callTimed,
    memoryPages,
    memoryBytes: () => w.memory.buffer.byteLength,
  }
}
