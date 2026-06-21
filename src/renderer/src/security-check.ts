// src/renderer/src/security-check.ts
// Runs at renderer entry on every launch. Converts the security posture and IPC
// wiring into a deterministic, observable pass/fail. If posture is broken, makes
// the failure impossible to ignore.
const insecure: string[] = []

if (typeof (globalThis as unknown as { require?: unknown }).require !== 'undefined') {
  insecure.push('require is defined')
}
if ((window as unknown as { process?: unknown }).process !== undefined) {
  insecure.push('window.process exposed')
}
if ((window as unknown as { module?: unknown }).module !== undefined) {
  insecure.push('window.module exposed')
}
if (typeof window.api?.ping !== 'function') {
  insecure.push('window.api.ping missing')
}

if (insecure.length) {
  document.body.innerText = 'SECURITY/IPC FAILURE: ' + insecure.join(', ')
  throw new Error('Phase 1 posture check failed: ' + insecure.join(', '))
}
