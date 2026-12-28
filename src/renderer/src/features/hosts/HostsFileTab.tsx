import Fuse from 'fuse.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { HostsEntry } from '@shared/hosts-types'
import { DEFAULT_HOSTS_ADDRESS } from '@shared/hosts-types'
import type { HistoryStatus } from '@shared/history-types'
import { validateDomain } from '@shared/domainValidation'
import { validateIp } from '@shared/ipValidation'
import { Button } from '../../components/Button'
import { TextField } from '../../components/TextField'
import { useFeedbackLog } from '../feedback/FeedbackLogContext'
import styles from './HostsFileTab.module.css'

interface HostsFileTabProps {
  /** Bump this to force a refetch (e.g. after undo/redo). */
  refreshSignal?: number
  /** Called with the fresh history status after a successful add/edit/remove. */
  onMutated?: (status: HistoryStatus) => void
}

export function HostsFileTab({ refreshSignal, onMutated }: HostsFileTabProps): JSX.Element {
  const [entries, setEntries] = useState<HostsEntry[] | null>(null)
  const [hostsPath, setHostsPath] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [newDomain, setNewDomain] = useState('')
  const [newAddress, setNewAddress] = useState(DEFAULT_HOSTS_ADDRESS)
  const [searchQuery, setSearchQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDomain, setEditDomain] = useState('')
  const [editAddress, setEditAddress] = useState(DEFAULT_HOSTS_ADDRESS)
  const [busy, setBusy] = useState(false)
  const feedback = useFeedbackLog()

  const refresh = useCallback(async () => {
    const result = await window.api.hosts.list()
    if (result.ok) {
      setEntries(result.data.entries)
      setHostsPath(result.data.path)
      setError(null)
    } else {
      setError(result.error.message)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh, refreshSignal])

  const fuse = useMemo(
    () => new Fuse(entries ?? [], { keys: ['hostname', 'address'], threshold: 0.4 }),
    [entries]
  )

  const displayedEntries = useMemo(() => {
    if (!entries) return []
    if (!searchQuery.trim()) return entries
    return fuse.search(searchQuery).map((result) => result.item)
  }, [entries, fuse, searchQuery])

  const handleAdd = async (): Promise<void> => {
    const domain = newDomain.trim()
    const address = newAddress.trim()
    if (!domain) return

    const ip = validateIp(address)
    if (!ip.valid) {
      setError(ip.reason)
      feedback.push('error', ip.reason)
      return
    }
    const domainCheck = validateDomain(domain)
    if (!domainCheck.valid) {
      setError(domainCheck.reason)
      feedback.push('warn', domainCheck.reason)
      return
    }

    setBusy(true)
    setError(null)
    const result = await window.api.hosts.add(domain, ip.cleaned)
    setBusy(false)

    if (result.ok) {
      if (result.data.skipped.length > 0) {
        const message = result.data.skipped.map((s) => `${s.domain}: ${s.reason}`).join(' ')
        setError(message)
        feedback.push('warn', message)
      }
      if (result.data.added.length > 0) {
        setNewDomain('')
        feedback.push('success', `Added ${result.data.added[0].address} ${result.data.added[0].hostname} to the hosts file.`)
      }
      onMutated?.(result.data.history)
      await refresh()
    } else {
      setError(result.error.message)
      feedback.push('error', result.error.message)
    }
  }

  const handleRemove = async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return
    setBusy(true)
    setError(null)
    const result = await window.api.hosts.remove(ids)
    setBusy(false)

    if (result.ok) {
      if (result.data.failed.length > 0) {
        const message = result.data.failed.map((f) => f.reason).join(' ')
        setError(message)
        feedback.push('error', message)
      }
      if (result.data.removed.length > 0) {
        if (result.data.removed.length === 1) {
          const removed = entries?.find((entry) => entry.id === result.data.removed[0])
          feedback.push('success', `Removed ${removed?.hostname ?? 'hosts entry'}.`)
        } else {
          feedback.push('success', `Removed ${result.data.removed.length} hosts entries.`)
        }
      }
      setSelected(new Set())
      setEditingId(null)
      onMutated?.(result.data.history)
      await refresh()
    } else {
      setError(result.error.message)
      feedback.push('error', result.error.message)
    }
  }

  const startEdit = (entry: HostsEntry): void => {
    setEditingId(entry.id)
    setEditDomain(entry.hostname)
    setEditAddress(entry.address)
    setError(null)
  }

  const handleSaveEdit = async (): Promise<void> => {
    if (!editingId) return
    const domain = editDomain.trim()
    const address = editAddress.trim()
    if (!domain) return

    const ip = validateIp(address)
    if (!ip.valid) {
      setError(ip.reason)
      feedback.push('error', ip.reason)
      return
    }

    setBusy(true)
    setError(null)
    const result = await window.api.hosts.update(editingId, domain, ip.cleaned)
    setBusy(false)

    if (result.ok) {
      feedback.push(
        'success',
        `Updated hosts entry to ${result.data.updated.address} ${result.data.updated.hostname}.`
      )
      setEditingId(null)
      onMutated?.(result.data.history)
      await refresh()
    } else {
      setError(result.error.message)
      feedback.push('error', result.error.message)
    }
  }

  const toggleSelected = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className={styles.shell}>
      <div className={styles.intro}>
        <p>
          Current mappings from the Windows hosts file
          {hostsPath ? (
            <>
              {' '}
              (<span className={styles.path}>{hostsPath}</span>)
            </>
          ) : null}
          . New lines are written as <span className={styles.mono}>&lt;ip&gt; &lt;domain&gt;</span>, with the
          IP defaulting to <span className={styles.mono}>{DEFAULT_HOSTS_ADDRESS}</span>. Comments, localhost,
          and unrelated lines are preserved. Saving an add, edit, or remove asks for administrator approval.
        </p>
      </div>

      <div className={styles.toolbar}>
        <TextField
          className={styles.searchField}
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search hosts entries…"
          title="Fuzzy search the hosts file entries"
        />
        <TextField
          className={styles.ipField}
          mono
          value={newAddress}
          onChange={(event) => setNewAddress(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleAdd()
          }}
          placeholder={DEFAULT_HOSTS_ADDRESS}
          disabled={busy}
          title="IP address to place ahead of the domain"
        />
        <TextField
          className={styles.addField}
          mono
          value={newDomain}
          onChange={(event) => setNewDomain(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') handleAdd()
          }}
          placeholder="example.com"
          disabled={busy}
          title="Enter a domain to add to the hosts file"
        />
        <Button
          variant="primary"
          onClick={handleAdd}
          disabled={busy || !newDomain.trim() || !newAddress.trim()}
          title="Add this IP and domain"
        >
          Add domain
        </Button>
      </div>

      {error && <p className={styles.error}>{error}</p>}

      {entries === null ? (
        <p className={styles.empty}>Loading hosts file entries…</p>
      ) : entries.length === 0 ? (
        <p className={styles.empty}>No host mappings are currently in the hosts file.</p>
      ) : (
        <>
          <div className={styles.summary}>
            <span>
              {searchQuery.trim()
                ? `${displayedEntries.length} of ${entries.length} match`
                : `${entries.length} hosts entr${entries.length === 1 ? 'y' : 'ies'}`}
            </span>
            <span className={styles.spacer} />
            <Button
              onClick={() => handleRemove(Array.from(selected))}
              disabled={busy || selected.size === 0}
              title="Delete all checked hosts entries"
            >
              Delete selected ({selected.size})
            </Button>
          </div>
          <ul className={styles.list}>
            {displayedEntries.map((entry) => (
              <li key={entry.id} className={styles.row}>
                {editingId === entry.id ? (
                  <div className={styles.editRow}>
                    <TextField
                      className={styles.ipField}
                      mono
                      value={editAddress}
                      onChange={(event) => setEditAddress(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') handleSaveEdit()
                        if (event.key === 'Escape') setEditingId(null)
                      }}
                      disabled={busy}
                      title="Edit this hosts IP"
                    />
                    <TextField
                      className={styles.editField}
                      mono
                      value={editDomain}
                      onChange={(event) => setEditDomain(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') handleSaveEdit()
                        if (event.key === 'Escape') setEditingId(null)
                      }}
                      disabled={busy}
                      title="Edit this hosts domain"
                      autoFocus
                    />
                    <Button
                      variant="primary"
                      onClick={handleSaveEdit}
                      disabled={busy || !editDomain.trim() || !editAddress.trim()}
                    >
                      Save
                    </Button>
                    <Button onClick={() => setEditingId(null)} disabled={busy}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <>
                    <label className={styles.rowLabel}>
                      <input
                        type="checkbox"
                        checked={selected.has(entry.id)}
                        disabled={entry.protected}
                        onChange={() => toggleSelected(entry.id)}
                      />
                      <span className={styles.address}>{entry.address}</span>
                      <span>{entry.hostname}</span>
                      {entry.comment && <span className={styles.comment}># {entry.comment}</span>}
                      {entry.protected && <span className={styles.protected}>protected</span>}
                    </label>
                    <div className={styles.rowActions}>
                      <Button
                        onClick={() => startEdit(entry)}
                        disabled={busy || entry.protected}
                        title={entry.protected ? 'Protected hosts entries cannot be edited' : `Edit ${entry.hostname}`}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => handleRemove([entry.id])}
                        disabled={busy || entry.protected}
                        title={
                          entry.protected ? 'Protected hosts entries cannot be removed' : `Remove ${entry.hostname}`
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
