import React from 'react';
import { Overlay } from '../../ui/Overlay';
import { X } from 'lucide-react';

export function VaultSheet({ title, onClose, tools, wide, children }: {
  title: string; onClose: () => void; tools?: React.ReactNode; wide?: boolean; children: React.ReactNode;
}) {
  return <Overlay drawer dismissOnBackdrop aria-label={title} onRequestClose={onClose}
    style={{ position: 'fixed', inset: 0, background: 'rgb(0 0 0 / 18%)', display: 'flex', justifyContent: 'flex-end' }}>
    <aside className="plm-root" style={{ width: wide ? '100%' : 'min(720px, 100%)', background: 'var(--card)',
      display: 'flex', flexDirection: 'column', minWidth: 0, height: '100%', boxShadow: '0 0 28px rgb(0 0 0 / 12%)' }}>
      <header data-sheet-header-variant="ghost-b" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px' }}>
        <strong style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={title}>{title}</strong>
        {tools}
        <button type="button" aria-label="关闭" className="cs-btn" style={{ border: 0, background: 'transparent' }} onClick={onClose}><X size={18} /></button>
      </header>
      <div style={{ padding: '0 16px 20px', overflowY: 'auto', minWidth: 0, flex: 1 }}>{children}</div>
    </aside>
  </Overlay>;
}
