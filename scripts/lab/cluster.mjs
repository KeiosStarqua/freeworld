// P14 private multi-node lab controller. Runs only inside an isolated
// user+network namespace (scripts/lab/netns.sh); all nodes bind loopback and
// bootstrap only from the lab gateway, never from public gateways.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

export const ROOT = process.cwd()
export const DOMAIN = fs.readFileSync(path.join(ROOT, 'artifacts/genesis/atlas'), 'utf8')
export const CONTRACT_KEY = fs.readFileSync(path.join(ROOT, 'artifacts/keys/key'), 'utf8').trim()
export const ENGINE_WASM = fs.readFileSync(path.join(ROOT, 'artifacts/wasm/engine.wasm'))

export function sha256Hex(value) {
  return crypto
    .createHash('sha256')
    .update(typeof value === 'string' ? Buffer.from(value, 'utf8') : value)
    .digest('hex')
}

export function packetIdV1(packet) {
  return crypto.createHash('sha256').update(packet.m).digest('hex').slice(0, 32)
}

export function parsePacketBody(packet) {
  const msg = JSON.parse(packet.m)
  return { domain: msg[0], author: msg[1], realm: msg[2], parent: msg[3], action: msg[4] }
}

export function isPresencePacket(packet) {
  try {
    const action = parsePacketBody(packet).action
    return Boolean(action && typeof action === 'object' && Object.hasOwn(action, 'Here'))
  } catch {
    return false
  }
}

export function durablePackets(packets) {
  return packets.filter((packet) => !isPresencePacket(packet))
}

