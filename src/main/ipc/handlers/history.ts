import { ipcMain } from 'electron'
import { IPC } from '@shared/ipc-contract'
import type { DomainService } from '../../services/domainService'
import type { HistoryService } from '../../services/historyService'
import type { HostsService } from '../../services/hostsService'
import { AppErrorException, wrapHandler } from '../wrapHandler'

export function registerHistoryHandlers(
  domainService: DomainService,
  hostsService: HostsService,
  history: HistoryService
): void {
  ipcMain.handle(
    IPC.history.status,
    wrapHandler(() => Promise.resolve(history.status()))
  )

  ipcMain.handle(
    IPC.history.undo,
    wrapHandler(async () => {
      const action = history.peekUndo()
      if (!action) {
        throw new AppErrorException('NOT_FOUND', 'Nothing to undo.')
      }
      return action.kind === 'hosts' ? hostsService.undo() : domainService.undo()
    })
  )

  ipcMain.handle(
    IPC.history.redo,
    wrapHandler(async () => {
      const action = history.peekRedo()
      if (!action) {
        throw new AppErrorException('NOT_FOUND', 'Nothing to redo.')
      }
      return action.kind === 'hosts' ? hostsService.redo() : domainService.redo()
    })
  )
}
