import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryService } from '../../src/main/services/historyService'
import { FsHostsFileStore } from '../../src/main/services/hostsFileStore'
import { HostsService } from '../../src/main/services/hostsService'
import { createFakeHostsWriteRunner } from '../../src/main/testing/fakeHostsWriteRunner'
import { createTestLogger } from './testHelpers'

const INITIAL = ['# keep me', '127.0.0.1 localhost', '0.0.0.0 old.example.com # original', ''].join('\n')

async function makeService(): Promise<{
  service: HostsService
  path: string
  history: HistoryService
  writeElevated: ReturnType<typeof vi.fn>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'bdm-hosts-'))
  const path = join(dir, 'hosts')
  await writeFile(path, INITIAL, 'utf-8')
  const store = new FsHostsFileStore(path)
  const history = new HistoryService()
  const writeElevated = vi.fn(createFakeHostsWriteRunner(store))
  const service = new HostsService(store, history, createTestLogger(), writeElevated)
  return { service, path, history, writeElevated }
}

describe('HostsService', () => {
  let ctx: Awaited<ReturnType<typeof makeService>>

  beforeEach(async () => {
    ctx = await makeService()
  })

  it('lists current hosts mappings without requesting a write/elevation', async () => {
    const result = await ctx.service.listEntries()
    expect(result.entries.map((entry) => `${entry.address} ${entry.hostname}`)).toEqual([
      '127.0.0.1 localhost',
      '0.0.0.0 old.example.com'
    ])
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })

  it('adds <ip> <domain> through the elevated write runner and preserves unrelated lines', async () => {
    const result = await ctx.service.addDomain('https://www.New.Example.com/path', '127.0.0.1')
    expect(result.added.map((entry) => `${entry.address} ${entry.hostname}`)).toEqual(['127.0.0.1 New.Example.com'])
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    const contents = await readFile(ctx.path, 'utf-8')
    expect(contents).toContain('# keep me')
    expect(contents).toContain('127.0.0.1 localhost')
    expect(contents).toContain('127.0.0.1 New.Example.com')
  })

  it('updates an existing domain and IP in place through the elevated write runner', async () => {
    const listed = await ctx.service.listEntries()
    const target = listed.entries.find((entry) => entry.hostname === 'old.example.com')!
    const result = await ctx.service.updateDomain(target.id, 'renamed.example.com', '127.0.0.1')
    expect(result.updated.hostname).toBe('renamed.example.com')
    expect(result.updated.address).toBe('127.0.0.1')
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    const contents = await readFile(ctx.path, 'utf-8')
    expect(contents).toContain('127.0.0.1 renamed.example.com # original')
    expect(contents).not.toContain('old.example.com')
    expect(contents).toContain('# keep me')
  })

  it('rejects an invalid IP without writing', async () => {
    await expect(ctx.service.addDomain('example.com', 'not-an-ip')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR'
    })
    expect(ctx.writeElevated).not.toHaveBeenCalled()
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
    const invalid = await ctx.service.addDomain('not a domain', '127.0.0.1')
    expect(invalid.added).toEqual([])
    const duplicate = await ctx.service.addDomain('old.example.com', '127.0.0.1')
    expect(duplicate.skipped[0].reason).toContain('Already present')
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })

  it('refuses to edit or remove localhost and does not write', async () => {
    const listed = await ctx.service.listEntries()
    const localhost = listed.entries.find((entry) => entry.hostname === 'localhost')!
    await expect(ctx.service.updateDomain(localhost.id, 'example.com', '127.0.0.1')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR'
    })
    const removed = await ctx.service.removeDomains([localhost.id])
    expect(removed.removed).toEqual([])
    expect(removed.failed[0].reason).toMatch(/protected/)
    expect(ctx.writeElevated).not.toHaveBeenCalled()
  })

  it('records add/edit/remove on the shared history stack and undoes through the elevated writer', async () => {
    const addResult = await ctx.service.addDomain('added.example.com', '127.0.0.1')
    expect(addResult.history.undoLabel).toBe('Add added.example.com to hosts')

    const listed = await ctx.service.listEntries()
    const added = listed.entries.find((entry) => entry.hostname === 'added.example.com')!
    await ctx.service.updateDomain(added.id, 'edited.example.com', '127.0.0.1')
    expect(ctx.history.status().undoLabel).toBe('Edit hosts added.example.com to 127.0.0.1 edited.example.com')

    const afterEdit = await ctx.service.listEntries()
    const edited = afterEdit.entries.find((entry) => entry.hostname === 'edited.example.com')!
    await ctx.service.removeDomains([edited.id])
    expect(ctx.history.status().undoLabel).toBe('Remove edited.example.com from hosts')

    ctx.writeElevated.mockClear()
    const undoRemove = await ctx.service.undo()
    expect(undoRemove.label).toBe('Remove edited.example.com from hosts')
    expect(ctx.writeElevated).toHaveBeenCalledTimes(1)
    expect(await readFile(ctx.path, 'utf-8')).toContain('edited.example.com')

    await ctx.service.undo()
    expect(await readFile(ctx.path, 'utf-8')).toContain('added.example.com')
    expect(await readFile(ctx.path, 'utf-8')).not.toContain('edited.example.com')

    await ctx.service.undo()
    expect(await readFile(ctx.path, 'utf-8')).toBe(INITIAL)
    expect(ctx.history.status().canUndo).toBe(false)

    await ctx.service.redo()
    expect(await readFile(ctx.path, 'utf-8')).toContain('127.0.0.1 added.example.com')
  })

  it('refuses hosts undo when the file changed outside this app', async () => {
    await ctx.service.addDomain('added.example.com', '127.0.0.1')
    await writeFile(ctx.path, `${INITIAL}# external edit\n`, 'utf-8')
    await expect(ctx.service.undo()).rejects.toMatchObject({ code: 'HISTORY_CONFLICT' })
    expect(await readFile(ctx.path, 'utf-8')).toContain('# external edit')
  })
})
