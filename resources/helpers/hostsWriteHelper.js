// Runs elevated, via the same registry-write-helper.exe (manifest-patched
// node.exe) used for registry writes. Plain CommonJS, not part of the TS
// build: this is a standalone artifact.
//
// Reads { path, contents } from argv[2], writes contents to the hosts file,
// and writes a result JSON to argv[3]. The path is checked so this helper
// cannot be used as a generic elevated file writer. Environment variables
// are not trusted here: Start-Process -Verb RunAs does not reliably inherit
// the unelevated parent's env.
const fs = require('fs')

const DEFAULT_HOSTS_PATH = 'C:\\Windows\\System32\\drivers\\etc\\hosts'

function normalize(filePath) {
  return String(filePath).replace(/\//g, '\\').toLowerCase()
}

async function main() {
  const [payloadPath, resultPath] = process.argv.slice(2)
  if (!payloadPath || !resultPath) {
    console.error('usage: hostsWriteHelper.js <payloadPath> <resultPath>')
    process.exit(1)
  }

  const payload = JSON.parse(fs.readFileSync(payloadPath, 'utf-8'))
  const { path: hostsPath, contents } = payload
  if (!hostsPath || typeof contents !== 'string') {
    throw new Error('Hosts write payload must include path and contents.')
  }
  if (normalize(hostsPath) !== normalize(DEFAULT_HOSTS_PATH)) {
    throw new Error('Refusing to write a path that is not the hosts file.')
  }

  fs.writeFileSync(hostsPath, contents, 'utf-8')
  fs.writeFileSync(resultPath, JSON.stringify({ results: [{ name: 'hosts', ok: true }] }))
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    try {
      const resultPath = process.argv[3]
      if (resultPath) {
        fs.writeFileSync(
          resultPath,
          JSON.stringify({ results: [], fatalError: err && err.message ? err.message : String(err) })
        )
      }
    } catch {
      // best-effort; the parent will see a missing result file
    }
    process.exit(1)
  })
