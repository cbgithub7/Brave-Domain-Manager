import { randomUUID } from 'node:crypto'
import type {
  AddHostsResult,
  HostsEntry,
  HostsListResult,
  RemoveHostsResult,
  UpdateHostsResult
} from '@shared/hosts-types'
import {
  addHostsMapping,
  findHostname,
  listHostsEntries,
  parseHostsFile,
  removeHostsMapping,
  serializeHostsFile,
  updateHostsMapping
} from '@shared/hostsFile'
import { validateDomain } from '@shared/domainValidation'
import type { UndoRedoResult } from '@shared/history-types'
import { AppErrorException } from '../ipc/wrapHandler'
import { runElevatedHostsWrite, type HostsWriteRunner } from './elevation/elevate'
import type { HistoryService } from './historyService'
import type { HostsFileStore } from './hostsFileStore'
import type { AppLogger } from './logger/logger'

export class HostsService {
  constructor(
    private readonly store: HostsFileStore,
    private readonly history: HistoryService,
    private readonly logger: AppLogger,
    private readonly writeElevated: HostsWriteRunner = runElevatedHostsWrite
  ) {}

  async listEntries(): Promise<HostsListResult> {
    this.logger.log('userActivity', 'info', 'Listed hosts file entries')
    const model = await this.readModel()
    return { path: this.store.path, entries: listHostsEntries(model) }
  }

  async addDomains(rawDomains: string[]): Promise<AddHostsResult> {
    this.logger.log('userActivity', 'info', 'Add hosts domains requested', { count: rawDomains.length })
    const before = await this.readContents()
    let model = parseHostsFile(before)
    const skipped: AddHostsResult['skipped'] = []
    const pending: string[] = []
    const seenInBatch = new Set<string>()

    for (const raw of rawDomains) {
      const validation = validateDomain(raw)
      if (!validation.valid) {
        skipped.push({ domain: raw, reason: validation.reason })
        continue
      }

      const cleaned = validation.cleaned
      const key = cleaned.toLowerCase()
      if (findHostname(model, cleaned) || seenInBatch.has(key)) {
        skipped.push({ domain: cleaned, reason: 'Already present in the hosts file.' })
        continue
      }

      seenInBatch.add(key)
      pending.push(cleaned)
      model = addHostsMapping(model, cleaned)
    }

    if (pending.length === 0) {
      return { added: [], skipped, history: this.history.status() }
    }

    const after = serializeHostsFile(model)
    await this.saveContents(after)
    this.recordHistory(
      pending.length === 1 ? `Add ${pending[0]} to hosts` : `Add ${pending.length} hosts domains`,
      after,
      before
    )

    const entries = listHostsEntries(await this.readModel())
    const added = pending
      .map((hostname) => entries.find((entry) => entry.hostname.toLowerCase() === hostname.toLowerCase()))
      .filter((entry): entry is HostsEntry => entry !== undefined)

    this.logger.log('audit', 'info', 'Hosts file domains added', { added: pending })
    if (skipped.length > 0) {
      this.logger.log('successError', 'warn', 'Some hosts domains skipped during add', { skipped })
    }
    return { added, skipped, history: this.history.status() }
  }

  async updateDomain(id: string, rawDomain: string): Promise<UpdateHostsResult> {
    this.logger.log('userActivity', 'info', 'Update hosts domain requested', { id })
    const validation = validateDomain(rawDomain)
    if (!validation.valid) {
      throw new AppErrorException('VALIDATION_ERROR', validation.reason)
    }

    const before = await this.readContents()
    const model = parseHostsFile(before)
    const current = this.requireEntry(model, id)
    if (current.protected) {
      throw new AppErrorException(
        'VALIDATION_ERROR',
        `"${current.hostname}" is a protected hosts entry and cannot be edited.`
      )
    }

    const cleaned = validation.cleaned
    if (cleaned.toLowerCase() !== current.hostname.toLowerCase()) {
      const clash = findHostname(model, cleaned)
      if (clash) {
        throw new AppErrorException('VALIDATION_ERROR', `${cleaned} is already present in the hosts file.`)
      }
    }

    const next = updateHostsMapping(model, current.lineIndex, current.hostnameIndex, cleaned)
    const after = serializeHostsFile(next)
    await this.saveContents(after)
    this.recordHistory(`Edit hosts ${current.hostname} to ${cleaned}`, after, before)

    const updated = listHostsEntries(await this.readModel()).find(
      (entry) =>
        entry.lineIndex === current.lineIndex &&
        entry.hostnameIndex === current.hostnameIndex &&
        entry.hostname.toLowerCase() === cleaned.toLowerCase()
    )
    if (!updated) {
      throw new AppErrorException('HOSTS_WRITE_ERROR', `Failed to update ${current.hostname}.`)
    }

    this.logger.log('audit', 'info', 'Hosts file domain updated', {
      from: current.hostname,
      to: cleaned
    })
    return { updated, history: this.history.status() }
  }

