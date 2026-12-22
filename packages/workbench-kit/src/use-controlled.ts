import * as React from 'react'

/** A value held here until the host supplies its own. Reports changes only. */
export function useControlled<V>(value: V | undefined, initial: V, onChange?: (value: V) => void) {
  const [local, setLocal] = React.useState<V>(initial)
  const current = value === undefined ? local : value
  return [current, (next: V) => {
    if (Object.is(next, current)) return
    setLocal(next)
    onChange?.(next)
  }] as const
}
