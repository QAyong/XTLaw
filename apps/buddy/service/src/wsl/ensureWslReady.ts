import { Buffer } from 'node:buffer'
import { BuddyAgentRunError } from '../runs/runError'
import { decodeDiagnostic, spawnWsl, wslExecutable } from './wslProcess'

type ReadyMode = 'wake' | 'probe'
const inFlight = new Map<string, Promise<void>>()

export function ensureWslReady(distribution: string, mode: ReadyMode): Promise<void> {
  if (!distribution || distribution.length > 255 || distribution.trim() !== distribution
    || distribution.startsWith('-') || /\p{Cc}/u.test(distribution) || (mode !== 'wake' && mode !== 'probe')) {
    return Promise.reject(new BuddyAgentRunError('WSL_UNAVAILABLE'))
  }
  // A negative background probe must never prevent a foreground wake.
  const key = `${mode}:${distribution.toLowerCase()}`
  const existing = inFlight.get(key)
  if (existing)
    return existing
  const pending = checkDistribution(distribution, mode).finally(() => inFlight.delete(key))
  inFlight.set(key, pending)
  return pending
}

function checkDistribution(distribution: string, mode: ReadyMode): Promise<void> {
  const wake = mode === 'wake'
  const args = wake ? ['--distribution', distribution, '--exec', '/bin/true'] : ['--list', '--running', '--quiet']
  const unavailable = new BuddyAgentRunError('WSL_UNAVAILABLE')
  return new Promise<void>((resolve, reject) => {
    let child: ReturnType<typeof spawnWsl>
    try {
      child = spawnWsl(wslExecutable(), args)
    }
    catch {
      reject(unavailable)
      return
    }
    let settled = false
    let timer: ReturnType<typeof setTimeout>
    function finish(error?: Error, stop = false) {
      if (settled)
        return
      settled = true
      clearTimeout(timer)
      if (stop) {
        try {
          child.kill('SIGKILL')
        }
        catch { /* The process may have exited already. */ }
      }
      if (error)
        reject(error)
      else
        resolve()
    }
    timer = setTimeout(() => finish(wake ? new BuddyAgentRunError('WSL_START_TIMEOUT') : unavailable, true), wake ? 10_000 : 2_000)
    let size = 0
    const collect = (stream: typeof child.stdout) => {
      const chunks: Buffer[] = []
      stream.on('error', () => finish(unavailable, true))
      stream.on('data', (chunk: Buffer) => {
        if (settled)
          return
        size += chunk.length
        if (size > 64 * 1024)
          finish(unavailable, true)
        else
          chunks.push(chunk)
      })
      return chunks
    }
    const stdout = collect(child.stdout)
    const stderr = collect(child.stderr)
    child.once('error', () => finish(unavailable))
    child.once('close', (code) => {
      if (settled)
        return
      // wsl.exe can return zero with a diagnostic. Allow only ordinary wsl: warnings on stderr.
      const warnings = decodeDiagnostic(Buffer.concat(stderr))
      const bytes = Buffer.concat(stdout)
      const output = decodeDiagnostic(bytes)
      const failed = code !== 0 || (warnings && !/^wsl:/i.test(warnings)) || /WSL_E_|Wsl\/Service\/|<\d+>WSL .*ERROR:/i.test(`${warnings}\n${output}`)
      const ready = wake
        ? !output
        : [output, bytes.toString('utf16le')].some(text => text.split(/\r?\n/).some(name => name.trim().toLowerCase() === distribution.toLowerCase()))
      finish(!failed && ready ? undefined : unavailable)
    })
  })
}
