import type { AuthorKey, DomainId, PacketId, RealmId } from './ids.ts'

/** The 20 durable v2 action tags (protocols/world/v2/specification.md). */
export type V2ActionTag =
  | 'name' | 'gather' | 'craft' | 'build' | 'remove' | 'tend' | 'reap' | 'home'
  | 'nation' | 'join' | 'law' | 'leave' | 'offer' | 'buy' | 'cancel' | 'realm'
  | 'travel' | 'return' | 'design' | 'note'

/** Exact `args` arrays per action tag. */
export interface V2ActionArgs {
  name: [text: string]
  gather: [x: number, z: number]
  craft: [item: string]
  build: [x: number, z: number, kind: string, label: string | null]
  remove: [x: number, z: number]
  tend: [x: number, z: number]
  reap: [x: number, z: number]
  home: [x: number, z: number]
  nation: [name: string]
  join: [owner: AuthorKey]
  law: [closed: boolean]
  leave: []
  offer: [give: string, n: number, want: string, count: number, title: string | null]
  buy: [order: PacketId]
  cancel: [order: PacketId]
  realm: [name: string, seed: number, yieldRate: number, grow: number, commons: boolean]
  travel: [x: number, z: number]
  return: []
  design: [name: string, style: number, material: string, amount: number]
  note: [x: number, z: number, text: string]
}

/**
 * v2 signed body, a fixed nine-element array:
 * `[2, domain, author, seq, prevAuthor, basis, realm, actionTag, args]`.
 * `seq` is a canonical decimal string.
 */
export type V2Body<T extends V2ActionTag = V2ActionTag> = [
  version: 2,
  domain: DomainId,
  author: AuthorKey,
  seq: string,
  prevAuthor: PacketId | null,
  basis: PacketId | null,
  realm: RealmId,
  actionTag: T,
  args: V2ActionArgs[T],
]
