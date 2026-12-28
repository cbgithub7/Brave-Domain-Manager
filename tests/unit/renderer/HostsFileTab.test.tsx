import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HostsFileTab } from '../../../src/renderer/src/features/hosts/HostsFileTab'
import { FeedbackLogProvider } from '../../../src/renderer/src/features/feedback/FeedbackLogContext'

const listedEntries = [
  {
    id: '1:0',
    lineIndex: 1,
    hostnameIndex: 0,
    address: '127.0.0.1',
    hostname: 'localhost',
    comment: null,
    protected: true,
    raw: '127.0.0.1 localhost'
  },
  {
    id: '2:0',
    lineIndex: 2,
    hostnameIndex: 0,
    address: '0.0.0.0',
    hostname: 'ads.example.com',
    comment: 'tracker',
    protected: false,
    raw: '0.0.0.0 ads.example.com # tracker'
  }
]

function renderHostsTab(): ReturnType<typeof render> {
  return render(
    <FeedbackLogProvider>
      <HostsFileTab />
    </FeedbackLogProvider>
  )
}

describe('HostsFileTab', () => {
  beforeEach(() => {
    window.api = {
      hosts: {
        list: vi.fn().mockResolvedValue({
          ok: true,
          data: { path: 'C:\\Windows\\System32\\drivers\\etc\\hosts', entries: listedEntries }
        }),
        add: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            added: [{ ...listedEntries[1], id: '3:0', hostname: 'new-domain.com' }],
            skipped: [],
            history: { canUndo: true, canRedo: false, undoLabel: 'Add new-domain.com to hosts', redoLabel: null }
          }
        }),
        update: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            updated: { ...listedEntries[1], hostname: 'safe.example.com' },
            history: {
              canUndo: true,
              canRedo: false,
              undoLabel: 'Edit hosts ads.example.com to safe.example.com',
              redoLabel: null
            }
          }
        }),
        remove: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            removed: ['2:0'],
            failed: [],
            history: { canUndo: true, canRedo: false, undoLabel: 'Remove ads.example.com from hosts', redoLabel: null }
          }
        })
      }
    } as never
  })

  it('renders the current hosts file entries, including localhost', async () => {
    renderHostsTab()
    await waitFor(() => expect(screen.getByText('ads.example.com')).toBeInTheDocument())
    expect(screen.getByText('localhost')).toBeInTheDocument()
    expect(screen.getByText('0.0.0.0')).toBeInTheDocument()
    expect(screen.getByDisplayValue('127.0.0.1')).toBeInTheDocument()
    expect(screen.getByText('C:\\Windows\\System32\\drivers\\etc\\hosts')).toBeInTheDocument()
  })

  it('adds a domain through hosts.add with the default home IP and refetches', async () => {
    const user = userEvent.setup()
    renderHostsTab()
    await waitFor(() => expect(screen.getByText('ads.example.com')).toBeInTheDocument())

    await user.type(screen.getByPlaceholderText('example.com'), 'new-domain.com')
    await user.click(screen.getByRole('button', { name: 'Add domain' }))

    await waitFor(() => expect(window.api.hosts.add).toHaveBeenCalledWith('new-domain.com', '127.0.0.1'))
    expect(window.api.hosts.list).toHaveBeenCalledTimes(2)
  })

  it('saves an in-place edit of an existing domain', async () => {
    const user = userEvent.setup()
    renderHostsTab()
    await waitFor(() => expect(screen.getByText('ads.example.com')).toBeInTheDocument())

    const row = screen.getByText('ads.example.com').closest('li')!
    await user.click(row.querySelector('button:not([disabled])') as HTMLButtonElement)
    const editField = screen.getByDisplayValue('ads.example.com')
    await user.clear(editField)
    await user.type(editField, 'safe.example.com')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(window.api.hosts.update).toHaveBeenCalledWith('2:0', 'safe.example.com', '0.0.0.0'))
  })

  it('does not allow editing or removing a protected localhost entry', async () => {
    renderHostsTab()
    await waitFor(() => expect(screen.getByText('localhost')).toBeInTheDocument())
    const row = screen.getByText('localhost').closest('li')!
    const buttons = Array.from(row.querySelectorAll('button'))
    expect(buttons.every((button) => button.disabled)).toBe(true)
  })
})
