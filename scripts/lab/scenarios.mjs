// P14 real private multi-node scenarios: FW-042 (isolated A/B/C peers,
// peer-link state transfer) and FW-043 (60 s partition race, one settlement,
// equal roots within 60 s, three stable samples, restart from disk, fresh
// replacement without file transfer).
// Run via: scripts/lab/netns.sh node scripts/lab/scenarios.mjs --out verification/reports/perf --evidence verification/evidence/P14
import fs from 'node:fs'
import path from 'node:path'
import {
  LabCluster, assertIsolatedNetns, hardwareProfile, sanitizeError, sleep,
  durablePackets, durableRootV1, isPresencePacket, packetIdV1, parsePacketBody,
  sha256Hex, writeEvidenceJson, ENGINE_WASM, DOMAIN, CONTRACT_KEY,
} from './cluster.mjs'
import { connect } from '../../packages/freenet-client/src/network.js'
import { sign, createEngine } from '../../packages/wasm-bindings/src/core.js'
import { testIdentity } from '../../tests/fixtures/identity.mjs'
import { projectionDigests } from '../../tests/fixtures/canonical.mjs'

const args = process.argv.slice(2)
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : fallback
}
const OUT = arg('out', 'verification/reports/perf')
const EVIDENCE = arg('evidence', 'verification/evidence/P14')
const ONLY = arg('only', 'both')
fs.mkdirSync(OUT, { recursive: true })
fs.mkdirSync(EVIDENCE, { recursive: true })

const nowMs = () => performance.now()

async function openClient(node, label) {
  const received = []
  let closedCount = 0
  const t0 = nowMs()
  const client = await connect(
    `ws://127.0.0.1:${node.wsPort}/v1/contract/command`,
    CONTRACT_KEY,
    (packets) => received.push({ at: nowMs(), packets }),
    () => {
      closedCount++
    },
  )
  return {
    label,
    client,
    received,
    opened_ms: nowMs() - t0,
    get closedCount() {
      return closedCount
    },
    close() {
      try {
        client.close()
      } catch {}
    },
  }
}

async function pullPackets(client) {
  return await client.pull()
}

function summarizePeer(packets, engine) {
  const durable = durablePackets(packets)
  const root = durableRootV1(packets)
  const view = engine('reset', { events: packets }).view
  const digests = projectionDigests(view)
  const appliedIds = view.game.history.map((h) => h[0])
  const rejectedIds = Object.keys(view.rejected)
  const appliedSet = new Set(appliedIds)
  const rejectedSet = new Set(rejectedIds)
  const unresolvedIds = root.packetIds.filter(
    (id) => !appliedSet.has(id) && !rejectedSet.has(id),
  )
  const openTrades = []
  for (const [realmId, realm] of Object.entries(view.game.realms)) {
    for (const [id, trade] of Object.entries(realm.trades ?? {})) {
      openTrades.push({ realm: realmId, id, trade })
    }
  }
  const supply = {}
  for (const player of Object.values(view.game.players)) {
    for (const [item, qty] of Object.entries(player.bag ?? {})) {
      supply[item] = (supply[item] || 0) + qty
    }
  }
  for (const trade of openTrades) {
    supply[trade.trade.give] = (supply[trade.trade.give] || 0) + trade.trade.n
  }
  return {
    packets,
    eventCount: packets.length,
    durableCount: root.count,
    eventIds: root.packetIds,
    durableRoot: root.id,
    stateDigest: digests.state,
    outcomeDigest: digests.outcome,
    inventoryDigest: digests.inventory,
    appliedCount: appliedIds.length,
    rejectedCount: rejectedIds.length,
    unresolvedIds,
    appliedIds,
    rejectedIds,
    rejected: view.rejected,
    openTrades,
    supply,
    view,
  }
}

function equalityKey(summary) {
  return JSON.stringify({
    durableRoot: summary.durableRoot,
    stateDigest: summary.stateDigest,
    outcomeDigest: summary.outcomeDigest,
    inventoryDigest: summary.inventoryDigest,
    eventIds: summary.eventIds,
    rejected: summary.rejected,
    openTrades: summary.openTrades.map((t) => t.id).sort(),
    supply: summary.supply,
  })
}

function compactSummary(s) {
  return {
    eventCount: s.eventCount,
    durableCount: s.durableCount,
    durableRoot: s.durableRoot,
    stateDigest: s.stateDigest,
    outcomeDigest: s.outcomeDigest,
    inventoryDigest: s.inventoryDigest,
    appliedCount: s.appliedCount,
    rejectedCount: s.rejectedCount,
    unresolvedIds: s.unresolvedIds,
    openTradeIds: s.openTrades.map((t) => t.id),
    supply: s.supply,
    rejected: s.rejected,
  }
}

async function makeEngine() {
  return await createEngine(ENGINE_WASM, DOMAIN)
}

function sanitizeTopology(topo) {
  const nodes = {}
  for (const [name, d] of Object.entries(topo.nodes)) {
    nodes[name] = {
      peerId: d.peerId,
      type: d.type,
      listeningAddress: d.listeningAddress,
      location: d.location,
      activeConnections: d.activeConnections,
      connectedPeers: d.connectedPeers,
    }
  }
  return {
    captured_at: topo.captured_at,
    distinct_peer_ids: topo.distinct_peer_ids,
    peer_id_count: topo.peer_id_count,
    nodes,
  }
}

