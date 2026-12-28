import type { HistoryStatus } from './history-types'

export const DEFAULT_HOSTS_ADDRESS = '127.0.0.1'

export const DEFAULT_WINDOWS_HOSTS_PATH = 'C:\\Windows\\System32\\drivers\\etc\\hosts'

export interface HostsEntry {
  /** Stable within a single list snapshot: `${lineIndex}:${hostnameIndex}`. */
  id: string
  lineIndex: number
  hostnameIndex: number
  address: string
  hostname: string
  comment: string | null
  /** True for localhost / loopback names this app will not edit or remove. */
  protected: boolean
  raw: string
}

export interface SkippedHostsDomain {
  domain: string
  reason: string
}

export interface AddHostsResult {
  added: HostsEntry[]
  skipped: SkippedHostsDomain[]
  history: HistoryStatus
}

export interface FailedHostsMutation {
  id: string
  reason: string
}

export interface RemoveHostsResult {
  removed: string[]
  failed: FailedHostsMutation[]
  history: HistoryStatus
}

export interface UpdateHostsResult {
  updated: HostsEntry
  history: HistoryStatus
}

export interface HostsListResult {
  path: string
  entries: HostsEntry[]
}
