// Identifier shapes. Plain string aliases (no branding) so values stay
// interchangeable with parsed JSON; the comments state the wire grammar.

/** 64 lowercase hex: Ed25519 public key bytes. */
export type AuthorKey = string
/** v1: first 16 SHA-256 bytes (32 lowercase hex); v2: full 32 bytes (64 hex) of the signed `m`. */
export type PacketId = string
/** 128 lowercase hex Ed25519 signature over the exact UTF-8 bytes of `m`. */
export type SignatureHex = string
/** 64 lowercase hex SHA-256 of the canonical profile bytes. */
export type ProfileId = string
/** v1 domain string or a v2 `freeworld/v2/intent/<profile_id>` context. */
export type DomainId = string
/** Realm name: 1..64 lowercase ASCII alphanumeric or `-`. */
export type RealmId = string
/** Opaque Freenet contract instance/key string. */
export type ContractKeyString = string
/** Reserved: world identifiers share the realm grammar until a world registry exists. */
export type WorldId = string