  async removeDomains(ids: string[]): Promise<RemoveHostsResult> {
    this.logger.log('userActivity', 'info', 'Remove hosts domains requested', { count: ids.length })
    if (ids.length === 0) return { removed: [], failed: [], history: this.history.status() }

    const before = await this.readContents()
    let model = parseHostsFile(before)
    const failed: RemoveHostsResult['failed'] = []
    const removed: string[] = []
    const removedHostnames: string[] = []

    // Remove from the bottom of the file upward so earlier line indexes stay valid.
    const targets = ids
      .map((id) => {
        try {
          return this.requireEntry(model, id)
        } catch (error) {
          failed.push({
            id,
            reason: error instanceof Error ? error.message : String(error)
          })
          return null
        }
      })
      .filter((entry): entry is HostsEntry => entry !== null)
      .sort((a, b) => b.lineIndex - a.lineIndex || b.hostnameIndex - a.hostnameIndex)

    for (const entry of targets) {
      if (entry.protected) {
        failed.push({
          id: entry.id,
          reason: `"${entry.hostname}" is a protected hosts entry and cannot be removed.`
        })
        continue
      }
      try {
        model = removeHostsMapping(model, entry.lineIndex, entry.hostnameIndex)
        removed.push(entry.id)
        removedHostnames.push(entry.hostname)
      } catch (error) {
        failed.push({
          id: entry.id,
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }

    if (removed.length > 0) {
      const after = serializeHostsFile(model)
      await this.saveContents(after)
      this.recordHistory(
        removedHostnames.length === 1
          ? `Remove ${removedHostnames[0]} from hosts`
          : `Remove ${removedHostnames.length} hosts domains`,
        after,
        before
      )
      this.logger.log('audit', 'info', 'Hosts file domains removed', { removed })
    }
    if (failed.length > 0) {
      this.logger.log('successError', 'warn', 'Some hosts domains failed to remove', { failed })
    }

    return { removed, failed, history: this.history.status() }
  }

  async undo(): Promise<UndoRedoResult> {
    const action = this.history.peekUndo()
    if (!action) {
      throw new AppErrorException('NOT_FOUND', 'Nothing to undo.')
    }
    if (action.kind !== 'hosts') {
      throw new AppErrorException('UNKNOWN', 'The next undo action is not a hosts-file change.')
    }

    await this.assertContentsMatch(action.applyContents, `undo "${action.label}"`)
    await this.saveContents(action.invertContents)
    this.history.commitUndo()
    this.logger.log('audit', 'info', 'Hosts undo applied', { label: action.label })
    return { label: action.label, history: this.history.status() }
  }

  async redo(): Promise<UndoRedoResult> {
    const action = this.history.peekRedo()
    if (!action) {
      throw new AppErrorException('NOT_FOUND', 'Nothing to redo.')
    }
    if (action.kind !== 'hosts') {
      throw new AppErrorException('UNKNOWN', 'The next redo action is not a hosts-file change.')
    }

    await this.assertContentsMatch(action.invertContents, `redo "${action.label}"`)
    await this.saveContents(action.applyContents)
    this.history.commitRedo()
    this.logger.log('audit', 'info', 'Hosts redo applied', { label: action.label })
    return { label: action.label, history: this.history.status() }
  }

  private recordHistory(label: string, applyContents: string, invertContents: string): void {
    this.history.push({
      kind: 'hosts',
      id: randomUUID(),
      timestamp: Date.now(),
      label,
      applyContents,
      invertContents
    })
  }

  private requireEntry(model: ReturnType<typeof parseHostsFile>, id: string): HostsEntry {
    const entry = listHostsEntries(model).find((candidate) => candidate.id === id)
    if (!entry) {
      throw new AppErrorException('NOT_FOUND', 'That hosts entry is no longer in the file.')
    }
    return entry
  }

  private async readContents(): Promise<string> {
    try {
      return await this.store.read()
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return ''
      const message = error instanceof Error ? error.message : String(error)
      throw new AppErrorException('HOSTS_READ_ERROR', `Could not read the hosts file: ${message}`)
    }
  }

  private async readModel(): Promise<ReturnType<typeof parseHostsFile>> {
    return parseHostsFile(await this.readContents())
  }

  private async assertContentsMatch(expected: string, actionLabel: string): Promise<void> {
    const current = await this.readContents()
    if (current !== expected) {
      throw new AppErrorException(
        'HISTORY_CONFLICT',
        `Can't ${actionLabel}: the hosts file changed outside this app.`
      )
    }
  }

  /** Writes always go through the elevation runner — never store.write() in production. */
  private async saveContents(contents: string): Promise<void> {
    try {
      await this.writeElevated(this.store.path, contents)
    } catch (error) {
      if (error instanceof AppErrorException) throw error
      const message = error instanceof Error ? error.message : String(error)
      throw new AppErrorException('HOSTS_WRITE_ERROR', `Could not write the hosts file: ${message}`)
    }
  }
}
