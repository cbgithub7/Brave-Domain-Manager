import type { HostsEntry } from './hosts-types'

const PROTECTED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'localhost4',
  'localhost4.localdomain4',
  'localhost6',
  'localhost6.localdomain6',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-mcastprefix',
  'ip6-allnodes',
  'ip6-allrouters',
  'ip6-allhosts',
  'broadcasthost'
])

export interface HostsFileModel {
  bom: boolean
  newline: '\n' | '\r\n'
  trailingNewline: boolean
  lines: HostsLine[]
}

export type HostsLine =
  | { kind: 'blank'; raw: string }
  | { kind: 'comment'; raw: string }
  | { kind: 'other'; raw: string }
  | {
      kind: 'mapping'
      raw: string
      indent: string
      address: string
      gapAfterAddress: string
      hostnames: HostsHostnameToken[]
      comment: string | null
      commentPrefix: string
    }

interface HostsHostnameToken {
  hostname: string
  leading: string
}

export function isProtectedHostname(hostname: string): boolean {
  return PROTECTED_HOSTNAMES.has(hostname.trim().toLowerCase())
}

export function detectNewline(contents: string): '\n' | '\r\n' {
  return contents.includes('\r\n') ? '\r\n' : '\n'
}

export function parseHostsFile(contents: string): HostsFileModel {
  const bom = contents.charCodeAt(0) === 0xfeff
  const body = bom ? contents.slice(1) : contents
  const newline = detectNewline(body)
  const trailingNewline = body.endsWith('\n')
  const split = body.split(/\r?\n/)
  if (trailingNewline) split.pop()

  return {
    bom,
    newline,
    trailingNewline,
    lines: split.map(parseHostsLine)
  }
}

export function serializeHostsFile(model: HostsFileModel): string {
  const body = model.lines.map((line) => line.raw).join(model.newline)
  const withNewline = model.trailingNewline || model.lines.length === 0 ? body + model.newline : body
  return (model.bom ? '\uFEFF' : '') + withNewline
}

export function listHostsEntries(model: HostsFileModel): HostsEntry[] {
  const entries: HostsEntry[] = []
  model.lines.forEach((line, lineIndex) => {
    if (line.kind !== 'mapping') return
    line.hostnames.forEach((token, hostnameIndex) => {
      entries.push({
        id: `${lineIndex}:${hostnameIndex}`,
        lineIndex,
        hostnameIndex,
        address: line.address,
        hostname: token.hostname,
        comment: line.comment,
        protected: isProtectedHostname(token.hostname),
        raw: line.raw
      })
    })
  })
  return entries
}

export function findHostname(
  model: HostsFileModel,
  hostname: string
): { lineIndex: number; hostnameIndex: number } | null {
  const needle = hostname.toLowerCase()
  for (let lineIndex = 0; lineIndex < model.lines.length; lineIndex++) {
    const line = model.lines[lineIndex]
    if (line.kind !== 'mapping') continue
    const hostnameIndex = line.hostnames.findIndex((token) => token.hostname.toLowerCase() === needle)
    if (hostnameIndex !== -1) return { lineIndex, hostnameIndex }
  }
  return null
}

export function addHostsMapping(model: HostsFileModel, hostname: string, address: string): HostsFileModel {
  const mapping = parseHostsLine(`${address} ${hostname}`)
  return { ...model, trailingNewline: true, lines: [...model.lines, mapping] }
}

