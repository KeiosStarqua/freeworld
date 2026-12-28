import type { AuthorKey, RealmId } from './ids.ts'

/** One accepted presence sample (position/facing) for a remote player. Visual only. */
export interface PresenceSample {
  author: AuthorKey
  /** Canonical decimal sequence string. */
  seq: string
  seqNum: number
  id: string
  realm: RealmId
  x: number
  z: number
  facing: number
}
