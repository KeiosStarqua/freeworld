import { blake3 } from '@noble/hashes/blake3.js'

export type Bytes = Uint8Array

export function toHex(b: Bytes): string {
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

export function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw Error('Invalid hex')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export class Writer {
  private buf: number[] = []
  u8(v: number): this {
    this.buf.push(v & 0xff)
    return this
  }
  u16(v: number): this {
    this.buf.push((v >>> 8) & 0xff, v & 0xff)
    return this
  }
  u32(v: number): this {
    this.buf.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff)
    return this
  }
  i32(v: number): this {
    return this.u32(v >>> 0)
  }
  u64(v: bigint): this {
    for (let i = 7; i >= 0; i--) this.buf.push(Number((v >> BigInt(i * 8)) & 0xffn))
    return this
  }
  bytes(b: ArrayLike<number>): this {
    for (let i = 0; i < b.length; i++) this.buf.push((b[i] ?? 0) & 0xff)
    return this
  }
  finish(): Uint8Array {
    return new Uint8Array(this.buf)
  }
}

export class Reader {
  pos = 0
  private readonly b: Bytes
  constructor(b: Bytes) {
    this.b = b
  }
  get remaining(): number {
    return this.b.length - this.pos
  }
  u8(): number {
    if (this.remaining < 1) throw Error('Unexpected end')
    return this.b[this.pos++]!
  }
  u16(): number {
    const a = this.u8(),
      b = this.u8()
    return (a << 8) | b
  }
  u32(): number {
    return ((this.u8() << 24) | (this.u8() << 16) | (this.u8() << 8) | this.u8()) >>> 0
  }
  i32(): number {
    return this.u32() | 0
  }
  u64(): bigint {
    let v = 0n
    for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(this.u8())
    return v
  }
  take(n: number): Bytes {
    if (this.remaining < n) throw Error('Unexpected end')
    const s = this.b.slice(this.pos, this.pos + n)
    this.pos += n
    return s
  }
  finish(): void {
    if (this.pos !== this.b.length) throw Error('Trailing bytes')
  }
}

export function bytesConcat(parts: Bytes[]): Bytes {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export function hash32(b: Bytes): Bytes {
  return blake3(b)
}

export function recordHash(b: Bytes): Bytes {
  return blake3(b)
}

export function bytesEqual(a: Bytes, b: Bytes): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
