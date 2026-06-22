// src/main/orphan-detect.ts
// Windows pid-liveness probe and process-tree killer.
// Both functions validate the pid before calling exec to prevent command injection.
import { exec } from 'node:child_process'

/**
 * Returns true if a process with the given pid exists AND its image name is
 * powershell.exe.  The image-name check guards against pid reuse by an
 * unrelated process — if a different executable has inherited the pid, we treat
 * the original pipeline as dead.
 *
 * Invalid pids (non-integer, non-positive, NaN) resolve to false without
 * executing any shell command.
 */
export function isPidAlive(pid: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve(false)
    const cmd = `tasklist /FI "PID eq ${pid}" /FO CSV /NH`
    exec(cmd, (err, stdout) => {
      if (err) return resolve(false)
      // tasklist prints "INFO: No tasks are running..." to stdout when pid not found
      if (/no tasks/i.test(stdout)) return resolve(false)
      // Only treat the pid as alive when the image is powershell.exe
      resolve(/powershell\.exe/i.test(stdout))
    })
  })
}

/**
 * Kill the process tree rooted at pid via `taskkill /PID N /T /F`.
 * "not found" or exit code 128 in the error message means the process is
 * already gone — treat this as a successful kill.
 *
 * Invalid pids resolve to { ok: false, error: 'invalid pid' } without
 * executing any shell command.
 */
export function killTree(pid: number): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) return resolve({ ok: false, error: 'invalid pid' })
    const cmd = `taskkill /PID ${pid} /T /F`
    exec(cmd, (err) => {
      if (err) {
        const msg = err.message ?? ''
        // "not found" or exit 128 = process already gone; treat as success
        if (/not found|128/i.test(msg)) return resolve({ ok: true })
        return resolve({ ok: false, error: msg })
      }
      resolve({ ok: true })
    })
  })
}
