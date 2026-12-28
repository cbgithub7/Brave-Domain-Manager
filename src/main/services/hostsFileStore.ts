import { readFile, writeFile } from 'node:fs/promises'
import { DEFAULT_WINDOWS_HOSTS_PATH } from '@shared/hosts-types'

/**
 * File-path seam so unit tests (and NODE_ENV=test) can point at a temp file
 * instead of the real Windows hosts path. Production always uses System32.
 */
export interface HostsFileStore {
  readonly path: string
  read(): Promise<string>
  write(contents: string): Promise<void>
}

export function resolveHostsFilePath(overridePath?: string): string {
  if (overridePath) return overridePath
  if (process.env.BDM_HOSTS_PATH) return process.env.BDM_HOSTS_PATH
  return DEFAULT_WINDOWS_HOSTS_PATH
}

export class FsHostsFileStore implements HostsFileStore {
  constructor(readonly path: string) {}

  async read(): Promise<string> {
    return readFile(this.path, 'utf-8')
  }

  async write(contents: string): Promise<void> {
    await writeFile(this.path, contents, 'utf-8')
  }
}

export class MemoryHostsFileStore implements HostsFileStore {
  constructor(
    readonly path: string,
    private contents: string
  ) {}

  async read(): Promise<string> {
    return this.contents
  }

  async write(contents: string): Promise<void> {
    this.contents = contents
  }
}
