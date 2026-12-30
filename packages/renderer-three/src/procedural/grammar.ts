// No scene state or network input. All values here describe cosmetic models.
const utf8 = new TextEncoder()

/** FNV-1a with little-endian byte lengths and a final unsigned avalanche. */
export function visualHash(fields: readonly string[]): number {
  let h = 2166136261
  const update = (byte: number) => {
    h = Math.imul(h ^ byte, 16777619)
  }
  for (const field of fields) {
    const bytes = utf8.encode(field)
    for (let i = 0; i < 32; i += 8) update((bytes.length >>> i) & 255)
    for (const byte of bytes) update(byte)
  }
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b)
  return (h ^ (h >>> 16)) >>> 0
}

export const templates = [
  'hall',
  'hut',
  'mill',
  'well',
  'pine',
  'broadleaf',
  'cactus',
  'rock',
  'reed',
]
export const buildings = [
  'hut',
  'hall',
  'farm',
  'grove',
  'bridge',
  'portal',
  'beacon',
  'fence',
  'path',
  'mill',
  'tent',
  'chest',
  'campfire',
  'workbench',
  'furnace',
  'advanced_forge',
  'wall',
  'stone_wall',
  'floor',
  'roof',
  'door',
  'community_hall',
]
export const styles = ['jade', 'sun', 'tide', 'rose', 'flame', 'cairn']
export const wildlife = ['rabbit', 'deer', 'boar', 'guardian']
export type Lod = 0 | 1 | 2
const triangles = {
  box: 12,
  slab: 12,
  bevel: 44,
  wedge: 8,
  hex: 20,
  taper: 20,
  cone: 10,
  rock: 20,
  crystal: 22,
  blade: 4,
}
export type Shape = keyof typeof triangles
type Vector = [number, number, number]
export interface Transform {
  at?: Vector
  scale?: Vector
  rotate?: Vector
  reflect?: 'x' | 'z'
}
type Node = Transform & { id: string; lod?: Lod } & (
    | { op: 'primitive'; shape: Shape; color: string }
    | { op: 'module'; ref: string; tone?: string }
    | { op: 'choose'; choices: { weight: number; ref: string }[] }
    | { op: 'repeat'; count: number; step?: Vector; turn?: Vector; children: Node[] }
    | { op: 'mirror'; axis: 'x' | 'z'; children: Node[] }
    | {
        op: 'if'
        param: 'growth' | 'mature' | 'tone'
        equals: number | boolean | string
        children: Node[]
      }
    | { op: 'group'; children: Node[] }
    | { op: 'empty' | 'socket' }
  )
export interface Catalog {
  schema: string
  style: string
  license: string
  author: string
  palette: Record<string, string>
  variants: Record<string, string[]>
  modules: Record<string, Node[]>
}
interface Part {
  path: string
  shape: Shape
  color: string
  transforms: Transform[]
}
export interface Expansion {
  parts: Part[]
  sockets: { path: string; transforms: Transform[] }[]
}

function check(ok: unknown, path: string): asserts ok {
  if (!ok) throw new Error(`Invalid Strata catalog at ${path}`)
}
function identifier(id: unknown) {
  return (
    typeof id === 'string' &&
    /^[a-z][a-zA-Z0-9_-]{0,39}$/.test(id) &&
    !Object.hasOwn(Object.prototype, id)
  )
}
function fields(obj: unknown, keys: string[], path: string) {
  check(!!obj && typeof obj === 'object' && !Array.isArray(obj), path)
  for (const key of Object.keys(obj)) check(keys.includes(key), `${path}.${key}`)
}
function vector(v: Vector | undefined, min: number, max: number, path: string) {
  if (v === undefined) return
  check(
    Array.isArray(v) &&
      v.length === 3 &&
      v.every(
        (n) =>
          Number.isFinite(n) &&
          n >= min &&
          n <= max &&
          Math.abs(Math.round(n * 1000) - n * 1000) < 1e-8,
      ),
    path,
  )
}
const allowed = {
  primitive: ['shape', 'color'],
  module: ['ref', 'tone'],
  group: ['children'],
  choose: ['choices'],
  repeat: ['count', 'step', 'turn', 'children'],
  mirror: ['children', 'axis'],
  if: ['param', 'equals', 'children'],
  socket: [],
  empty: [],
}

