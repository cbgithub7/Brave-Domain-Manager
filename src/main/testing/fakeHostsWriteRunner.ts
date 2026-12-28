import type { HostsWriteRunner } from '../services/elevation/elevate'
import type { HostsFileStore } from '../services/hostsFileStore'

/**
 * Applies "elevated" hosts writes directly to a HostsFileStore with no
 * subprocess and no UAC — used by unit tests and NODE_ENV=test E2E runs.
 */
export function createFakeHostsWriteRunner(store: HostsFileStore): HostsWriteRunner {
  return async (_hostsPath, contents) => {
    await store.write(contents)
  }
}
