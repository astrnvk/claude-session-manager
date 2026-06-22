import { Notification } from 'electron'
import type { PipelineState } from '../shared/ipc'

export interface ResumeToastDeps {
  iconPath?: string
}

export function makeResumeToast(deps: ResumeToastDeps = {}) {
  return function showResumeToast(state: PipelineState): void {
    try {
      if (!Notification.isSupported()) return
      const step = state.current ?? '?'
      const total = state.total ?? '?'
      const n = new Notification({
        title: 'Claude resumed',
        body: `Step ${step} of ${total} is running again.`,
        icon: deps.iconPath,
      })
      n.show()
    } catch (e) {
      console.warn('[resume-toast] failed:', e)
    }
  }
}
