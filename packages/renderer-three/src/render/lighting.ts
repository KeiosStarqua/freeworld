// Local sRGB fog, directional tint, intensity and hemispheric fill.
export const sunlight={
 Day:[0xe6e9d9,0xffedc2,2.15,1.67],
 Dawn:[0xffd7b0,0xffc493,2,1.28],
 Dusk:[0xddafaa,0xff9e60,1.9,1.06],
 Night:[0x253550,0xa9bffe,0.85,0.58],
} as const
export type LightPreset=keyof typeof sunlight