export function updateHostsMapping(
  model: HostsFileModel,
  lineIndex: number,
  hostnameIndex: number,
  nextHostname: string,
  nextAddress: string
): HostsFileModel {
  const line = model.lines[lineIndex]
  if (!line || line.kind !== 'mapping') {
    throw new Error('That hosts entry is no longer on the same line.')
  }
  const token = line.hostnames[hostnameIndex]
  if (!token) {
    throw new Error('That hosts entry is no longer on the same line.')
  }
  if (isProtectedHostname(token.hostname)) {
    throw new Error(`"${token.hostname}" is a protected hosts entry and cannot be edited.`)
  }

  // A shared line keeps one address. If this hostname is moving to a different
  // IP, split it onto its own `<ip> <domain>` line and leave the siblings.
  if (line.hostnames.length > 1 && nextAddress !== line.address) {
    const without = removeHostsMapping(model, lineIndex, hostnameIndex)
    return addHostsMapping(without, nextHostname, nextAddress)
  }

  const hostnames = line.hostnames.map((current, index) =>
    index === hostnameIndex ? { ...current, hostname: nextHostname } : current
  )
  const nextLine = rebuildMappingLine({ ...line, address: nextAddress, hostnames })
  const lines = model.lines.map((current, index) => (index === lineIndex ? nextLine : current))
  return { ...model, lines }
}

export function removeHostsMapping(
  model: HostsFileModel,
  lineIndex: number,
  hostnameIndex: number
): HostsFileModel {
  const line = model.lines[lineIndex]
  if (!line || line.kind !== 'mapping') {
    throw new Error('That hosts entry is no longer on the same line.')
  }
  const token = line.hostnames[hostnameIndex]
  if (!token) {
    throw new Error('That hosts entry is no longer on the same line.')
  }
  if (isProtectedHostname(token.hostname)) {
    throw new Error(`"${token.hostname}" is a protected hosts entry and cannot be removed.`)
  }

  let lines: HostsLine[]
  if (line.hostnames.length === 1) {
    lines = model.lines.filter((_, index) => index !== lineIndex)
  } else {
    const hostnames = line.hostnames.filter((_, index) => index !== hostnameIndex)
    const nextLine = rebuildMappingLine({ ...line, hostnames })
    lines = model.lines.map((current, index) => (index === lineIndex ? nextLine : current))
  }
  return { ...model, lines }
}

function parseHostsLine(raw: string): HostsLine {
  if (raw.trim() === '') return { kind: 'blank', raw }
  if (raw.trimStart().startsWith('#')) return { kind: 'comment', raw }

  const mapping = raw.match(/^(\s*)(\S+)(\s+)(.*)$/)
  if (!mapping) return { kind: 'other', raw }

  const indent = mapping[1]
  const address = mapping[2]
  const gapAfterAddress = mapping[3]
  const rest = mapping[4]
  const commentIndex = rest.indexOf('#')
  const hostPart = commentIndex === -1 ? rest : rest.slice(0, commentIndex)
  const commentPrefix = commentIndex === -1 ? '' : rest.slice(commentIndex)
  const comment = commentIndex === -1 ? null : rest.slice(commentIndex + 1).trim() || null

  const hostnames = tokenizeHostnames(hostPart)
  if (hostnames.length === 0) return { kind: 'other', raw }

  return {
    kind: 'mapping',
    raw,
    indent,
    address,
    gapAfterAddress,
    hostnames,
    comment,
    commentPrefix: commentIndex === -1 ? '' : `${hostPart.endsWith(' ') || hostPart.endsWith('\t') ? '' : ' '}${commentPrefix}`
  }
}

function tokenizeHostnames(hostPart: string): HostsHostnameToken[] {
  const tokens: HostsHostnameToken[] = []
  const pattern = /(\s*)(\S+)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(hostPart)) !== null) {
    tokens.push({ leading: match[1], hostname: match[2] })
  }
  return tokens
}

function rebuildMappingLine(
  line: Extract<HostsLine, { kind: 'mapping' }>
): Extract<HostsLine, { kind: 'mapping' }> {
  const hostText = line.hostnames
    .map((token, index) => `${index === 0 ? '' : token.leading || ' '}${token.hostname}`)
    .join('')
  const commentText = line.commentPrefix
    ? `${hostText.endsWith(' ') || hostText.endsWith('\t') ? '' : line.commentPrefix.startsWith(' ') || line.commentPrefix.startsWith('\t') ? '' : ' '}${line.commentPrefix}`
    : ''
  const raw = `${line.indent}${line.address}${line.gapAfterAddress}${hostText}${commentText}`
  return { ...line, raw }
}
