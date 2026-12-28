import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc-contract'
import type { HostsService } from '../../services/hostsService'
import { wrapHandler } from '../wrapHandler'

export function registerHostsHandlers(hostsService: HostsService): void {
  ipcMain.handle(
    IPC.hosts.list,
    wrapHandler(() => hostsService.listEntries())
  )

  ipcMain.handle(
    IPC.hosts.add,
    wrapHandler((_event: Electron.IpcMainInvokeEvent, domain: string, address: string) =>
      hostsService.addDomain(domain, address)
    )
  )

  ipcMain.handle(
    IPC.hosts.update,
    wrapHandler((_event: Electron.IpcMainInvokeEvent, id: string, domain: string, address: string) =>
      hostsService.updateDomain(id, domain, address)
    )
  )

  ipcMain.handle(
    IPC.hosts.remove,
    wrapHandler((_event: Electron.IpcMainInvokeEvent, ids: string[]) => hostsService.removeDomains(ids))
  )
}
