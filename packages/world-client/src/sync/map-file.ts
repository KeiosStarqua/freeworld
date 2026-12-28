// Pure validation helpers shared by scripts/freenet/host-map.mjs and tests.
// Host maps never include presence samples.
export function validateHostDomain(domain) {
  if (
    typeof domain !== 'string' ||
    !domain ||
    domain.length > 64 ||
    !/^[a-z0-9][a-z0-9/_-]*$/.test(domain) ||
    !domain.startsWith('freeworld/v1/')
  ) {
    throw Error('Invalid atlas domain')
  }
  return domain
}

export function isPresencePacket(packet) {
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

export function validateHostMap(data, domain) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Invalid map file')
  if (data.domain !== domain) throw Error('Choose a different FW_BACKUP filename')
  if (!Array.isArray(data.events)) throw Error('Invalid map file')
  for (const packet of data.events) {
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
  return data.events
}

export function durableHostEvents(events) {
  return events.filter((packet) => !isPresencePacket(packet))
}
