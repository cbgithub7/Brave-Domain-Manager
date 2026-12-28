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
import { AppErrorException } from '../ipc/wrapHandler'
import { runElevatedHostsWrite, type HostsWriteRunner } from './elevation/elevate'
import type { HostsFileStore } from './hostsFileStore'
import type { AppLogger } from './logger/logger'

export class HostsService {
  constructor(
    private readonly store: HostsFileStore,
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
    let model = await this.readModel()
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
      return { added: [], skipped }
    }

    await this.save(model)
    const entries = listHostsEntries(await this.readModel())
    const added = pending
      .map((hostname) => entries.find((entry) => entry.hostname.toLowerCase() === hostname.toLowerCase()))
      .filter((entry): entry is HostsEntry => entry !== undefined)

    this.logger.log('audit', 'info', 'Hosts file domains added', { added: pending })
    if (skipped.length > 0) {
      this.logger.log('successError', 'warn', 'Some hosts domains skipped during add', { skipped })
    }
    return { added, skipped }
  }

  async updateDomain(id: string, rawDomain: string): Promise<UpdateHostsResult> {
    this.logger.log('userActivity', 'info', 'Update hosts domain requested', { id })
    const validation = validateDomain(rawDomain)
    if (!validation.valid) {
      throw new AppErrorException('VALIDATION_ERROR', validation.reason)
    }

    const model = await this.readModel()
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
    await this.save(next)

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
    return { updated }
  }

  async removeDomains(ids: string[]): Promise<RemoveHostsResult> {
    this.logger.log('userActivity', 'info', 'Remove hosts domains requested', { count: ids.length })
    if (ids.length === 0) return { removed: [], failed: [] }

    let model = await this.readModel()
    const failed: RemoveHostsResult['failed'] = []
    const removed: string[] = []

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
      } catch (error) {
        failed.push({
          id: entry.id,
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }

    if (removed.length > 0) {
      await this.save(model)
      this.logger.log('audit', 'info', 'Hosts file domains removed', { removed })
    }
    if (failed.length > 0) {
      this.logger.log('successError', 'warn', 'Some hosts domains failed to remove', { failed })
    }

    return { removed, failed }
  }

  private requireEntry(model: ReturnType<typeof parseHostsFile>, id: string): HostsEntry {
    const entry = listHostsEntries(model).find((candidate) => candidate.id === id)
    if (!entry) {
      throw new AppErrorException('NOT_FOUND', 'That hosts entry is no longer in the file.')
    }
    return entry
  }

  private async readModel(): Promise<ReturnType<typeof parseHostsFile>> {
    try {
      const contents = await this.store.read()
      return parseHostsFile(contents)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return parseHostsFile('')
      const message = error instanceof Error ? error.message : String(error)
      throw new AppErrorException('HOSTS_READ_ERROR', `Could not read the hosts file: ${message}`)
    }
  }

  /** Writes always go through the elevation runner — never store.write() in production. */
  private async save(model: ReturnType<typeof parseHostsFile>): Promise<void> {
    try {
      await this.writeElevated(this.store.path, serializeHostsFile(model))
    } catch (error) {
      if (error instanceof AppErrorException) throw error
      const message = error instanceof Error ? error.message : String(error)
      throw new AppErrorException('HOSTS_WRITE_ERROR', `Could not write the hosts file: ${message}`)
    }
  }
}
