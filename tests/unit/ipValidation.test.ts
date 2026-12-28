import { describe, expect, it } from 'vitest'
import { validateIp } from '../../src/shared/ipValidation'

describe('validateIp', () => {
  it('accepts IPv4 addresses including the default home address', () => {
    expect(validateIp('127.0.0.1')).toEqual({ valid: true, cleaned: '127.0.0.1' })
    expect(validateIp('  0.0.0.0  ')).toEqual({ valid: true, cleaned: '0.0.0.0' })
  })

  it('accepts IPv6 addresses', () => {
    expect(validateIp('::1')).toEqual({ valid: true, cleaned: '::1' })
    expect(validateIp('2001:db8::1')).toEqual({ valid: true, cleaned: '2001:db8::1' })
  })

  it('rejects empty or malformed values', () => {
    expect(validateIp('').valid).toBe(false)
    expect(validateIp('999.0.0.1').valid).toBe(false)
    expect(validateIp('not-an-ip').valid).toBe(false)
  })
})