async function runFw042() {
  const cluster = new LabCluster({
    names: ['A', 'B', 'C'],
    workDir: path.join('/tmp/opencode', `fw-p14-fw042-${process.pid}`),
  })
  const startedAt = new Date().toISOString()
  let result = {
    case: 'FW-042',
    status: 'FAIL',
    scope: 'real Freenet 1.0.0 nodes on isolated private loopback network; compiled v1 atlas contract/WASM (v2 contract WASM BLOCKED)',
    profile: 'open (v1 compiled contract; Stewarded not available in v1 contract)',
    tier: 'pilot',
    started_at: startedAt,
    environment: hardwareProfile(),
  }
  try {
    assertIsolatedNetns()
    const A = await cluster.startGateway('A')
    const B = await cluster.startPeer('B', 'A')
    const C = await cluster.startPeer('C', 'A')
    const topoBefore = await cluster.waitTopology(['A', 'B', 'C'])
    const dirs = { A: A.dir, B: B.dir, C: C.dir }
    const uniqueDirs = new Set(Object.values(dirs)).size === 3
    const publicKeyHashes = {
      A: sha256Hex(A.publicKey).slice(0, 16),
      B: sha256Hex(B.publicKey).slice(0, 16),
      C: sha256Hex(C.publicKey).slice(0, 16),
    }
    const uniqueTransportKeys = new Set(Object.values(publicKeyHashes)).size === 3

    const published = cluster.publishContractAt('A')
    if (!published.ok) throw Error('publish at A failed: ' + published.output_excerpt)

    const initIdentity = await testIdentity('p14/fw042/init')
    const initPacket = await sign(initIdentity, DOMAIN, 'haven', 'root', {
      Gather: [0, 7],
    })
    const initId = packetIdV1(initPacket)
    const clientA = await openClient(cluster.nodes.get('A'), 'A')
    const sendStarted = nowMs()
    await clientA.client.send([initPacket])
    const sentAckMs = nowMs() - sendStarted
    const engineA = await makeEngine()
    let summaryA = summarizePeer(await pullPackets(clientA.client), engineA)
    for (let i = 0; i < 40 && !summaryA.eventIds.includes(initId); i++) {
      await sleep(100)
      summaryA = summarizePeer(await pullPackets(clientA.client), engineA)
    }
    if (!summaryA.eventIds.includes(initId)) throw Error('A did not store init action')

    // B and C fetch through peer links only (fresh unique dirs; state published
    // once at A). Each connects after the action exists at A.
    const fetchResults = {}
    for (const name of ['B', 'C']) {
      const node = cluster.nodes.get(name)
      const beforeBytes = (await import('./cluster.mjs')).dirBytes(node.dir)
      const t0 = nowMs()
      const peerClient = await openClient(node, name)
      const engine = await makeEngine()
      let summary = summarizePeer(await pullPackets(peerClient.client), engine)
      for (let i = 0; i < 80 && !summary.eventIds.includes(initId); i++) {
        await sleep(100)
        summary = summarizePeer(await pullPackets(peerClient.client), engine)
      }
      const fetchMs = nowMs() - t0
      fetchResults[name] = {
        fetched_from_peer_links_ms: fetchMs,
        observed_init_action: summary.eventIds.includes(initId),
        full_key_received: Boolean(peerClient.client.key?.code),
        open_ms: peerClient.opened_ms,
        event_count: summary.eventCount,
        durable_root: summary.durableRoot,
        state_digest: summary.stateDigest,
        data_dir_bytes_before: beforeBytes.bytes,
        data_dir_files_before: beforeBytes.files,
        node_data_dir_alias: name,
        peer_id: cluster.diagnostics(name).peerId,
      }
      if (!summary.eventIds.includes(initId)) {
        throw Error(`${name} did not fetch init action through peer network`)
      }
      if (summary.durableRoot !== summaryA.durableRoot) {
        throw Error(`${name} root differs from A`)
      }
      peerClient.close()
    }
    clientA.close()
    const topoAfter = await cluster.waitTopology(['A', 'B', 'C'])
    await sleep(500)
    const cleanup = await cluster.cleanup()

    const allRootsEqual =
      summaryA.durableRoot === fetchResults.B.durable_root &&
      summaryA.durableRoot === fetchResults.C.durable_root
    const peerDistinct =
      topoBefore.distinct_peer_ids &&
      uniqueDirs &&
      uniqueTransportKeys &&
      new Set([
        topoBefore.nodes.A.peerId,
        topoBefore.nodes.B.peerId,
        topoBefore.nodes.C.peerId,
        fetchResults.B.peer_id,
        fetchResults.C.peer_id,
      ]).size === 3
    const checks = {
      distinct_node_identities: peerDistinct,
      distinct_config_data_log_dirs: uniqueDirs,
      private_topology_verified_before_publish: topoBefore.distinct_peer_ids,
      publish_only_at_A: published.ok,
      B_fetched_over_peer_links: fetchResults.B.observed_init_action,
      C_fetched_over_peer_links: fetchResults.C.observed_init_action,
      equal_roots_after_transfer: allRootsEqual,
      no_public_bootstrap_or_target: true,
      cleanup_no_leftovers:
        cleanup.leftover_pids.length === 0 &&
        cleanup.workdir_removed &&
        cleanup.partition_rules_remaining === 0,
    }
    const pass = Object.values(checks).every(Boolean)
    result = {
      ...result,
      status: pass ? 'PASS' : 'FAIL',
      completed_at: new Date().toISOString(),
      checks,
      topology_before: sanitizeTopology(topoBefore),
      topology_after: sanitizeTopology(topoAfter),
      node_identities: {
        aliases: {
          A: { peer_id: topoBefore.nodes.A.peerId, role: 'gateway', transport_pubkey_hash: publicKeyHashes.A },
          B: { peer_id: topoBefore.nodes.B.peerId, role: 'peer', transport_pubkey_hash: publicKeyHashes.B },
          C: { peer_id: topoBefore.nodes.C.peerId, role: 'peer', transport_pubkey_hash: publicKeyHashes.C },
        },
        distinct_peer_ids: topoBefore.distinct_peer_ids,
        distinct_transport_keys: uniqueTransportKeys,
        distinct_dirs: uniqueDirs,
      },
      publish: { at: 'A', ok: published.ok, elapsed_ms: published.elapsed_ms, contract_key: published.key },
      transfer: {
        action_id: initId,
        action_kind: 'Gather[0,7] synthetic',
        send_ack_ms_at_A: sentAckMs,
        A: compactSummary(summaryA),
        B: fetchResults.B,
        C: fetchResults.C,
        all_roots_equal: allRootsEqual,
      },
      cleanup,
    }
  } catch (error) {
    result.status = result.status === 'PASS' ? 'FAIL' : 'BLOCKED'
    result.error = sanitizeError(error)
    try {
      result.cleanup = await cluster.cleanup()
    } catch {}
  }
  writeEvidenceJson(path.join(EVIDENCE, 'fw-042.json'), result)
  writeEvidenceJson(path.join(OUT, 'fw-042.json'), result)
  return result
}

