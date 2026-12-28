// Pure validation helpers shared by scripts/freenet/host-map.mjs and tests.
// Host maps never include presence samples.
import type { SignedPacket } from '../types.ts'

export function validateHostDomain(domain: unknown): string {
  if (
    typeof domain !== 'string' ||
    !domain ||
    domain.length > 64 ||
    !/^[a-z0-9][a-z0-9/_-]*$/.test(domain) ||
    !domain.startsWith('freeworld/v1/')
  ) {
    throw Error('Invalid atlas domain')
  }
  return domain as string
}

export function isPresencePacket(packet: SignedPacket): boolean {
  try {
    const body = JSON.parse(packet.m)
    const action = body[4]
    return Boolean(
      action && typeof action === 'object' && Object.hasOwn(action, 'Here'),
    )
  } catch {
    return false
  }
}

export function validateHostMap(data: unknown, domain: string): SignedPacket[] {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Invalid map file')
  const map = data as { domain?: unknown; events?: unknown }
  if (map.domain !== domain) throw Error('Choose a different FW_BACKUP filename')
  if (!Array.isArray(map.events)) throw Error('Invalid map file')
  for (const packet of map.events as Array<Partial<SignedPacket> | null>) {
    if (
      !packet ||
      typeof packet.m !== 'string' ||
      typeof packet.s !== 'string' ||
      packet.m.length > 768 ||
      !/^[0-9a-f]{128}$/.test(packet.s)
    ) {
      throw Error('Malformed signed packet in map file')
    }
  }
  return map.events as SignedPacket[]
}

export function durableHostEvents(events: SignedPacket[]): SignedPacket[] {
  return events.filter((packet) => !isPresencePacket(packet))
}