/** Bound the complete expansion including unselected alternatives before baking. */
export function validateCatalog(input: unknown): asserts input is Catalog {
  const catalog = input as Catalog
  fields(
    catalog,
    ['schema', 'style', 'license', 'author', 'palette', 'variants', 'modules'],
    'catalog',
  )
  check(
    catalog.schema === 'freeworld/shape-grammar/1' &&
      catalog.style === 'strata-v1' &&
      catalog.license === 'MIT' &&
      catalog.author === 'FreeWorld',
    'manifest',
  )
  for (const table of [catalog.palette, catalog.variants, catalog.modules]) {
    check(
      table &&
        typeof table === 'object' &&
        !Array.isArray(table) &&
        Object.keys(table).every(identifier),
      'names',
    )
  }
  const { palette, modules, variants } = catalog
  check(
    Object.keys(palette).length <= 16 &&
      Object.values(palette).every((c) => typeof c === 'string' && /^#[a-fA-F0-9]{6}$/.test(c)),
    'palette',
  )
  const hasColor = (c: string) => identifier(c) && Object.hasOwn(palette, c)
  const hasModule = (ref: string) => identifier(ref) && Object.hasOwn(modules, ref)
  const keys = new Set([
    ...templates,
    ...buildings,
    ...styles,
    ...wildlife,
    'unknown',
    'grass',
    'ore',
  ])
  fields(variants, [...keys], 'variants')
  for (const id of keys) {
    const list = variants[id]
    const min = ['hut', 'pine', 'broadleaf', 'rock'].includes(id) ? 3 : 1
    check(
      Array.isArray(list) &&
        list.length >= min &&
        list.length <= 8 &&
        new Set(list).size === list.length &&
        list.every(hasModule),
      id,
    )
  }
  check(Object.keys(modules).length <= 256, 'modules')
  for (const root of Object.keys(modules)) {
    let work = 0
    const costs = [0, 0, 0]
    function visit(
      nodes: Node[],
      path: string,
      stack: string[],
      depth: number,
      copies: number,
      lod: Lod,
    ) {
      check(depth <= 8 && Array.isArray(nodes) && nodes.length > 0 && nodes.length <= 256, path)
      const seen = new Set<string>()
      for (const n of nodes) {
        work += copies
        check(work <= 256 && n && identifier(n.id) && !seen.has(n.id), `${path}/${n?.id}`)
        seen.add(n.id)
        const here = `${path}/${n.id}`
        check(typeof n.op === 'string' && Object.hasOwn(allowed, n.op), here)
        fields(n, ['op', 'id', 'at', 'rotate', 'scale', 'lod', ...allowed[n.op]], here)
        vector(n.at, -8, 8, here)
        vector(n.rotate, -360, 360, here)
        vector(n.scale, 0.005, 8, here)
        check(n.lod === undefined || [0, 1, 2].includes(n.lod), here)
        const visible = Math.min(lod, n.lod ?? 2) as Lod
        const descend = (children: Node[], count = 1) =>
          visit(children, here, stack, depth + 1, copies * count, visible)
        const invoke = (ref: string) => {
          check(hasModule(ref) && !stack.includes(ref), `${here} -> ${ref}`)
          visit(modules[ref], `${here}/${ref}`, [...stack, ref], depth + 1, copies, visible)
        }
        switch (n.op) {
          case 'primitive':
            check(
              identifier(n.shape) &&
                Object.hasOwn(triangles, n.shape) &&
                (n.color === '$tone' || hasColor(n.color)),
              here,
            )
            for (let i = 0; i <= visible; i++)
              costs[i] += copies * (i > 0 && n.shape === 'bevel' ? 12 : triangles[n.shape])
            break
          case 'module':
            check(n.tone === undefined || hasColor(n.tone), here)
            invoke(n.ref)
            break
          case 'choose':
            check(Array.isArray(n.choices) && n.choices.length > 0 && n.choices.length <= 16, here)
            for (const choice of n.choices) {
              fields(choice, ['ref', 'weight'], here)
              check(
                Number.isInteger(choice.weight) && choice.weight >= 1 && choice.weight <= 65535,
                here,
              )
              invoke(choice.ref)
            }
            break
          case 'repeat':
            check(Number.isInteger(n.count) && n.count > 0 && n.count <= 32, here)
            vector(n.step, -8, 8, here)
            vector(n.turn, -360, 360, here)
            descend(n.children, n.count)
            break
          case 'mirror':
            check(n.axis === 'x' || n.axis === 'z', here)
            descend(n.children, 2)
            break
          case 'group':
            descend(n.children)
            break
          case 'if':
            check(
              (n.param === 'growth' &&
                typeof n.equals === 'number' &&
                Number.isInteger(n.equals) &&
                n.equals >= 0 &&
                n.equals <= 255) ||
                (n.param === 'mature' && typeof n.equals === 'boolean') ||
                (n.param === 'tone' && typeof n.equals === 'string' && hasColor(n.equals)),
              here,
            )
            descend(n.children)
            break
        }
      }
    }
    visit(modules[root], root, [root], 1, 1, 2)
    check(
      costs.every((c, i) => c <= [12000, 4000, 500][i]),
      `${root}/triangle-budget`,
    )
    check(utf8.encode(JSON.stringify(modules[root])).length <= 65536, `${root}/source-budget`)
  }
  check(hasColor('leaf') && utf8.encode(JSON.stringify(catalog)).length <= 1048576, 'source-budget')
}

// Canonical key ordering survives bundler rewrites of JSON object literals.
export function catalogFingerprint(catalog: Catalog) {
  const normalized = JSON.stringify(catalog, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
  return visualHash([normalized]).toString(16).padStart(8, '0')
}

function times(v: Vector | undefined, i: number): Vector | undefined {
  return v && [v[0] * i, v[1] * i, v[2] * i]
}

/** Input must be a validated catalog. Repeat indices form part of a node's stream name. */
export function expand(catalog: Catalog, root: string, lod: Lod, growth = 0): Expansion {
  check(
    Object.hasOwn(catalog.modules, root) &&
      [0, 1, 2].includes(lod) &&
      Number.isInteger(growth) &&
      growth >= 0 &&
      growth <= 255,
    root,
  )
  const out: Expansion = { parts: [], sockets: [] }
  function visit(nodes: Node[], parent: string, chain: Transform[], tone: string) {
    for (const n of nodes) {
      if (lod > (n.lod ?? 2)) continue
      const path = `${parent}/${n.id}`
      const transforms = [...chain, { at: n.at, rotate: n.rotate, scale: n.scale }]
      switch (n.op) {
        case 'primitive':
          out.parts.push({
            path,
            shape: lod && n.shape === 'bevel' ? 'box' : n.shape,
            color: catalog.palette[n.color === '$tone' ? tone : n.color],
            transforms,
          })
          break
        case 'module':
          visit(catalog.modules[n.ref], path, transforms, n.tone ?? tone)
          break
        case 'choose': {
          let roll =
            visualHash([catalog.style, root, path]) %
            n.choices.reduce((sum, c) => sum + c.weight, 0)
          for (const choice of n.choices) {
            roll -= choice.weight
            if (roll < 0) {
              visit(catalog.modules[choice.ref], path, transforms, tone)
              break
            }
          }
          break
        }
        case 'group':
          visit(n.children, path, transforms, tone)
          break
        case 'mirror':
          visit(n.children, `${path}/0`, transforms, tone)
          visit(n.children, `${path}/1`, [...transforms, { reflect: n.axis }], tone)
          break
        case 'repeat':
          for (let i = 0; i < n.count; i++)
            visit(
              n.children,
              `${path}/${i}`,
              [...transforms, { at: times(n.step, i), rotate: times(n.turn, i) }],
              tone,
            )
          break
        case 'if':
          if ({ growth, tone, mature: growth >= 2 }[n.param] === n.equals)
            visit(n.children, path, transforms, tone)
          break
        case 'socket':
          out.sockets.push({ path, transforms })
          break
      }
    }
  }
  visit(catalog.modules[root], root, [], 'leaf')
  return out
}