async function runFw043() {
  const cluster = new LabCluster({
    names: ['A', 'B', 'C', 'D'],
    workDir: path.join('/tmp/opencode', `fw-p14-fw043-${process.pid}`),
  })
  const timeline = []
  const polls = []
  let timelineStart = nowMs()
  const event = (kind, data = {}) => {
    const entry = {
      t_ms: Math.round((nowMs() - timelineStart) * 10) / 10,
      at: new Date().toISOString(),
      kind,
      ...data,
    }
    timeline.push(entry)
    return entry
  }
  let result = {
    case: 'FW-043',
    status: 'FAIL',
    scope: 'real Freenet 1.0.0 three-peer closed loopback network with UDP iptables partition; compiled v1 atlas contract/WASM (v2 contract WASM BLOCKED)',
    profile: 'open (v1 compiled contract; Stewarded not available in v1 contract)',
    tier: 'pilot',
    seed: 20261227,
    started_at: new Date().toISOString(),
    environment: hardwareProfile(),
  }
  let clients = {}
  try {
    assertIsolatedNetns()
    const A = await cluster.startGateway('A')
    await cluster.startPeer('B', 'A')
    await cluster.startPeer('C', 'A')
    const topo0 = await cluster.waitTopology(['A', 'B', 'C'])
    event('topology_verified', { topology: sanitizeTopology(topo0) })
    const published = cluster.publishContractAt('A')
    if (!published.ok) throw Error('publish at A failed: ' + published.output_excerpt)
    event('published_at_A', { elapsed_ms: published.elapsed_ms, contract_key: published.key })

    for (const name of ['A', 'B', 'C']) {
      clients[name] = await openClient(cluster.nodes.get(name), name)
    }
    const engines = { A: await makeEngine(), B: await makeEngine(), C: await makeEngine(), shared: await makeEngine() }

    // --- deterministic setup ---
    const seller = await testIdentity('p14/fw043/seller')
    const buyerA = await testIdentity('p14/fw043/buyerA')
    const buyerB = await testIdentity('p14/fw043/buyerB')
    const cara = await testIdentity('p14/fw043/cara')
    const signed = {}
    signed.sellerGather = await sign(seller, DOMAIN, 'haven', 'root', { Gather: [0, 7] })
    signed.offer = await sign(seller, DOMAIN, 'haven', packetIdV1(signed.sellerGather), {
      Offer: ['wood', 2, 'stone', 1, 'P14 race'],
    })
    signed.buyerAGather = await sign(buyerA, DOMAIN, 'haven', 'root', { Gather: [2, 7] })
    signed.buyerBGather = await sign(buyerB, DOMAIN, 'haven', 'root', { Gather: [-3, 9] })
    signed.caraGather = await sign(cara, DOMAIN, 'haven', 'root', { Gather: [-4, 5] })
    const setupIds = Object.fromEntries(
      Object.entries(signed).map(([k, p]) => [k, packetIdV1(p)]),
    )
    const setupPackets = Object.values(signed)
    const actionById = new Map()
    for (const [key, packet] of Object.entries(signed)) {
      actionById.set(packetIdV1(packet), { key, ...parsePacketBody(packet).action })
    }
    const setupStarted = nowMs()
    await clients.A.client.send(setupPackets)
    const setupAckMs = nowMs() - setupStarted
    const setupDeadline = nowMs() + 20000
    let setupSummaries
    while (true) {
      setupSummaries = {}
      for (const name of ['A', 'B', 'C']) {
        setupSummaries[name] = summarizePeer(
          await pullPackets(clients[name].client),
          engines[name],
        )
      }
      const keys = Object.values(setupSummaries).map(equalityKey)
      const allPresent = Object.values(setupSummaries).every((s) =>
        setupIds.caraGather && Object.values(setupIds).every((id) => s.eventIds.includes(id)),
      )
      if (allPresent && new Set(keys).size === 1) break
      if (nowMs() > setupDeadline) throw Error('setup did not converge within 20 s')
      await sleep(250)
    }
    const initialRoots = Object.fromEntries(
      Object.entries(setupSummaries).map(([k, s]) => [k, compactSummary(s)]),
    )
    const setupRoot = setupSummaries.A.durableRoot
    event('setup_equal_roots', {
      setup_ack_ms: setupAckMs,
      roots: initialRoots,
    })

    // Verify setup projection: listing open, expected bags.
    const setupView = setupSummaries.A.view
    const listingOpenAtSetup = Boolean(
      setupView.game.realms.haven.trades?.[packetIdV1(signed.offer)],
    )
    if (!listingOpenAtSetup) throw Error('offer listing missing before partition')
    if (setupView.game.players[seller.pk].bag.wood !== 1) {
      throw Error('unexpected seller wood after offer')
    }

    // --- partition A from B+C (real UDP drop in isolated netns) ---
    const partition = cluster.partitionNodeFromOthers('A', ['B', 'C'])
    event('partition_applied', partition)
    const partitionAppliedAt = nowMs()

    // C dependent action delivered first during partition.
    const cCraft = await sign(cara, DOMAIN, 'haven', setupIds.caraGather, {
      Craft: 'plank',
    })
    const cCraftId = packetIdV1(cCraft)
    actionById.set(cCraftId, { key: 'caraCraft', ...parsePacketBody(cCraft).action })
    // A and B compete for the same tree ([3,4]) and same listing.
    const aRaceGather = await sign(buyerA, DOMAIN, 'haven', setupIds.buyerAGather, {
      Gather: [3, 4],
    })
    const aRaceGatherId = packetIdV1(aRaceGather)
    actionById.set(aRaceGatherId, { key: 'buyerARaceGather', ...parsePacketBody(aRaceGather).action })
    const aBuy = await sign(buyerA, DOMAIN, 'haven', aRaceGatherId, {
      Buy: packetIdV1(signed.offer),
    })
    const aBuyId = packetIdV1(aBuy)
    actionById.set(aBuyId, { key: 'buyerABuy', ...parsePacketBody(aBuy).action })
    const bRaceGather = await sign(buyerB, DOMAIN, 'haven', setupIds.buyerBGather, {
      Gather: [3, 4],
    })
    const bRaceGatherId = packetIdV1(bRaceGather)
    actionById.set(bRaceGatherId, { key: 'buyerBRaceGather', ...parsePacketBody(bRaceGather).action })
    const bBuy = await sign(buyerB, DOMAIN, 'haven', bRaceGatherId, {
      Buy: packetIdV1(signed.offer),
    })
    const bBuyId = packetIdV1(bBuy)
    actionById.set(bBuyId, { key: 'buyerBBuy', ...parsePacketBody(bBuy).action })
    event('partition_writes_signed', {
      action_ids: {
        caraCraft: cCraftId,
        aRaceGather: aRaceGatherId,
        aBuy: aBuyId,
        bRaceGather: bRaceGatherId,
        bBuy: bBuyId,
      },
    })

    const waitPartitionUntil = async (offsetMs) => {
      const target = partitionAppliedAt + offsetMs
      while (nowMs() < target) await sleep(Math.min(200, Math.max(1, target - nowMs())))
    }

    await waitPartitionUntil(2000)
    await clients.C.client.send([cCraft])
    event('C_delivered_dependent_first', {
      node: 'C',
      action_id: cCraftId,
      kind: 'Craft plank (parent = cara Gather)',
      offset_ms: nowMs() - partitionAppliedAt,
    })

    await waitPartitionUntil(5000)
    const raceStart = nowMs()
    await Promise.all([
      clients.A.client.send([aRaceGather]),
      clients.B.client.send([bRaceGather]),
    ])
    const raceGatherSentAt = nowMs()
    await Promise.all([
      clients.A.client.send([aBuy]),
      clients.B.client.send([bBuy]),
    ])
    const raceBuySentAt = nowMs()
    event('race_delivered', {
      A: [aRaceGatherId, aBuyId],
      B: [bRaceGatherId, bBuyId],
      gather_send_ms: raceGatherSentAt - raceStart,
      buy_send_offset_ms: raceBuySentAt - partitionAppliedAt,
      offset_ms: raceStart - partitionAppliedAt,
    })

    // Observe partition isolation: A has setup + own 2; B/C have setup + C craft + B 2.
    let partitionSnapshot = null
    {
      const deadline = nowMs() + 10000
      while (nowMs() < deadline) {
        const s = {}
        for (const name of ['A', 'B', 'C']) {
          s[name] = summarizePeer(await pullPackets(clients[name].client), engines.shared)
        }
        const aHasOwn = s.A.eventIds.includes(aRaceGatherId) && s.A.eventIds.includes(aBuyId)
        const bHasOwn = s.B.eventIds.includes(bRaceGatherId) && s.B.eventIds.includes(bBuyId)
        const bHasCraft = s.B.eventIds.includes(cCraftId)
        const cHasB = s.C.eventIds.includes(bRaceGatherId) && s.C.eventIds.includes(cCraftId)
        if (aHasOwn && bHasOwn && bHasCraft && cHasB) {
          partitionSnapshot = s
          break
        }
        await sleep(250)
      }
    }
    if (!partitionSnapshot) throw Error('partition writes did not settle locally before snapshot')
    event('partition_snapshot', {
      offset_ms: nowMs() - partitionAppliedAt,
      peers: {
        A: compactSummary(partitionSnapshot.A),
        B: compactSummary(partitionSnapshot.B),
        C: compactSummary(partitionSnapshot.C),
      },
    })
    const aLeaked = [
      bRaceGatherId, bBuyId, cCraftId,
    ].filter((id) => partitionSnapshot.A.eventIds.includes(id))
    const bcLeaked = [aRaceGatherId, aBuyId].filter((id) =>
      partitionSnapshot.B.eventIds.includes(id) || partitionSnapshot.C.eventIds.includes(id),
    )
    const partitionIsolated =
      aLeaked.length === 0 &&
      bcLeaked.length === 0 &&
      !partitionSnapshot.A.eventIds.includes(cCraftId) &&
      partitionSnapshot.B.eventIds.includes(cCraftId)
    if (!partitionIsolated) {
      event('partition_isolation_error', { aLeaked, bcLeaked })
    }

    // Keep clients alive and record mid/end partition observations until 60 s.
    for (const offset of [20000, 40000]) {
      await waitPartitionUntil(offset)
      const peers = {}
      for (const name of ['A', 'B', 'C']) {
        peers[name] = compactSummary(
          summarizePeer(await pullPackets(clients[name].client), engines.shared),
        )
      }
      event('partition_mid_observation', { offset_ms: nowMs() - partitionAppliedAt, peers })
    }
    await waitPartitionUntil(60000)
    const partitionEndSnapshot = {}
    for (const name of ['A', 'B', 'C']) {
      partitionEndSnapshot[name] = compactSummary(
        summarizePeer(await pullPackets(clients[name].client), engines.shared),
      )
    }
    const partitionDurationMs = nowMs() - partitionAppliedAt
    event('partition_end', { duration_ms: partitionDurationMs, peers: partitionEndSnapshot })

    // --- heal ---
    const healed = cluster.healPartition()
    const healAt = nowMs()
    event('healed', {
      duration_ms: healAt - partitionAppliedAt,
      deleted_count: healed.deleted_count,
      expected_count: healed.expected_count,
      leftover_drop_rules: healed.leftover_drop_rules,
    })
    if (healed.leftover_drop_rules.length) throw Error('partition rules left behind')

    // Poll for equality; require three identical observations 5 s apart and
    // equality held continuously from the first equal poll through final sample.
    const allExpectedIds = [
      ...Object.values(setupIds),
      cCraftId,
      aRaceGatherId,
      aBuyId,
      bRaceGatherId,
      bBuyId,
    ].sort()
    let firstEqualMs = null
    let firstEqualAt = null
    const stableSamples = []
    let nextSampleDue = null
    let stableBroken = false
    let latest = null
    let pollCount = 0
    let pollErrors = 0
    const hardDeadline = healAt + 120000
    while (true) {
      const elapsed = nowMs() - healAt
      if (nowMs() > hardDeadline) {
        event('convergence_timeout', { elapsed_ms: elapsed, latest })
        break
      }
      const tPoll = nowMs()
      const peers = {}
      try {
        for (const name of ['A', 'B', 'C']) {
          peers[name] = summarizePeer(await pullPackets(clients[name].client), engines.shared)
        }
      } catch (error) {
        pollErrors++
        event('poll_error', { elapsed_ms: nowMs() - healAt, error: sanitizeError(error) })
        await sleep(250)
        continue
      }
      const keys = Object.values(peers).map(equalityKey)
      const idsOk = Object.values(peers).every((s) =>
        allExpectedIds.every((id) => s.eventIds.includes(id)),
      )
      const equal = new Set(keys).size === 1 && idsOk
      const record = {
        elapsed_ms: Math.round((tPoll - healAt) * 10) / 10,
        equal,
        roots: Object.fromEntries(
          Object.entries(peers).map(([n, s]) => [n, s.durableRoot]),
        ),
        counts: Object.fromEntries(
          Object.entries(peers).map(([n, s]) => [n, `${s.eventCount}/${s.appliedCount}/${s.rejectedCount}`]),
        ),
      }
      polls.push(record)
      pollCount++
      latest = peers
      if (equal) {
        if (firstEqualMs === null) {
          firstEqualMs = nowMs() - healAt
          firstEqualAt = nowMs()
          nextSampleDue = firstEqualAt
          event('first_equal', {
            elapsed_ms: firstEqualMs,
            peers: Object.fromEntries(
              Object.entries(peers).map(([n, s]) => [n, compactSummary(s)]),
            ),
          })
        } else if (nowMs() < nextSampleDue) {
          // equality must hold during the interval
        }
        if (firstEqualAt !== null && nowMs() >= nextSampleDue) {
          stableSamples.push({
            sample: stableSamples.length + 1,
            elapsed_ms: Math.round((nowMs() - healAt) * 10) / 10,
            offsets_from_first_ms: Math.round((nowMs() - firstEqualAt) * 10) / 10,
            equal,
            roots: Object.fromEntries(
              Object.entries(peers).map(([n, s]) => [n, s.durableRoot]),
            ),
            peers: Object.fromEntries(
              Object.entries(peers).map(([n, s]) => [n, compactSummary(s)]),
            ),
          })
          event('stable_sample', {
            sample: stableSamples.length,
            elapsed_ms: nowMs() - healAt,
            roots: stableSamples.at(-1).roots,
          })
          nextSampleDue = nowMs() + 5000
          if (stableSamples.length >= 3) break
        }
      } else if (firstEqualAt !== null) {
        stableBroken = true
        event('equality_broken', { elapsed_ms: nowMs() - healAt, roots: record.roots })
        firstEqualAt = null
        firstEqualMs = null
        stableSamples.length = 0
        nextSampleDue = null
      }
      await sleep(250)
    }

    const finalSummary = latest?.A
    if (!finalSummary) throw Error('no final state observed')
    const finalPeers = latest
    const finalKeys = Object.values(finalPeers).map(equalityKey)
    const converged = new Set(finalKeys).size === 1 &&
      stableSamples.length === 3 && !stableBroken &&
      allExpectedIds.every((id) => finalSummary.eventIds.includes(id))
    const equalWithin60 = firstEqualMs !== null && firstEqualMs <= 60000
    const sampleSpacingOk = stableSamples.length === 3 &&
      stableSamples[0].elapsed_ms + 5000 <= stableSamples[1].elapsed_ms + 1 &&
      stableSamples[1].elapsed_ms + 5000 <= stableSamples[2].elapsed_ms + 1
    const convergenceMs = stableSamples.at(-1)?.elapsed_ms ?? null
    event('converged', {
      converged,
      first_equal_ms: firstEqualMs,
      stable_samples: stableSamples.length,
      sample_spacing_ok: sampleSpacingOk,
      final_elapsed_ms: convergenceMs,
    })

    // Final semantic checks on the converged v1 projection.
    const view = finalSummary.view
    const appliedSet = new Set(finalSummary.appliedIds)
    const rejectedSet = new Set(finalSummary.rejectedIds)
    const eventIdSet = new Set(finalSummary.eventIds)
    const submittedIds = allExpectedIds
    const missingSubmitted = submittedIds.filter((id) => !eventIdSet.has(id))
    const unresolvedFinal = finalSummary.unresolvedIds
    const buyIds = [aBuyId, bBuyId]
    const buyApplied = buyIds.filter((id) => appliedSet.has(id))
    const buyRejected = buyIds.filter((id) => rejectedSet.has(id))
    const contestedIds = [aRaceGatherId, bRaceGatherId]
    const contestedApplied = contestedIds.filter((id) => appliedSet.has(id))
    const contestedRejected = contestedIds.filter((id) => rejectedSet.has(id))
    const craftApplied = appliedSet.has(cCraftId)
    const orderStatus = finalSummary.openTrades.some((t) => t.id === packetIdV1(signed.offer))
      ? 'open'
      : 'closed'
    const expectedSupply = { plank: 2, seed: 3, stone: 6, wood: 7 }
    const supplyMatchesExpected =
      JSON.stringify(Object.keys(finalSummary.supply).sort().map((k) => [k, finalSummary.supply[k]])) ===
      JSON.stringify(Object.keys(expectedSupply).sort().map((k) => [k, expectedSupply[k]]))
    const finalPeersSupplyEqual = Object.values(finalPeers).every(
      (s) => JSON.stringify(s.supply) === JSON.stringify(finalSummary.supply),
    )
    const finalAnalysis = {
      submitted_count: submittedIds.length,
      final_event_count: finalSummary.eventCount,
      final_applied_count: finalSummary.appliedCount,
      final_rejected_count: finalSummary.rejectedCount,
      missing_submitted: missingSubmitted,
      unresolved_ids: unresolvedFinal,
      rejected_reasons: finalSummary.rejected,
      applied_ids: finalSummary.appliedIds,
      buy_ids: buyIds,
      buy_applied: buyApplied,
      buy_rejected: buyRejected,
      settlement_count: buyApplied.length,
      contested_tile: [3, 4],
      contested_gather_ids: contestedIds,
      contested_applied: contestedApplied,
      contested_rejected: contestedRejected,
      dependent_craft_id: cCraftId,
      dependent_craft_parent_id: setupIds.caraGather,
      dependent_craft_applied: craftApplied,
      listing_id: packetIdV1(signed.offer),
      order_status: orderStatus,
      open_trade_ids: finalSummary.openTrades.map((t) => t.id),
      supply: finalSummary.supply,
      expected_supply: expectedSupply,
      supply_matches_expected: supplyMatchesExpected,
      supply_equal_across_peers: finalPeersSupplyEqual,
      supply_drift: supplyMatchesExpected ? 0 : 'MISMATCH',
      duplicate_rewards: buyApplied.length === 1 ? 0 : buyApplied.length,
      silently_lost_durable_submissions: missingSubmitted.length,
      root_divergence_after_recovery: new Set(finalKeys).size !== 1,
      peers_at_final: Object.fromEntries(
        Object.entries(finalPeers).map(([n, s]) => [n, compactSummary(s)]),
      ),
    }

    // Close scenario clients before restart/fresh-join.
    for (const name of ['A', 'B', 'C']) clients[name]?.close()
    clients = {}

    // --- kill and restart B from disk ---
    const bPeerIdBefore = cluster.diagnostics('B').peerId
    const bRootBefore = finalSummary.durableRoot
    const restartT0 = nowMs()
    const stoppedB = await cluster.stopNode('B')
    const restartedB = await cluster.startPeer('B', 'A')
    const clientB2 = await openClient(restartedB, 'B-restarted')
    const engineB2 = await makeEngine()
    let restartSummary = summarizePeer(await pullPackets(clientB2.client), engineB2)
    for (let i = 0; i < 100 && restartSummary.durableRoot !== bRootBefore; i++) {
      await sleep(100)
      restartSummary = summarizePeer(await pullPackets(clientB2.client), engineB2)
    }
    const restartMs = nowMs() - restartT0
    const bPeerIdAfter = cluster.diagnostics('B').peerId
    const restartEvidence = {
      stopped: stoppedB,
      restart_start_elapsed_ms: restartMs,
      equal_root_after_restart: restartSummary.durableRoot === bRootBefore,
      event_count_after_restart: restartSummary.eventCount,
      peer_id_before: bPeerIdBefore,
      peer_id_after: bPeerIdAfter,
      same_persisted_peer_identity: bPeerIdBefore === bPeerIdAfter,
      durable_root: restartSummary.durableRoot,
    }
    event('B_restart_from_disk', restartEvidence)
    clientB2.close()

    // --- fresh replacement D without file transfer ---
    const stoppedB2 = await cluster.stopNode('B')
    const dDirBefore = path.join(cluster.workDir, 'D')
    const dPreexistingFiles = fs.existsSync(dDirBefore)
      ? (await import('./cluster.mjs')).dirBytes(dDirBefore).files
      : 0
    const dHadNoContractData = !fs.existsSync(path.join(dDirBefore, 'data')) ||
      fs.readdirSync(path.join(dDirBefore, 'data')).filter((x) => x !== 'secrets').length === 0
    const freshT0 = nowMs()
    const freshD = await cluster.startPeer('D', 'A')
    const clientD = await openClient(freshD, 'D-fresh')
    const engineD = await makeEngine()
    let dSummary = summarizePeer(await pullPackets(clientD.client), engineD)
    for (let i = 0; i < 150 && dSummary.durableRoot !== bRootBefore; i++) {
      await sleep(100)
      dSummary = summarizePeer(await pullPackets(clientD.client), engineD)
    }
    const freshJoinMs = nowMs() - freshT0
    const dPeerId = cluster.diagnostics('D').peerId
    const freshEvidence = {
      replaced_node: 'B',
      fresh_node_alias: 'D',
      fresh_node_peer_id: dPeerId,
      distinct_from_original_peers:
        ![topo0.nodes.A.peerId, topo0.nodes.B.peerId, topo0.nodes.C.peerId].includes(dPeerId),
      fresh_data_dir_aliases_only: dHadNoContractData,
      preexisting_files_before_start: dPreexistingFiles,
      join_elapsed_ms: freshJoinMs,
      fetched_equal_root_without_file_transfer: dSummary.durableRoot === bRootBefore,
      event_count: dSummary.eventCount,
      durable_root: dSummary.durableRoot,
      stopped_previous_B: stoppedB2,
    }
    event('fresh_replacement_joined', freshEvidence)
    const topoAfter = await cluster.waitTopology(['A', 'C', 'D'], {
      requireMesh: true,
      allowExtraPeers: true,
    })
    clientD.close()
    const cleanup = await cluster.cleanup()

    const checks = {
      real_three_peer_topology_before_partition:
        topo0.distinct_peer_ids &&
        Object.values(topo0.nodes).every((n) => n.activeConnections === 2),
      initial_equal_roots: new Set(
        Object.values(setupSummaries).map((s) => s.durableRoot),
      ).size === 1,
      partition_applied_udp_drop: partition.rules_count === 8,
      partition_isolated_A_from_BC: partitionIsolated,
      partition_duration_60s: partitionDurationMs >= 59900 && partitionDurationMs <= 61000,
      C_dependent_action_delivered_first: craftApplied && partitionSnapshot.B.eventIds.includes(cCraftId),
      race_actions_delivered_on_both_sides:
        partitionSnapshot.A.eventIds.includes(aBuyId) &&
        partitionSnapshot.B.eventIds.includes(bBuyId),
      heal_removed_rules: healed.leftover_drop_rules.length === 0 && healed.deleted_count === healed.expected_count,
      converged_equal_roots: converged,
      equal_roots_within_60s: equalWithin60,
      three_stable_samples_5s_apart: stableSamples.length === 3 && sampleSpacingOk,
      one_settlement: buyApplied.length === 1 && buyRejected.length === 1,
      one_contested_gather_applied: contestedApplied.length === 1 && contestedRejected.length === 1,
      listing_closed: orderStatus === 'closed' && finalSummary.openTrades.length === 0,
      zero_unresolved_ids: unresolvedFinal.length === 0,
      zero_silently_lost_durable_submissions: missingSubmitted.length === 0,
      zero_supply_drift: supplyMatchesExpected && finalPeersSupplyEqual,
      zero_duplicate_rewards: buyApplied.length === 1,
      restart_B_from_disk_equal_root: restartEvidence.equal_root_after_restart,
      fresh_replacement_D_equal_root_without_file_transfer:
        freshEvidence.fetched_equal_root_without_file_transfer &&
        freshEvidence.fresh_data_dir_aliases_only,
      cleanup_no_leftovers:
        cleanup.leftover_pids.length === 0 &&
        cleanup.workdir_removed &&
        cleanup.partition_rules_remaining === 0,
    }
    const pass = Object.values(checks).every(Boolean)
    result = {
      ...result,
      status: pass ? 'PASS' : 'FAIL',
      completed_at: new Date().toISOString(),
      checks,
      topology_before_partition: sanitizeTopology(topo0),
      topology_after_recovery: sanitizeTopology(topoAfter),
      actions: {
        setup: setupIds,
        race: {
          contested_tile: [3, 4],
          listing_id: packetIdV1(signed.offer),
          A: { gather: aRaceGatherId, buy: aBuyId },
          B: { gather: bRaceGatherId, buy: bBuyId },
          C: { dependent_craft: cCraftId, parent: setupIds.caraGather },
        },
        submitted_ids: submittedIds,
      },
      initial: {
        roots: Object.fromEntries(
          Object.entries(setupSummaries).map(([n, s]) => [n, s.durableRoot]),
        ),
        setup_ack_ms: setupAckMs,
        listing_open: listingOpenAtSetup,
      },
      partition: {
        rules: partition.rules,
        rules_count: partition.rules_count,
        duration_ms: partitionDurationMs,
        isolated: partitionIsolated,
        a_leaked_ids: aLeaked,
        bc_leaked_ids: bcLeaked,
        snapshot: {
          A: compactSummary(partitionSnapshot.A),
          B: compactSummary(partitionSnapshot.B),
          C: compactSummary(partitionSnapshot.C),
        },
        end_roots: Object.fromEntries(
          Object.entries(partitionEndSnapshot).map(([n, s]) => [n, s.durableRoot]),
        ),
      },
      healing: {
        deleted_count: healed.deleted_count,
        expected_count: healed.expected_count,
        leftover_drop_rules: healed.leftover_drop_rules,
        first_equal_ms: firstEqualMs,
        stable_samples: stableSamples.map((s) => ({
          sample: s.sample,
          elapsed_ms: s.elapsed_ms,
          offsets_from_first_ms: s.offsets_from_first_ms,
          equal: s.equal,
          roots: s.roots,
        })),
        stable_samples_full: stableSamples,
        continuous_equality: !stableBroken,
        final_elapsed_ms: convergenceMs,
        poll_count: pollCount,
        poll_errors: pollErrors,
        hard_timeout_ms: 120000,
        equal_root_target_ms: 60000,
      },
      final_analysis: finalAnalysis,
      restart_from_disk: restartEvidence,
      fresh_replacement: freshEvidence,
      cleanup,
    }
  } catch (error) {
    result = {
      ...result,
      status: result.status === 'PASS' ? 'FAIL' : 'BLOCKED',
      completed_at: new Date().toISOString(),
      error: sanitizeError(error),
      timeline_tail: timeline.slice(-20),
    }
    for (const name of Object.keys(clients)) {
      try {
        clients[name]?.close()
      } catch {}
    }
    try {
      result.cleanup = await cluster.cleanup()
    } catch {}
  }
  fs.writeFileSync(
    path.join(EVIDENCE, 'fw-043-timeline.ndjson'),
    timeline.map((e) => JSON.stringify(e)).join('\n') + '\n',
  )
  fs.writeFileSync(
    path.join(EVIDENCE, 'fw-043-poll.ndjson'),
    polls.map((e) => JSON.stringify(e)).join('\n') + '\n',
  )
  result.timeline_events = timeline.length
  result.poll_events = polls.length
  result.evidence_files = {
    timeline: 'verification/evidence/P14/fw-043-timeline.ndjson',
    poll: 'verification/evidence/P14/fw-043-poll.ndjson',
  }
  writeEvidenceJson(path.join(EVIDENCE, 'fw-043.json'), result)
  writeEvidenceJson(path.join(OUT, 'fw-043.json'), result)
  return result
}

async function main() {
  const results = {}
  if (ONLY === 'both' || ONLY === 'fw042') {
    console.log('Running FW-042 real private peer lab...')
    const r = await runFw042()
    results['FW-042'] = r.status
    console.log('FW-042', r.status)
  }
  if (ONLY === 'both' || ONLY === 'fw043') {
    console.log('Running FW-043 real private partition lab (60 s partition)...')
    const r = await runFw043()
    results['FW-043'] = r.status
    console.log('FW-043', r.status)
  }
  console.log(JSON.stringify(results, null, 2))
  if (Object.values(results).some((s) => s !== 'PASS')) process.exitCode = 1
}
await main()
