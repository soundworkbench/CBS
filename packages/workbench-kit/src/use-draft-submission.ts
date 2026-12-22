import * as React from 'react'

export type DraftSubmission = void | Promise<void | boolean>

export function useDraftSubmission(editor: React.RefObject<HTMLElement | null>) {
  const [state, setState] = React.useState<'idle' | 'pending' | 'failed'>('idle')
  const active = React.useRef<symbol | null>(null)

  function reset() {
    active.current = null
    setState('idle')
  }

  async function submit(save: () => DraftSubmission | boolean, onSuccess: () => void) {
    if (active.current) return
    const attempt = Symbol()
    active.current = attempt
    let saved: void | boolean
    try {
      const result = save()
      if (typeof result === 'object' && result !== null) {
        setState('pending')
        saved = await result
      } else {
        saved = result
      }
    } catch {
      saved = false
    }

    // Escape can discard this attempt and start another edit before it settles.
    if (active.current !== attempt) return
    active.current = null
    if (saved === false) {
      setState('failed')
      editor.current?.focus()
      return
    }
    setState('idle')
    onSuccess()
  }

  return { pending: state === 'pending', failed: state === 'failed', submit, reset }
}
