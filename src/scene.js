import * as T from 'three'
import { Batch, clear, plant, structure, traveller, random } from './art.js'
const R = 72,
  N = 145,
  TAU = Math.PI * 2
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))
const $ = (id) => document.getElementById(id)
const flagColor = 0xe14721
export function createScene(canvas, engine, change) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(48, 1, 0.055, 140)
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.shadowMap.type = T.PCFShadowMap
  const hero = traveller()
  scene.add(hero)
  const sky = new T.Mesh(
    new T.SphereGeometry(88, 32, 16),
    new T.ShaderMaterial({
      side: T.DoubleSide,
      depthTest: false,
      depthWrite: false,
      vertexShader: `varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 v;void main(){vec3 d=normalize(v);
 vec3 a=mix(vec3(.96,.88,.68),vec3(.28,.71,.89),smoothstep(-.05,.235,d.y));
 float s=max(0.,dot(d,normalize(vec3(-.73,.26,-1.))));
 gl_FragColor=vec4(a+vec3(.6,.41,.18)*pow(s,32.)+vec3(.7)*smoothstep(.998,.999,s),1.);}`,
    }),
  )
  scene.background = new T.Color(0x8ed8f3)
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)
  scene.fog = new T.FogExp2(0xe6e9d9, 0.022)
  const light = new T.DirectionalLight(0xffedc2, 2.15)
  light.castShadow = true
  light.shadow.mapSize.set(1024, 1024)
  Object.assign(light.shadow.camera, {
    left: -13,
    right: 13,
    top: 13,
    bottom: -13,
    near: 0.2,
    far: 66,
  })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.bias = -0.00045
  light.shadow.normalBias = 0.021
  light.shadow.radius = 2
  scene.add(
    light,
    light.target,
    new T.HemisphereLight(0xfffaff, 0xc4d7db, 1.67),
  )
  const sea = new T.Mesh(
    new T.PlaneGeometry(195, 195),
    new T.MeshStandardMaterial({
      color: 0x2dbac1,
      roughness: 0.33,
      flatShading: true,
    }),
  )
  sea.rotation.x = -Math.PI / 2
  sea.receiveShadow = true
  scene.add(sea)
  const clouds = new T.Group(),
    nature = new T.Group(),
    village = new T.Group(),
    sparkles = new T.Group()
  scene.add(clouds, nature, village, sparkles)
  const cc = new Batch()
  for (let i = 0; i < 27; i++) {
    const a = i * 2.4,
      h = 7 + random(i, 45) * 9
    for (let j = -2; j <= 2; j++)
      cc.put(
        'rock',
        0xfffbef,
        Math.cos(a) * 48 + j * 2,
        h + random(j, i) * 1.2,
        Math.sin(a) * 48,
        5 + random(i, j) * 4,
        1 + random(j, i) * 1.7,
        3,
        0,
        0,
        0,
        'glow',
      )
  }
  cc.add(clouds, false)
  const cursor = new T.Group()
  scene.add(cursor)
  const mark = new T.Mesh(
    new T.RingGeometry(0.42, 0.46, 32),
    new T.MeshBasicMaterial({
      color: 0xfff1a1,
      side: T.DoubleSide,
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    }),
  )
  mark.rotation.x = -Math.PI / 2
  mark.renderOrder = 5
  cursor.add(mark)
  const arrow = new T.Mesh(
    new T.OctahedronGeometry(0.083),
    new T.MeshBasicMaterial({
      color: 0xffde6d,
      depthTest: false,
      transparent: true,
    }),
  )
  arrow.scale.y = 1.5
  arrow.renderOrder = 6
  cursor.add(arrow)
  let grid,
    world,
    land,
    cleared = new Set(),
    topo,
    cacheKey,
    worldId,
    peers = {},
    others = {},
    names = {},
    peerSeen = new Map(),
    home,
    pk,
    turn = 0.42,
    tilt = 0.205,
    dist = 6.2,
    keys = {},
    path = null,
    dir = 0,
    target = [0, 7],
    manual = false,
    pace = 0,
    lift = 0,
    vy = 0
  const pos = hero.position,
    stick = { x: 0, z: 0 }
  const bounds = (v) => clamp(Math.round(v), -R, R)
  const at = (x, z) => grid[(bounds(z) + R) * N + bounds(x) + R]
  const height = (x, z) => at(x, z)[0] / 8
  const floor = (x, z) => {
    const i = Math.floor(x),
      j = Math.floor(z),
      a = x - i,
      b = z - j
    const h =
      (1 - a) * ((1 - b) * height(i, j) + b * height(i, j + 1)) +
      a * ((1 - b) * height(i + 1, j) + b * height(i + 1, j + 1))
    return Math.max(
      world.buildings[[bounds(x), bounds(z)]]?.kind === 'bridge'
        ? 0.205
        : -0.23,
      h,
    )
  }
  function buildTerrain() {
    if (land) {
      scene.remove(land)
      land.geometry.dispose()
      land.material.dispose()
    }
    const geo = new T.BufferGeometry(),
      coords = [],
      colors = [],
      idx = []
    const map = document.createElement('canvas')
    map.width = map.height = N
    topo = map
    const c = map.getContext('2d')
    for (let z = -R; z <= R; z++)
      for (let x = -R; x <= R; x++) {
        const [h, k] = at(x, z),
          v = (z + R) * N + x + R
        coords.push(x, h / 8, z)
        const palette =
          h < -3
            ? 0x218f9c
            : h <= 0
              ? 0x58d1c0
              : h < 4
                ? 0xedd590
                : h > 68
                  ? 0xf1f3ee
                  : h > 44
                    ? 0x949a91
                    : h > 28
                      ? 0x719e5e
                      : 0x9abc4e
        const col = new T.Color(palette).offsetHSL(
          (random(x, z) - 0.5) * 0.028,
          0,
          (random(z, x, 3) - 0.5) * 0.068,
        )
        colors.push(col.r, col.g, col.b)
        if (x < R && z < R) idx.push(v, v + N, v + 1, v + 1, v + N, v + N + 1)
        c.fillStyle =
          k === 1 || k === 5
            ? '#3f8860'
            : k === 4
              ? '#9969db'
              : k === 2
                ? '#92988c'
                : '#' + col.getHexString()
        c.fillRect(x + R, z + R, 1, 1)
      }
    geo.setAttribute('position', new T.Float32BufferAttribute(coords, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setIndex(idx)
    land = new T.Mesh(
      geo,
      new T.MeshStandardMaterial({
        vertexColors: true,
        flatShading: true,
        roughness: 1,
      }),
    )
    land.receiveShadow = true
    scene.add(land)
  }
  let center = [0, 8],
    proxies = []
  function populate() {
    clear(nature)
    clear(sparkles)
    proxies = []
    const b = new Batch(),
      ground = new Batch(),
      water = new Batch(),
      distant = new Batch()
    center = [pos.x, pos.z]
    for (let z = -R; z <= R; z++)
      for (let x = -R; x <= R; x++) {
        const distance = (pos.x - x) ** 2 + (pos.z - z) ** 2
        if (distance > 2450) continue
        const y = height(x, z),
          k = at(x, z)[1],
          r = random(x, z)
        if (distance > 270) {
          if ((k === 1 || k === 5) && !cleared.has([x, z].toString()))
            distant.put(
              'cone',
              k === 1 ? 0x247462 : 0x74a947,
              x,
              y + 0.65,
              z,
              1.44,
              1.9,
              1.44,
            )
          continue
        }
        if (y <= 0) {
          if (r < 0.21)
            water.put(
              'box',
              r < 0.07 ? 0xf2ffed : 0x86dfd6,
              x,
              0.027,
              z,
              0.19 + random(z, x) * 0.73,
              0.008,
              0.018,
              0,
              0,
              0,
              'glow',
            )
          continue
        }
        if (k && !cleared.has([x, z].toString())) {
          const scale = 0.8 + 0.41 * random(z, x)
          plant(b, k, x, y - 0.025, z, scale)
          const high = [0, 2.1, 0.46, 0.64, 0.81, 1.64][k] * scale
          proxies.push([
            x,
            z,
            new T.Box3(
              new T.Vector3(x - 0.35, y, z - 0.35),
              new T.Vector3(x + 0.35, y + high, z + 0.35),
            ),
          ])
        }
        if (
          y > 0.4 &&
          y < 4 &&
          r < 0.69 &&
          !world.buildings[[x, z]] &&
          Math.hypot(x - pos.x, z - pos.z) < 23
        ) {
          const a = x + random(x, z, 6) * 0.64 - 0.32,
            d = z + random(z, x, 9) * 0.64 - 0.32,
            h = floor(a, d)
          for (let j = -1; j <= 1; j++)
            ground.put(
              'cone',
              j == 0 ? 0x619538 : 0x83ae38,
              a + j * 0.067,
              h + 0.053,
              d + j * 0.033,
              0.071,
              0.19 + r * 0.095,
              0.078,
              0,
              -0.39 * j,
            )
          if (r < 0.15)
            ground.put(
              'rock',
              r < 0.046 ? 0xff9c25 : 0xfff6cc,
              a,
              h + 0.183,
              d,
              0.103,
              0.082,
              0.11,
            )
        }
      }
    b.add(nature)
    distant.add(nature, false)
    ground.add(nature, false)
    water.add(sparkles, false)
  }
  function houses(designs) {
    clear(village)
    const b = new Batch()
    for (const v of Object.values(world.buildings))
      structure(b, v, Math.max(0, height(v.x, v.z)), designs)
    const banner = (x, z, color) => {
      const y = Math.max(0, height(x, z))
      b.put('round', 0x77442c, x, y + 0.65, z, 0.041, 1.38, 0.041)
      b.put('box', color, x + 0.195, y + 1.17, z, 0.39, 0.24, 0.04)
    }
    if (home) banner(...home, flagColor)
    for (const key of Object.keys(world.notes))
      banner(...key.split(',').map(Number), 0xffefb4)
    b.add(village)
  }
  function set(view, id, me, where) {
    const w = view.game.realms[id],
      reseed = id !== worldId || world?.seed !== w.seed
    if (id !== worldId) peerSeen.clear()
    world = w
    worldId = id
    names = view.game.players
    peers = view.visitors
    pk = me
    home = view.game.players[me]?.homes[id]
    if (reseed) {
      grid = engine('grid', { seed: w.seed })
      buildTerrain()
      const [x, z] =
        Array.isArray(where) &&
        where.length === 2 &&
        where.every((n) => Number.isFinite(n) && Math.abs(n) <= R)
          ? where
          : [0, 8]
      pos.set(x, floor(x, z), z)
      target = [bounds(x), bounds(z - 1)]
      path = null
      manual = false
      vy = lift = dir = 0
    }
    const k = JSON.stringify([w.cleared, w.buildings, w.notes, home])
    if (k !== cacheKey || reseed) {
      cleared = new Set(w.cleared)
      renderer.shadowMap.needsUpdate = true
      populate()
      houses(view.game.designs)
      cacheKey = k
    }
  }
  function resize() {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(
      Math.min(
        1.6,
        devicePixelRatio,
        Math.sqrt(2100000 / (innerWidth * innerHeight)),
      ),
    )
    renderer.setSize(innerWidth, innerHeight, false)
  }
  resize()
  window.addEventListener('resize', resize)
  const ray = new T.Raycaster(),
    ndc = new T.Vector2()
  let drag = null
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, len: 0, id: e.pointerId }
  })
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y
    drag.len += Math.abs(x) + Math.abs(y)
    drag.x = e.clientX
    drag.y = e.clientY
    turn -= x * 0.006
    tilt = clamp(tilt + y * 0.005, 0.14, 1.25)
  })
  canvas.addEventListener('pointerup', (e) => {
    if (drag?.id !== e.pointerId) return
    if (drag.len < 7) {
      ndc.set(
        (e.clientX / innerWidth) * 2 - 1,
        1 - (e.clientY / innerHeight) * 2,
      )
      ray.setFromCamera(ndc, camera)
      const hit = ray.intersectObjects([land, sea])[0]?.point
      if (hit) {
        let nearest = ray.ray.origin.distanceTo(hit)
        target = [bounds(hit.x), bounds(hit.z)]
        const point = new T.Vector3()
        for (const [x, z, box] of proxies) {
          if (ray.ray.intersectBox(box, point)) {
            const d = point.distanceTo(ray.ray.origin)
            if (d < nearest) {
              target = [x, z]
              nearest = d
            }
          }
        }
        for (const b of Object.values(world.buildings)) {
          const y = Math.max(0, height(b.x, b.z)),
            h =
              { bridge: 0.18, path: 0.09, farm: 0.38, hall: 2.3 }[b.kind] ||
              1.28
          const box = new T.Box3(
            new T.Vector3(b.x - 0.43, y, b.z - 0.43),
            new T.Vector3(b.x + 0.43, y + h, b.z + 0.43),
          )
          if (ray.ray.intersectBox(box, point)) {
            const d = point.distanceTo(ray.ray.origin)
            if (d < nearest) {
              target = [b.x, b.z]
              nearest = d
            }
          }
        }
        path =
          Math.hypot(pos.x - target[0], pos.z - target[1]) > 2.1 ? target : null
        manual = true
        dir = Math.atan2(pos.x - target[0], pos.z - target[1])
        change()
      }
    }
    drag = null
  })
  canvas.addEventListener('pointercancel', () => (drag = null))
  canvas.addEventListener(
    'wheel',
    (e) => {
      dist = clamp(dist + 0.004 * e.deltaY, 3.2, 13)
    },
    { passive: true },
  )
  const moveKey = (e) => {
    if (!e.repeat && e.code === 'Space' && lift <= 0) vy = 4.3
    keys[e.code] = true
  }
  window.addEventListener('keyup', (e) => delete keys[e.code])
  const stop = () => {
    keys = {}
    path = null
    stick.x = stick.z = 0
  }
  window.addEventListener('blur', stop)
  function walk(dt, t) {
    let u = +!!keys.KeyD - +!!keys.KeyA + stick.x,
      v = +!!keys.KeyS - +!!keys.KeyW + stick.z
    turn += dt * 1.9 * (+!!keys.ArrowLeft - +!!keys.ArrowRight)
    v += +!!keys.ArrowDown - +!!keys.ArrowUp
    let dx = u * Math.cos(turn) + v * Math.sin(turn),
      dz = v * Math.cos(turn) - u * Math.sin(turn)
    if (u || v) {
      path = null
      manual = false
    }
    if (path) {
      dx = path[0] - pos.x
      dz = path[1] - pos.z
      if (Math.hypot(dx, dz) < 1.06) {
        dx = dz = 0
        path = null
      }
    }
    const r = Math.hypot(dx, dz)
    const wet = floor(pos.x, pos.z) < 0
    if (r > 0.01) {
      renderer.shadowMap.needsUpdate = true
      const speed = wet ? 1.5 : keys.ShiftLeft || keys.ShiftRight ? 5.1 : 2.86
      pos.x = clamp(pos.x + (dx / r) * speed * dt, -R + 0.1, R - 0.1)
      pos.z = clamp(pos.z + (dz / r) * speed * dt, -R + 0.1, R - 0.1)
      dir = Math.atan2(-dx, -dz)
      pace += dt * speed * 4
      if (!manual)
        target = [bounds(pos.x - Math.sin(dir)), bounds(pos.z - Math.cos(dir))]
    }
    vy -= 11 * dt
    lift = Math.max(0, lift + vy * dt)
    if (!lift) vy = 0
    pos.y = floor(pos.x, pos.z) + lift + (wet ? 0.04 * Math.sin(t * 5) : 0)
    hero.rotation.y = dir
    if (lift > 0) renderer.shadowMap.needsUpdate = true
    hero.userData.walk(pace, r > 0.01 ? 1 : 0)
    const [x, z] = target
    cursor.position.set(x, Math.max(0, height(x, z)) + 0.058, z)
    arrow.position.y =
      (world.buildings[target]
        ? 1.8
        : cleared.has(String(target))
          ? 0.22
          : [0.22, 2.33, 0.68, 0.86, 1.04, 1.94][at(x, z)[1]]) +
      0.06 * Math.sin(t * 3)
    arrow.rotation.y = t * 2.3
    const hdist = dist * Math.cos(tilt),
      lookY = pos.y + 0.77 + 0.035 * dist
    const cx = pos.x + Math.sin(turn) * hdist,
      cz = pos.z + Math.cos(turn) * hdist
    camera.position.set(
      cx,
      Math.max(lookY + dist * Math.sin(tilt), floor(cx, cz) + 0.59),
      cz,
    )
    camera.lookAt(pos.x, lookY, pos.z)
    sky.position.copy(camera)
    light.position.set(pos.x - 10, 18 + pos.y, pos.z + 8)
    light.target.position.set(pos.x, pos.y, pos.z)
    clouds.rotation.y = t * 0.003
    clouds.position.set(pos.x, 0, pos.z)
    sparkles.position.x = 0.21 * Math.sin(t * 1.3)
  }
  function drawMap(canvas, big = false) {
    const c = canvas.getContext('2d'),
      s = canvas.width,
      unit = s / (big ? N : 38)
    c.fillStyle = '#288d99'
    c.fillRect(0, 0, s, s)
    c.save()
    c.translate(s / 2, s / 2)
    c.scale(unit, unit)
    if (!big) c.translate(-pos.x, -pos.z)
    c.imageSmoothingEnabled = false
    c.drawImage(topo, -R - 0.5, -R - 0.5)
    for (const key of cleared) {
      const [x, z] = key.split(',')
      c.fillStyle = '#a4b766'
      c.fillRect(x - 0.5, z - 0.5, 1, 1)
    }
    for (const b of Object.values(world.buildings)) {
      if (b.kind === 'hall') {
        c.strokeStyle = '#fff2b1'
        c.lineWidth = 0.27
        c.strokeRect(b.x - 4.5, b.z - 4.5, 9, 9)
      }
      c.fillStyle = b.kind === 'portal' ? '#4120d9' : '#963923'
      c.fillRect(b.x - 0.68, b.z - 0.68, 1.36, 1.36)
    }
    for (const key of Object.keys(world.notes)) {
      const [x, z] = key.split(',').map(Number)
      c.fillStyle = '#fff6dd'
      c.fillRect(x - 0.5, z - 0.5, 1, 1)
    }
    if (home) {
      c.fillStyle = '#fa5021'
      c.beginPath()
      c.arc(...home, big ? 2 : 1, 0, TAU)
      c.fill()
      c.strokeStyle = 'white'
      c.lineWidth = 0.28
      c.stroke()
    }
    for (const [key, o] of Object.entries(others)) {
      c.fillStyle = '#58f8ff'
      c.strokeStyle = '#17373c'
      c.lineWidth = big ? 0.45 : 0.28
      c.beginPath()
      c.arc(o.position.x, o.position.z, big ? 1.8 : 0.83, 0, TAU)
      c.fill()
      c.stroke()
      if (big) {
        const label = (names[key]?.name || 'Scout ' + key.slice(0, 5)).slice(
          0,
          18,
        )
        c.font = '600 3.1px system-ui, sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'bottom'
        c.lineWidth = 0.9
        c.strokeStyle = 'rgba(23,55,60,.9)'
        c.strokeText(label, o.position.x, o.position.z - 2.5)
        c.fillStyle = '#eaffff'
        c.fillText(label, o.position.x, o.position.z - 2.5)
      }
    }
    c.translate(pos.x, pos.z)
    c.rotate(-turn)
    c.scale(big ? 2.8 : 1, big ? 2.8 : 1)
    c.fillStyle = '#fff6cc'
    c.strokeStyle = '#17373c'
    c.lineWidth = 0.37
    c.beginPath()
    c.moveTo(0, -2.5)
    c.lineTo(1.5, 1.5)
    c.lineTo(0, 0.8)
    c.lineTo(-1.5, 1.5)
    c.closePath()
    c.fill()
    c.stroke()
    c.restore()
  }
  // Age samples by local receipt so clock skew between browsers cannot hide peers.
  function visiblePeers() {
    const now = Date.now(),
      out = []
    for (const [key, [when, id, a, b, yaw]] of Object.entries(peers)) {
      if (key === pk || worldId !== id) continue
      let seen = peerSeen.get(key)
      if (!seen || seen.when !== when) {
        seen = { when, at: now }
        peerSeen.set(key, seen)
      }
      if (now - seen.at > 15000) continue
      out.push([key, a / 100, b / 100, yaw])
    }
    for (const key of peerSeen.keys())
      if (!Object.hasOwn(peers, key)) peerSeen.delete(key)
    return out
  }
  function displayPeers(dt, t) {
    const active = new Set()
    for (const [key, x, z, yaw] of visiblePeers()) {
      active.add(key)
      if (!others[key]) {
        const m = traveller(true)
        scene.add(m)
        others[key] = m
        m.position.set(x, 0, z)
      }
      const m = others[key],
        d = Math.hypot(x - m.position.x, z - m.position.z)
      m.position.lerp(
        new T.Vector3(x, floor(x, z), z),
        Math.min(1, dt * 4),
      )
      m.rotation.y = (yaw * Math.PI) / 180
      m.userData.walk(t * 12, Math.min(d * 2, 1))
    }
    for (const key of Object.keys(others))
      if (!active.has(key)) {
        const m = others[key]
        scene.remove(m)
        m.traverse((x) => x.material?.dispose())
        delete others[key]
      }
  }
  let last = 0,
    mapTime = 0,
    frame = 0
  function draw(time) {
    if (
      time - frame < 30 &&
      !Object.keys(keys).length &&
      !path &&
      !drag &&
      !lift &&
      !stick.x &&
      !stick.z
    )
      return
    frame = time
    const dt = Math.min(0.095, (time - last) / 1000)
    last = time
    walk(dt, time / 1000)
    displayPeers(dt, time / 1000)
    if (Math.hypot(center[0] - pos.x, center[1] - pos.z) > 6) populate()
    if (time - mapTime > 105) {
      drawMap($('mini'))
      const big = $('big')
      if (big && big.getBoundingClientRect().width) drawMap(big, true)
      change()
      mapTime = time
    }
    renderer.render(scene, camera)
  }
  return {
    set,
    start: () => renderer.setAnimationLoop(draw),
    moveKey,
    stop,
    stick,
    drawMap,
    info: () => ({
      target,
      resource: cleared.has(String(target)) ? 0 : at(...target)[1],
      height: height(...target),
      pos: [pos.x, pos.z],
      dir: Math.round((dir * 180) / Math.PI),
      yaw: Math.round((360 - (T.MathUtils.radToDeg(turn) % 360)) % 360),
      peers: Object.keys(others),
      travelers: visiblePeers().map(([key, x, z]) => [key, x, z]),
      distance: Math.hypot(pos.x - target[0], pos.z - target[1]),
    }),
    goToPeer(key) {
      const peer = visiblePeers().find(([k]) => k === key)
      if (!peer) return false
      target = [bounds(Math.round(peer[1])), bounds(Math.round(peer[2]))]
      manual = true
      path = target
      change()
      return true
    },
    go(x, z) {
      target = [bounds(x), bounds(z)]
      manual = true
      path = target
      change()
    },
    zoom(step) {
      dist = clamp(dist + step, 3.2, 13)
    },
    goHome() {
      if (home) {
        renderer.shadowMap.needsUpdate = true
        pos.set(home[0], 0, home[1])
        stop()
        target = [home[0], bounds(home[1] - 1)]
      }
      return !!home
    },
  }
}
