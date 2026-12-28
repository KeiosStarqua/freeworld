// Distance LOD tiers with a 2-tile hysteresis band on promotion.
// Full detail inside 16 tiles, simplified trees to 48 tiles, impostors beyond.
export const LOD_FULL = 0
export const LOD_SIMPLIFIED = 1
export const LOD_IMPOSTOR = 2
export const NEAR_TILES = 16
export const SIMPLIFIED_TILES = 48
export const LOD_HYSTERESIS = 2

export type LodTier = 0 | 1 | 2

export function lodForDistance(distance: number, current: number | null | undefined = null): LodTier {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : Infinity
  if (current === null || current === undefined)
    return d <= NEAR_TILES
      ? LOD_FULL
      : d <= SIMPLIFIED_TILES
        ? LOD_SIMPLIFIED
        : LOD_IMPOSTOR
  if (current === LOD_FULL)
    return d > SIMPLIFIED_TILES
      ? LOD_IMPOSTOR
      : d > NEAR_TILES
        ? LOD_SIMPLIFIED
        : LOD_FULL
  if (current === LOD_SIMPLIFIED) {
    if (d <= NEAR_TILES - LOD_HYSTERESIS) return LOD_FULL
    if (d > SIMPLIFIED_TILES) return LOD_IMPOSTOR
    return LOD_SIMPLIFIED
  }
  // IMPOSTOR: promote only after crossing 2 tiles inside the boundary.
  if (d <= SIMPLIFIED_TILES - LOD_HYSTERESIS)
    return d <= NEAR_TILES - LOD_HYSTERESIS ? LOD_FULL : LOD_SIMPLIFIED
  return LOD_IMPOSTOR
}

export const LOD_NAMES = ['full', 'simplified', 'impostor']
