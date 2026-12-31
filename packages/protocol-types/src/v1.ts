import type { AuthorKey, DomainId, RealmId } from './ids.ts'

/** v1 action, mirroring the Rust `game::Action` enum as serde externally tagged JSON. */
export type V1Action =
  | { Name: string }
  | { Gather: [number, number] }
  | { Craft: string }
  | { Build: [number, number, string, string] }
  | { Remove: [number, number] }
  | { Tend: [number, number] }
  | { Reap: [number, number] }
  | { Home: [number, number] }
  | { Nation: string }
  | { Join: string }
  | { Law: boolean }
  | 'Leave'
  | { Offer: [string, number, string, number, string] }
  | { Buy: string }
  | { Cancel: string }
  | { Realm: [string, number, number, number, boolean] }
  | { Travel: [number, number] }
  | 'Return'
  | { Design: [string, number, string, number] }
  | { Note: [number, number, string] }
  | { Here: [number, number, number] }
  | { Eat: string }
  | { Rest: [number, number] }
  | 'Respawn'
  | { QuestAccept: string }
  | { QuestClaim: string }

/** v1 signed body: `[domain, author, realm, parent, action]`. */
export type V1Body = [
  domain: DomainId,
  author: AuthorKey,
  realm: RealmId,
  parent: string | null,
  action: V1Action,
]

/** Signature input for v1 signing (`sign` in wasm-bindings). */
export interface V1Command {
  domain: DomainId
  realm: RealmId
  parent: string | null
  action: V1Action
}
