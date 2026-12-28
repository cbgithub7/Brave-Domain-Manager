export type IpValidationResult = { valid: true; cleaned: string } | { valid: false; reason: string }

const IPV4_PATTERN = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

export function validateIp(rawIp: string): IpValidationResult {
  const cleaned = rawIp.trim()
  if (!cleaned) {
    return { valid: false, reason: 'Enter an IP address.' }
  }

  if (IPV4_PATTERN.test(cleaned) || isIpv6(cleaned)) {
    return { valid: true, cleaned }
  }

  return {
    valid: false,
    reason: `"${rawIp}" is not a valid IP address. Use an IPv4 or IPv6 address such as 127.0.0.1.`
  }
}

function isIpv6(value: string): boolean {
  if (!value.includes(':') || value.includes('.')) {
    // IPv4-mapped forms such as ::ffff:127.0.0.1 are uncommon in hosts files;
    // accept them only when the trailing IPv4 part is valid.
    if (value.toLowerCase().includes(':ffff:') && value.includes('.')) {
      const lastColon = value.lastIndexOf(':')
      return isIpv6(value.slice(0, lastColon + 1) + '0:0') && IPV4_PATTERN.test(value.slice(lastColon + 1))
    }
    if (value.includes('.')) return false
  }

  if ((value.match(/::/g) ?? []).length > 1) return false
  const halves = value.split('::')
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  if (halves.length === 1 && head.length !== 8) return false
  if (head.length + tail.length > 8) return false
  return [...head, ...tail].every((part) => /^[0-9a-fA-F]{1,4}$/.test(part))
}
