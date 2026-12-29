import * as T from 'three'
import type { Grid } from '../types.ts'
import type { StreamChunkData } from '../streamWorld.ts'
import { prepareSurface, type MeshData, type SurfaceData, type SurfaceLod } from './prepare.ts'

export { prepareSurface, type SurfaceData, type SurfaceLod }
export { surfaceAt, previewTerraces, withHalo, validateSurface } from './sampling.ts'

// Wrap the origin before adding local floats. Periodic terms use integer
// harmonics of 64 tiles and meet even at the limits of World Storage v1.
const worldVertex = `
#include <begin_vertex>
vStrata = position;
vStrata.xz = (position.xz + mod(modelMatrix[3].xz,64.)) * 0.098174770424681;
`

function landMaterial() {
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 1,
  })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec3 shadowTint; varying vec3 vShadowTint; varying vec3 vStrata;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        worldVertex + 'vShadowTint=shadowTint;',
      )
    shader.fragmentShader =
      'varying vec3 vShadowTint; varying vec3 vStrata;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `
      #include <normal_fragment_begin>
      vec2 strataXY = vStrata.xz;
      float slope = 1. - clamp((normal * mat3(viewMatrix)).y,0.,1.);
      float rock = smoothstep(.045,.24,slope);
      float fleck = sin(3.*strataXY.x+sin(4.*strataXY.y))*cos(5.*strataXY.y-2.*strataXY.x);
      float h = vStrata.y + .00025;
      float band = floor(h);
      float tint = mod(band,4.);
      float exposure = .93 + .055*tint + .07*fleck;
      vec3 ledge = mix(vec3(.115,.124,.135),vec3(.335,.284,.23),.26*tint+.13*fleck);
      vec3 bed = mix(diffuseColor.rgb*exposure,mix(ledge,vShadowTint,.35),rock*.9);
      // A warm lip and dark underside follow the actual sloped surface.
      float width = max(.003, fwidth(h));
      float edge = fract(h);
      float fade = (1.-smoothstep(.12,.45,width))*smoothstep(.0005,.006,slope);
      float lip = 1.-smoothstep(.025,.062+width,edge);
      float shade = smoothstep(.865-width,.945,edge);
      diffuseColor.rgb = bed*(1.-fade*shade*(.16+.32*rock)) + fade*lip*vec3(.075,.062,.036);
    `,
      )
  }
  return material
}

function waterMaterial(tide: { value: number }) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.46 })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tide = tide
    shader.vertexShader =
      'attribute float bedDepth; varying float vDepthBelow; varying vec3 vStrata;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', worldVertex + 'vDepthBelow=bedDepth;')
    shader.fragmentShader =
      'uniform float tide; varying float vDepthBelow; varying vec3 vStrata;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        vec2 p = vStrata.xz;
        float swell = sin(14.*p.y + 6.*p.x + tide + sin(3.*p.x - .61*tide));
        float sparkle = sin(45.*p.y - 13.*p.x - .75*tide + swell);
        float foam = 1.-smoothstep(.035,.152,vDepthBelow+.028*swell);
        float lightLine = smoothstep(1.69,1.97,swell+sparkle);
        vec3 ocean = mix(diffuseColor.rgb,vec3(.021,.191,.246),smoothstep(.12,2.85,vDepthBelow));
        ocean *= 1.+.06*swell+.026*sparkle;
        diffuseColor.rgb = mix(ocean,vec3(.724,.863,.753),.81*foam+.31*lightLine*(1.-foam));
      `,
      )
  }
  return material
}

function geometry(data: MeshData) {
  const geom = new T.BufferGeometry()
  geom.setIndex(new T.BufferAttribute(data.indices, 1))
  geom.setAttribute('position', new T.BufferAttribute(data.positions, 3))
  geom.setAttribute('normal', new T.BufferAttribute(data.normals, 3))
  geom.setAttribute('color', new T.BufferAttribute(data.colors, 3))
  geom.computeBoundingBox()
  geom.computeBoundingSphere()
  return geom
}

/** Each returned mesh owns its material and geometry. Only land is pickable. */
export function buildSurface(
  chunk: StreamChunkData,
  lod: SurfaceLod,
  prepared = prepareSurface(chunk, lod),
  tide = { value: 0 },
): T.Group {
  const group = new T.Group()
  function add(name: string, geom: T.BufferGeometry, material: T.Material, pickable = false) {
    const mesh = new T.Mesh(geom, material)
    mesh.name = name
    mesh.position.set(chunk.cx * chunk.size, 0, chunk.cz * chunk.size)
    mesh.receiveShadow = true
    if (!pickable) mesh.raycast = () => {}
    group.add(mesh)
  }
  const land = geometry(prepared.land)
  land.setAttribute('shadowTint', new T.BufferAttribute(prepared.land.shadows, 3))
  add(`stream-terrain:${chunk.cx},${chunk.cz}`, land, landMaterial(), true)
  if (prepared.water.indices.length) {
    const water = geometry(prepared.water)
    water.setAttribute('bedDepth', new T.BufferAttribute(prepared.water.depths, 1))
    add('strata-water', water, waterMaterial(tide))
  }
  if (prepared.cover.indices.length) {
    const { indices, clusters } = prepared.cover
    const cover = geometry({ ...prepared.cover, indices: indices.slice() })
    cover.userData = { indices, clusters }
    add(
      'ground-cover',
      cover,
      new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }),
    )
  }
  return group
}

/** Keep immutable cluster ranges for reversible building and resource masks.
 * Only the cover index buffer changes when an occupied tile changes. */
export function maskCover(group: T.Group, blocked: ReadonlySet<string>, grid?: Grid) {
  const cover = group.getObjectByName('ground-cover') as T.Mesh | undefined
  const geom = cover?.geometry
  if (!geom?.index || !geom.userData.clusters) return
  const { indices, clusters } = geom.userData as { indices: Uint16Array; clusters: Int32Array }
  let start = 0,
    write = 0
  for (let i = 0; i < clusters.length; i += 3) {
    const x = clusters[i],
      z = clusters[i + 1],
      end = clusters[i + 2]
    const resource = Math.abs(x) <= 72 && Math.abs(z) <= 72 && grid?.[(z + 72) * 145 + x + 72]?.[1]
    if (!resource && !blocked.has(x + ',' + z)) {
      geom.index.array.set(indices.subarray(start, end), write)
      write += end - start
    }
    start = end
  }
  geom.setDrawRange(0, write)
  geom.index.needsUpdate = true
}
