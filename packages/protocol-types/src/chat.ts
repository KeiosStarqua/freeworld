import type { AuthorKey } from './ids.ts'

/** Signed chat body: `[1, context, author, seq, name, text]`. */
export type ChatBody = [
  version: 1,
  context: string,
  author: AuthorKey,
  seq: string,
  name: string,
  text: string,
]

/** A validated chat body in object form. */
export interface ChatSample {
  version: number
  context: string
  author: AuthorKey
  seq: string
  name: string
  text: string
}

/** A verified chat sample with numeric sequence and message ID. */
export interface VerifiedChat extends ChatSample {
  seqNum: number
  id: string
}

/** A chat line kept in local history. */
export interface ChatMessage {
  id: string
  author: AuthorKey
  name: string
  text: string
  seq: number
  at: number
  own: boolean
  history?: boolean
}
