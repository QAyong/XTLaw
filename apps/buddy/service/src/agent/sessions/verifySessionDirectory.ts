import type { ApplicationDiagnosticReporter } from '../../../../shared/diagnostics/applicationDiagnostic'
import { realpath, stat } from 'node:fs/promises'
import { platform } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { diagnosticCodeSchema } from '../../../../shared/diagnostics/applicationDiagnostic'
import { parseWslPath } from '../../../../shared/files/wslPath'
import { BuddyAgentRunError } from '../../runs/runError'
import { ensureWslReady } from '../../wsl/ensureWslReady'

interface DirectoryBinding {
  root: string
  canonicalRoot: string
}

async function verifyIdentity(directory: DirectoryBinding) {
  const canonicalRoot = await realpath(directory.root)
  if (canonicalRoot !== directory.canonicalRoot || !(await stat(canonicalRoot)).isDirectory())
    throw new BuddyAgentRunError('DIRECTORY_NOT_AUTHORIZED')
}

const transientCodes = new Set(['ENOENT', 'EIO', 'EBUSY', 'ETIMEDOUT', 'ENOTCONN', 'ENETUNREACH', 'EHOSTUNREACH', 'UNKNOWN'])

export function sessionDirectoryVerifier(preview: boolean, report: ApplicationDiagnosticReporter) {
  return async <T extends DirectoryBinding>(directory: T): Promise<T> => {
    const wsl = platform() === 'win32' && parseWslPath(directory.root)
    if (!wsl) {
      await verifyIdentity(directory)
      return directory
    }

    const start = performance.now()
    let attempt = 0
    const mode = preview ? 'probe' : 'wake'
    const diagnostic = () => ({ component: 'wsl', method: mode, attempt, durationMs: performance.now() - start })
    try {
      await ensureWslReady(wsl.distribution, mode)
      // A timed-out UNC operation cannot be cancelled. Never queue another retry behind it.
      const deadline = start + (preview ? 3_000 : 15_000)
      for (;;) {
        attempt++
        try {
          await verifyWithTimeout(directory, deadline - performance.now())
          if (!preview)
            report({ ...diagnostic(), event: 'wsl.directory.ready', level: 'info' })
          return directory
        }
        catch (error) {
          const code = errorCode(error)
          const backoff = 200 * attempt
          if (preview || attempt >= 3 || !code || !transientCodes.has(code) || performance.now() + backoff >= deadline)
            throw error
          report({ ...diagnostic(), event: 'wsl.directory.retry', level: 'debug', errorCode: code })
          await delay(backoff)
        }
      }
    }
    catch (error) {
      const failure = error instanceof BuddyAgentRunError ? error : new BuddyAgentRunError('WSL_DIRECTORY_UNAVAILABLE')
      report({ ...diagnostic(), event: attempt ? 'wsl.directory.failed' : 'wsl.readiness.failed', level: preview ? 'debug' : 'warn', errorCode: errorCode(error) ?? failure.code })
      throw failure
    }
  }
}

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? diagnosticCodeSchema.safeParse(error.code).data : undefined
}

async function verifyWithTimeout(directory: DirectoryBinding, remaining: number) {
  if (remaining <= 0)
    throw new BuddyAgentRunError('WSL_DIRECTORY_UNAVAILABLE')
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BuddyAgentRunError('WSL_DIRECTORY_UNAVAILABLE')), remaining)
  })
  try {
    await Promise.race([verifyIdentity(directory), timeout])
  }
  finally {
    clearTimeout(timer)
  }
}
