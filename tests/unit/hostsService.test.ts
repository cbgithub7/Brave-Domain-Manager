import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FsHostsFileStore } from '../../src/main/services/hostsFileStore'
import { HostsService } from '../../src/main/services/hostsService'
import { createFakeHostsWriteRunner } from '../../src/main/testing/fakeHostsWriteRunner'
import { createTestLogger } from './testHelpers'

const INITIAL = ['# keep me', '127.0.0.1 localhost', '0.0.0.0 old.example.com # original', ''].join('\n')

async function makeService(): Promise<{
  service: HostsService
  path: string
  writeElevated: ReturnType<typeof vi.fn>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'bdm-hosts-'))
  const path = join(dir, 'hosts')
  await writeFile(path, INITIAL, 'utf-8')
  const store = new FsHostsFileStore(path)
  const writeElevated = vi.fn(createFakeHostsWriteRunner(store))
  const service = new HostsService(store, createTestLogger(), writeElevated)
  return { service, path, writeElevated }
}

describe('HostsService', () => {
  let ctx: Awaited<ReturnType<typeof makeService>>

  beforeEach(async () => {
    ctx = await makeService()
  })

  it('lists current hosts mappings without requesting a write/elevation', async () => {
    const result = await ctx.service.listEntries()
    expect(result.entries.map((entry) => entry.hostname)).toEqual(['localhost', 'old.example.com'])
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })

  it('adds a domain through the elevated write runner and preserves unrelated lines', async () => {
    const result = await ctx.service.addDomains(['https://www.New.Example.com/path'])
    expect(result.added.map((entry) => entry.hostname)).toEqual(['New.Example.com'])
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    const contents = await readFile(ctx.path, 'utf-8')
    expect(contents).toContain('# keep me')
    expect(contents).toContain('127.0.0.1 localhost')
    expect(contents).toContain('0.0.0.0 New.Example.com')
  })

  it('updates an existing domain in place through the elevated write runner', async () => {
    const listed = await ctx.service.listEntries()
    const target = listed.entries.find((entry) => entry.hostname === 'old.example.com')!
    const result = await ctx.service.updateDomain(target.id, 'renamed.example.com')
    expect(result.updated.hostname).toBe('renamed.example.com')
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    const contents = await readFile(ctx.path, 'utf-8')
    expect(contents).toContain('0.0.0.0 renamed.example.com # original')
    expect(contents).not.toContain('old.example.com')
    expect(contents).toContain('# keep me')
  })

  it('removes a domain through the elevated write runner without touching localhost', async () => {
    const listed = await ctx.service.listEntries()
    const target = listed.entries.find((entry) => entry.hostname === 'old.example.com')!
    const result = await ctx.service.removeDomains([target.id])
    expect(result.removed).toEqual([target.id])
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    const contents = await readFile(ctx.path, 'utf-8')
    expect(contents).toContain('127.0.0.1 localhost')
    expect(contents).not.toContain('old.example.com')
  })

  it('does not elevate when add is skipped as invalid or duplicate', async () => {
    const invalid = await ctx.service.addDomains(['not a domain'])
    expect(invalid.added).toEqual([])
    const duplicate = await ctx.service.addDomains(['old.example.com'])
    expect(duplicate.skipped[0].reason).toContain('Already present')
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })

  it('refuses to edit or remove localhost and does not write', async () => {
    const listed = await ctx.service.listEntries()
    const localhost = listed.entries.find((entry) => entry.hostname === 'localhost')!
    await expect(ctx.service.updateDomain(localhost.id, 'example.com')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR'
    })
    const removed = await ctx.service.removeDomains([localhost.id])
    expect(removed.removed).toEqual([])
    expect(removed.failed[0].reason).toMatch(/protected/)
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })
})
