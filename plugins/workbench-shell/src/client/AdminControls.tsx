import React, { useEffect, useRef, useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { Button } from '@soundworkbench/workbench-kit';

export type Opt = readonly [string, string];

export function FilterMenu({ label, value, options, onChange }: {
  label: string; value: string; options: readonly Opt[]; onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = () => {
    const trigger = triggerRef.current;
    if (trigger && trigger.isConnected) trigger.focus();
  };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        restoreFocus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const cur = options.find(([v]) => v === value)?.[1] ?? options[0]?.[1] ?? '';
  return (
    <div ref={ref} className="sw-admin-pk">
      <button ref={triggerRef} type="button" className="sw-admin-pk-btn" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(p => !p)}>
        <span className="truncate">{cur}</span><ChevronsUpDown size={13} aria-hidden />
      </button>
      {open && (
        <div role="listbox" aria-label={label} className="sw-admin-lb">
          {options.map(([v, text]) => (
            <button key={v || '_'} type="button" role="option" aria-selected={v === value} className="sw-admin-opt"
              onClick={() => { onChange(v); setOpen(false); restoreFocus(); }}>{text}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ToggleGroup<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void;
}) {
  return (
    <div className="sw-mcp-scope-group" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <Button key={v || '_'} type="button" size="sm" variant={value === v ? 'default' : 'outline'} aria-pressed={value === v} onClick={() => onChange(v)}>{text}</Button>
      ))}
    </div>
  );
}