// Canonical v1 durable set root: move packets keyed by first 16-byte ID,
// deterministic higher-signature tie break (matches contracts/legacy-world/src/lib.rs Log::append),
// sorted by ID. Presence is excluded from durable roots.
export function durableRootV1(packets) {
  const map = new Map()
  for (const packet of packets) {
    if (!packet || typeof packet.m !== 'string' || typeof packet.s !== 'string') continue
    if (isPresencePacket(packet)) continue
    const id = packetIdV1(packet)
    const existing = map.get(id)
    if (!existing || existing.s < packet.s) map.set(id, { id, m: packet.m, s: packet.s })
  }
  const entries = [...map.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return {
    id: sha256Hex(JSON.stringify(entries)),
    packetIds: entries.map((entry) => entry.id),
    count: entries.length,
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

function deriveTransportPublicKey(secretHex) {
  const raw = Buffer.from(secretHex.trim(), 'hex')
  if (raw.length !== 32) throw Error('unexpected transport keypair secret length')
  const der = Buffer.concat([
    Buffer.from('302e020100300506032b656e04220420', 'hex'),
    raw,
  ])
  const priv = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  const jwk = crypto.createPublicKey(priv).export({ format: 'jwk' })
  return Buffer.from(jwk.x, 'base64url').toString('hex')
}

function readText(file, fallback = '') {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
}

function parseProcStat(pid) {
  const raw = readText(`/proc/${pid}/stat`)
  if (!raw) return null
  const close = raw.lastIndexOf(')')
  if (close < 0) return null
  const rest = raw.slice(close + 2).trim().split(/\s+/)
  return {
    pid,
    ppid: Number(rest[1]),
    utime: Number(rest[11]),
    stime: Number(rest[12]),
    rssPages: Number(rest[21]),
  }
}

const CLK_TCK = (() => {
  const r = spawnSync('getconf', ['CLK_TCK'], { encoding: 'utf8' })
  const n = Number((r.stdout || '').trim())
  return Number.isFinite(n) && n > 0 ? n : 100
})()

export function readProcessTree(pid) {
  const all = new Map()
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const stat = parseProcStat(Number(name))
    if (stat) all.set(stat.pid, stat)
  }
  const wanted = new Set([pid])
  let changed = true
  while (changed) {
    changed = false
    for (const stat of all.values()) {
      if (!wanted.has(stat.pid) && wanted.has(stat.ppid)) {
        wanted.add(stat.pid)
        changed = true
      }
    }
  }
  let ticks = 0
  let rssBytes = 0
  for (const p of wanted) {
    const stat = all.get(p)
    if (!stat) continue
    ticks += stat.utime + stat.stime
    const status = readText(`/proc/${p}/status`)
    const m = status.match(/^VmRSS:\s+(\d+)\s+kB$/m)
    if (m) rssBytes += Number(m[1]) * 1024
    else rssBytes += stat.rssPages * 4096
  }
  return { cpuSeconds: ticks / CLK_TCK, rssBytes, pidCount: wanted.size }
}

export function dirBytes(dir) {
  let total = 0
  let files = 0
  function walk(p) {
    let entries
    try {
      entries = fs.readdirSync(p, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const target = path.join(p, entry.name)
      if (entry.isDirectory()) walk(target)
      else if (entry.isFile()) {
        try {
          total += fs.statSync(target).size
          files++
        } catch {}
      }
    }
  }
  walk(dir)
  return { bytes: total, files }
}

export function readNetnsLoopbackBytes() {
  const read = (f) => Number(readText(f, '0').trim()) || 0
  return {
    rx_bytes: read('/sys/class/net/lo/statistics/rx_bytes'),
    tx_bytes: read('/sys/class/net/lo/statistics/tx_bytes'),
  }
}

export function hardwareProfile() {
  let cpuModel = null
  try {
    const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf8')
    cpuModel = cpuinfo.match(/^model name\s*:\s*(.+)$/m)?.[1] ?? null
  } catch {}
  const read = (f) => readText(f).trim()
  const meminfo = readText('/proc/meminfo')
  const memTotalKb = Number(meminfo.match(/^MemTotal:\s+(\d+)\s+kB$/m)?.[1] ?? 0)
  const cgroupMax = read('/sys/fs/cgroup/memory.max')
  const assigned = /^\d+$/.test(cgroupMax) ? Number(cgroupMax) : os.totalmem()
  const version = (cmd, args = ['--version']) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' })
    return (r.stdout || r.stderr || '').trim().split('\n')[0] || null
  }
  return {
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    distro: readText('/etc/os-release').match(/PRETTY_NAME="([^"]+)"/)?.[1] ?? null,
    kernel: os.release(),
    cpu_model: cpuModel,
    cpu_count: os.cpus().length,
    total_memory_bytes: os.totalmem(),
    assigned_memory_bytes: assigned,
    mem_total_kb: memTotalKb,
    loadavg: read('/proc/loadavg'),
    node: process.version,
    freenet: version('freenet'),
    fdev: version('fdev'),
    playwright:
      spawnSync('python3', ['-c', 'import playwright'], { stdio: 'ignore' }).status === 0,
    lab_netns: (() => {
      if (process.env.FW_LAB_NETNS === '1') return true
      const out = spawnSync('ip', ['-o', 'addr', 'show'], { encoding: 'utf8' }).stdout || ''
      const lines = out.split('\n').filter(Boolean)
      return lines.length > 0 && lines.every((line) => /\s(127\.|::1)/.test(line))
    })(),
    tool_note: 'P14 lab uses Linux user+network namespace, loopback only, synthetic keys; no browser/Chromium and no Rust/cargo.',
  }
}

export function assertIsolatedNetns() {
  // Refuse to start peer nodes unless loopback-only bind is possible and no
  // public gateway flags are present. The wrapper sets FW_LAB_NETNS=1; direct
  // runs are also accepted if only loopback addresses exist and iptables works,
  // but callers are expected to use scripts/lab/netns.sh.
  const addrs = spawnSync('ip', ['-o', 'addr', 'show'], { encoding: 'utf8' })
  const lines = (addrs.stdout || '').split('\n').filter(Boolean)
  const nonLoopback = lines.filter((line) => !/\s(127\.|::1)/.test(line))
  if (nonLoopback.length && process.env.FW_LAB_ALLOW_HOST_NET !== '1') {
    throw Error(
      'P14 lab must run inside scripts/lab/netns.sh (isolated loopback namespace); non-loopback address detected',
    )
  }
  const ipt = spawnSync('iptables', ['-S'], { encoding: 'utf8' })
  if (ipt.status !== 0) throw Error('P14 lab partition controller requires iptables permission')
}

export class LabCluster {
  constructor(options = {}) {
    this.names = options.names ?? ['A', 'B', 'C']
    this.workDir =
      options.workDir ??
      fs.mkdtempSync(path.join('/tmp/opencode', 'fw-p14-lab-'))
    this.keepWorkDir = options.keepWorkDir === true
    this.baseNetworkPort = options.baseNetworkPort ?? 34100
    this.baseWsPort = options.baseWsPort ?? 19100
    this.logLevel = options.logLevel ?? 'info'
    this.nodes = new Map()
    this.partitionRules = []
    this.startedAt = new Date().toISOString()
    this.cleanupLog = []
    fs.mkdirSync(this.workDir, { recursive: true })
  }

  _nodeConfig(name) {
    const idx = this.names.indexOf(name)
    if (idx < 0) throw Error('unknown lab node ' + name)
    return {
      name,
      index: idx,
      networkPort: this.baseNetworkPort + idx,
      wsPort: this.baseWsPort + idx,
      dir: path.join(this.workDir, name),
    }
  }

  _spawnNode(name, { gateway = false, gatewayNode = null, blocked = [], extraArgs = [] } = {}) {
    if (this.nodes.has(name)) throw Error(`node ${name} already running`)
    const cfg = this._nodeConfig(name)
    const stamp = Date.now()
    for (const sub of ['config', 'data', 'logs']) {
      fs.mkdirSync(path.join(cfg.dir, sub), { recursive: true })
    }
    const args = [
      'network',
      '--skip-load-from-network',
      '--network-address',
      '127.0.0.1',
      '--network-port',
      String(cfg.networkPort),
      '--public-network-address',
      '127.0.0.1',
      '--public-network-port',
      String(cfg.networkPort),
      '--ws-api-address',
      '127.0.0.1',
      '--ws-api-port',
      String(cfg.wsPort),
      '--config-dir',
      path.join(cfg.dir, 'config'),
      '--data-dir',
      path.join(cfg.dir, 'data'),
      '--log-dir',
      path.join(cfg.dir, 'logs'),
      '--log-level',
      this.logLevel,
      '--min-number-of-connections',
      '2',
      '--max-number-of-connections',
      '8',
    ]
    if (gateway) {
      args.push('--is-gateway')
    } else {
      if (!gatewayNode) throw Error(`peer ${name} requires a gateway node`)
      const gw = this.nodes.get(gatewayNode)
      if (!gw?.publicKey) throw Error(`gateway ${gatewayNode} has no derived public key`)
      args.push(
        '--gateway',
        `127.0.0.1:${gw.networkPort},${gw.publicKey}`,
      )
    }
    if (blocked.length) args.push('--blocked-addresses', ...blocked)
    args.push(...extraArgs)
    const logFile = path.join(cfg.dir, `out-${stamp}.log`)
    const logFd = fs.openSync(logFile, 'a')
    const child = spawn('freenet', args, {
      cwd: ROOT,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, FREENET_TELEMETRY_ENABLED: 'false' },
    })
    fs.closeSync(logFd)
    const node = {
      ...cfg,
      child,
      pid: child.pid,
      logFile,
      spawnedAt: Date.now(),
      isGateway: gateway,
      gatewayNode,
      publicKey: null,
      diagnostics: null,
    }
    this.nodes.set(name, node)
    child.once('exit', () => {
      node.exitedAt = Date.now()
    })
    return node
  }

  async _waitReady(node, timeoutMs = 25000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (node.child.exitCode !== null) {
        throw Error(
          `node ${node.name} exited (${node.child.exitCode}); log=${readText(node.logFile).slice(-800)}`,
        )
      }
      try {
        const res = await fetch(`http://127.0.0.1:${node.wsPort}/`, {
          signal: AbortSignal.timeout(1000),
        })
        if (res.ok) {
          // Also require fdev diagnostics to answer (node runtime up).
          const diag = this.diagnostics(node.name)
          if (diag?.peerId) return
        }
      } catch {}
      await sleep(200)
    }
    throw Error(`node ${node.name} did not become ready within ${timeoutMs} ms`)
  }

  async startGateway(name = 'A') {
    const node = this._spawnNode(name, { gateway: true })
    await this._waitReady(node)
    const secretPath = path.join(node.dir, 'data/secrets/transport_keypair')
    const deadline = Date.now() + 5000
    while (!fs.existsSync(secretPath) && Date.now() < deadline) await sleep(100)
    if (!fs.existsSync(secretPath)) throw Error('gateway transport keypair not created')
    node.publicKey = deriveTransportPublicKey(fs.readFileSync(secretPath, 'utf8'))
    return node
  }

  async startPeer(name, gatewayNode = 'A') {
    const node = this._spawnNode(name, { gatewayNode })
    await this._waitReady(node)
    const secretPath = path.join(node.dir, 'data/secrets/transport_keypair')
    if (fs.existsSync(secretPath)) {
      node.publicKey = deriveTransportPublicKey(fs.readFileSync(secretPath, 'utf8'))
    }
    return node
  }

  diagnostics(name) {
    const node = this.nodes.get(name)
    if (!node) throw Error('unknown node ' + name)
    const res = spawnSync('fdev', ['-p', String(node.wsPort), 'diagnostics'], {
      encoding: 'utf8',
      timeout: 8000,
    })
    const text = res.stdout || ''
    const peerId = text.match(/^\s*Peer ID:\s*(\S+)/m)?.[1] ?? null
    const type = text.match(/^\s*Type:\s*(\S+)/m)?.[1] ?? null
    const listening = text.match(/^\s*Listening Address:\s*(\S+)/m)?.[1] ?? null
    const location = text.match(/^\s*Location:\s*([0-9.]+)/m)?.[1] ?? null
    const active = Number(text.match(/^\s*Active connections:\s*(\d+)/m)?.[1] ?? 0)
    const connectedPeers = []
    let inPeers = false
    for (const line of text.split('\n')) {
      if (/Connected peers:/.test(line)) {
        inPeers = true
        continue
      }
      if (inPeers && /System Metrics|Hosting contracts/.test(line)) {
        inPeers = false
        continue
      }
      if (!inPeers) continue
      const m = line.match(/^\|\s*(\S+)\s*\|\s*(\S+)\s*\|$/)
      if (!m) continue
      if (m[1] === 'Peer' || /^-+$/.test(m[1])) continue
      if (!/^\d+\.\d+\.\d+\.\d+:\d+$|^\[[^\]]+\]:\d+$/.test(m[2])) continue
      connectedPeers.push({ peerId: m[1], address: m[2] })
    }
    const diag = {
      node: name,
      peerId,
      type,
      listeningAddress: listening,
      location,
      activeConnections: active,
      connectedPeers,
      raw_exit_status: res.status,
    }
    node.diagnostics = diag
    return diag
  }

  topology(names = this.names) {
    const nodes = {}
    for (const name of names) {
      if (!this.nodes.has(name)) continue
      nodes[name] = this.diagnostics(name)
    }
    const peerIds = Object.values(nodes).map((n) => n.peerId).filter(Boolean)
    return {
      captured_at: new Date().toISOString(),
      nodes,
      distinct_peer_ids: new Set(peerIds).size === peerIds.length,
      peer_id_count: peerIds.length,
    }
  }

  async waitTopology(names = this.names, options = {}) {
    const timeoutMs = options.timeoutMs ?? 35000
    const requireMesh = options.requireMesh !== false
    const allowExtraPeers = options.allowExtraPeers === true
    const deadline = Date.now() + timeoutMs
    let last = null
    while (Date.now() < deadline) {
      const topo = this.topology(names)
      last = topo
      const ids = Object.values(topo.nodes).map((n) => n.peerId).filter(Boolean)
      if (ids.length !== names.length || !topo.distinct_peer_ids) {
        await sleep(400)
        continue
      }
      const addresses = Object.fromEntries(
        names.map((n) => [n, `127.0.0.1:${this.nodes.get(n).networkPort}`]),
      )
      let ok = true
      for (const name of names) {
        if (!requireMesh) continue
        const expected = names
          .filter((other) => other !== name)
          .map((other) => addresses[other])
        const actual = topo.nodes[name].connectedPeers.map((p) => p.address)
        if (allowExtraPeers) {
          if (!expected.every((addr) => actual.includes(addr))) ok = false
        } else {
          if (JSON.stringify([...actual].sort()) !== JSON.stringify([...expected].sort())) ok = false
        }
        if (!ok) break
      }
      if (!requireMesh) {
        const anyConnected = names.every((name) => topo.nodes[name].activeConnections >= 1)
        ok = anyConnected
      }
      if (ok) return topo
      await sleep(400)
    }
    throw Error(
      `topology check failed within ${timeoutMs} ms; last=${JSON.stringify(last?.nodes ?? null)}`,
    )
  }

  publishContractAt(name = 'A') {
    const node = this.nodes.get(name)
    if (!node) throw Error('unknown node ' + name)
    const started = performance.now()
    const res = spawnSync(
      'fdev',
      [
        '-p',
        String(node.wsPort),
        'publish',
        '--timeout',
        '45',
        '--code',
        'artifacts/wasm/contract.wasm',
        '--parameters',
        'artifacts/genesis/atlas',
        'contract',
        '--state',
        'artifacts/genesis/genesis.json',
      ],
      { cwd: ROOT, encoding: 'utf8', timeout: 60000 },
    )
    const elapsedMs = performance.now() - started
    const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim()
    const ok = res.status === 0 && /Contract published successfully/.test(output)
    return {
      ok,
      exit_status: res.status,
      elapsed_ms: elapsedMs,
      at: name,
      key: CONTRACT_KEY,
      output_excerpt: output.slice(-600),
    }
  }

  partitionNodeFromOthers(name = 'A', others = this.names.filter((n) => n !== name)) {
    const target = this.nodes.get(name)
    if (!target) throw Error('unknown node ' + name)
    const rules = []
    for (const otherName of others) {
      const other = this.nodes.get(otherName)
      if (!other) continue
      for (const [sport, dport] of [
        [target.networkPort, other.networkPort],
        [other.networkPort, target.networkPort],
      ]) {
        for (const chain of ['INPUT', 'OUTPUT']) {
          const spec = [
            '-I',
            chain,
            '1',
            '-p',
            'udp',
            '-s',
            '127.0.0.1',
            '--sport',
            String(sport),
            '-d',
            '127.0.0.1',
            '--dport',
            String(dport),
            '-j',
            'DROP',
          ]
          const res = spawnSync('iptables', spec, { encoding: 'utf8' })
          if (res.status !== 0) {
            throw Error(`iptables insert failed: ${res.stderr || res.stdout}`)
          }
          rules.push({ chain, sport, dport, spec })
        }
      }
    }
    this.partitionRules.push(...rules)
    return {
      node: name,
      others,
      rules_count: rules.length,
      udp_ports_isolated: {
        target: target.networkPort,
        others: others.map((n) => this.nodes.get(n).networkPort),
      },
      rules: rules.map((r) => `${r.chain} udp ${r.sport}->${r.dport} DROP`),
      applied_at: new Date().toISOString(),
    }
  }

  healPartition() {
    const specs = this.partitionRules.map((r) => r.spec)
    const deleted = []
    for (const spec of specs) {
      const delSpec = ['-D', spec[1], ...spec.slice(3)]
      const res = spawnSync('iptables', delSpec, { encoding: 'utf8' })
      deleted.push({ rule: spec.join(' '), ok: res.status === 0 })
    }
    this.partitionRules = []
    const check = spawnSync('iptables', ['-S'], { encoding: 'utf8' })
    const leftoverDropRules = (check.stdout || '')
      .split('\n')
      .filter((line) => line.includes('-j DROP'))
    return {
      deleted_count: deleted.filter((d) => d.ok).length,
      expected_count: specs.length,
      leftover_drop_rules: leftoverDropRules,
      healed_at: new Date().toISOString(),
    }
  }

  sampleNodes(names = this.names) {
    const perNode = {}
    for (const name of names) {
      const node = this.nodes.get(name)
      if (!node) continue
      perNode[name] = {
        ...readProcessTree(node.pid),
        pid: node.pid,
        alive: node.child.exitCode === null,
      }
    }
    return {
      at: new Date().toISOString(),
      harness: {
        ...readProcessTree(process.pid),
        rss_bytes: process.memoryUsage().rss,
        heap_used_bytes: process.memoryUsage().heapUsed,
      },
      nodes: perNode,
      loopback: readNetnsLoopbackBytes(),
    }
  }

  diskBytes(names = this.names) {
    const out = {}
    for (const name of names) {
      const node = this.nodes.get(name)
      if (!node) continue
      out[name] = dirBytes(node.dir)
    }
    return out
  }

  async stopNode(name, signal = 'SIGTERM') {
    const node = this.nodes.get(name)
    if (!node) return { name, alreadyStopped: true }
    this.cleanupLog.push(`stop ${name} pid=${node.pid}`)
    this.nodes.delete(name)
    if (node.child.exitCode !== null) {
      return { name, pid: node.pid, exitCode: node.child.exitCode }
    }
    const exited = new Promise((resolve) => node.child.once('exit', resolve))
    try {
      node.child.kill(signal)
    } catch {}
    const timeout = sleep(6000).then(() => 'timeout')
    const result = await Promise.race([exited, timeout])
    if (result === 'timeout') {
      try {
        node.child.kill('SIGKILL')
      } catch {}
      await Promise.race([exited, sleep(2000)])
    }
    return {
      name,
      pid: node.pid,
      exitCode: node.child.exitCode,
      forcedKill: result === 'timeout',
    }
  }

  async restartNodeFromDisk(name, opts = {}) {
    const wasGateway = this.nodes.get(name)?.isGateway
    const gatewayNode = this.nodes.get(name)?.gatewayNode
    const stopped = await this.stopNode(name)
    const startedAt = performance.now()
    const node = wasGateway
      ? await this.startGateway(name)
      : await this.startPeer(name, gatewayNode ?? 'A')
    return { stopped, node, startElapsedMs: performance.now() - startedAt }
  }

  async cleanup() {
    if (this.cleaned) return this.cleanupResult
    this.cleaned = true
    const stopResults = []
    if (this.partitionRules.length) {
      try {
        this.cleanupLog.push(JSON.stringify(this.healPartition()))
      } catch {}
    }
    for (const name of [...this.nodes.keys()]) {
      try {
        stopResults.push(await this.stopNode(name))
      } catch (error) {
        this.cleanupLog.push(`stop ${name} error: ${error.message}`)
      }
    }
    // Verify no process command line still references this disposable workdir.
    let leftoverPids = []
    try {
      for (const entry of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(entry)) continue
        const cmd = readText(`/proc/${entry}/cmdline`).replace(/\0/g, ' ')
        if (cmd.includes(this.workDir)) leftoverPids.push(Number(entry))
      }
    } catch {}
    for (const pid of leftoverPids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    }
    if (!this.keepWorkDir) {
      try {
        fs.rmSync(this.workDir, { recursive: true, force: true })
      } catch (error) {
        this.cleanupLog.push(`remove workdir failed: ${error.message}`)
      }
    }
    this.cleanupResult = {
      stopped: stopResults,
      partition_rules_remaining: this.partitionRules.length,
      leftover_pids: leftoverPids,
      workdir_removed: !this.keepWorkDir && !fs.existsSync(this.workDir),
      log: this.cleanupLog,
    }
    return this.cleanupResult
  }
}

export function writeEvidenceJson(file, value) {
  writeJson(file, value)
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

export function sanitizeError(error) {
  return {
    name: error?.name ?? 'Error',
    message: error?.message ?? String(error),
    code: error?.code ?? null,
    stack: String(error?.stack ?? '').split('\n').slice(0, 4).join('\n'),
  }
}

export { sleep }
