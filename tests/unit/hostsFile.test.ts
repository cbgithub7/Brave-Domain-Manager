import { describe, expect, it } from 'vitest'
import {
  addHostsMapping,
  listHostsEntries,
  parseHostsFile,
  removeHostsMapping,
  serializeHostsFile,
  updateHostsMapping
} from '../../src/shared/hostsFile'

const SAMPLE = [
  '# Copyright Microsoft',
  '# localhost name resolution',
  '127.0.0.1       localhost',
  '::1             localhost',
  '',
  '0.0.0.0 ads.example.com # tracker',
  '192.168.1.10 myserver.local alias.local',
  ''
].join('\r\n')

describe('hosts file parse/serialize', () => {
  it('round-trips comments, localhost, blank lines, and CRLF endings', () => {
    const model = parseHostsFile(SAMPLE)
    expect(serializeHostsFile(model)).toBe(SAMPLE)
  })

  it('lists every mapping hostname, including localhost and pre-existing domains', () => {
    const entries = listHostsEntries(parseHostsFile(SAMPLE))
    expect(entries.map((entry) => `${entry.address} ${entry.hostname}`)).toEqual([
      '127.0.0.1 localhost',
      '::1 localhost',
      '0.0.0.0 ads.example.com',
      '192.168.1.10 myserver.local',
      '192.168.1.10 alias.local'
    ])
    expect(entries.filter((entry) => entry.protected).map((entry) => entry.hostname)).toEqual([
      'localhost',
      'localhost'
    ])
  })
})

describe('hosts file mutations', () => {
  it('adds a new <ip> <domain> mapping without rewriting existing lines', () => {
    const next = serializeHostsFile(addHostsMapping(parseHostsFile(SAMPLE), 'blocked.test', '127.0.0.1'))
    expect(next).toContain('# Copyright Microsoft')
    expect(next).toContain('127.0.0.1       localhost')
    expect(next).toContain('0.0.0.0 ads.example.com # tracker')
    expect(next).toContain('127.0.0.1 blocked.test')
  })

  it('updates an existing hostname and IP in place and keeps the comment', () => {
    const model = parseHostsFile(SAMPLE)
    const entry = listHostsEntries(model).find((item) => item.hostname === 'ads.example.com')!
    const next = serializeHostsFile(
      updateHostsMapping(model, entry.lineIndex, entry.hostnameIndex, 'safe.example.com', '127.0.0.1')
    )
    expect(next).toContain('127.0.0.1 safe.example.com # tracker')
    expect(next).not.toContain('ads.example.com')
    expect(next).toContain('127.0.0.1       localhost')
  })

  it('removes one hostname from a multi-name line without dropping the sibling', () => {
    const model = parseHostsFile(SAMPLE)
    const entry = listHostsEntries(model).find((item) => item.hostname === 'alias.local')!
    const next = serializeHostsFile(removeHostsMapping(model, entry.lineIndex, entry.hostnameIndex))
    expect(next).toContain('192.168.1.10 myserver.local')
    expect(next).not.toContain('alias.local')
  })

  it('refuses to edit or remove localhost', () => {
    const model = parseHostsFile(SAMPLE)
    const localhost = listHostsEntries(model).find((item) => item.hostname === 'localhost')!
    expect(() =>
      updateHostsMapping(model, localhost.lineIndex, localhost.hostnameIndex, 'example.com', '127.0.0.1')
    ).toThrow(/protected/)
    expect(() => removeHostsMapping(model, localhost.lineIndex, localhost.hostnameIndex)).toThrow(/protected/)
  })
})
