import React from 'react';
import { Box, Cpu, FileText, Lock, Terminal } from 'lucide-react';
import { domainOf } from './directory';
import { getAuthHeaders } from '../../api/workbenchApi';
import { getPlmVaultDownloadUrl } from '../plmApi';
import { previewKind } from '../../../shared/drawingPreview';
import type { PlmVaultFile } from '../../../shared/plm/vault';

export function requestPreview(id: string, query: URLSearchParams, signal: AbortSignal) {
  return fetch(getPlmVaultDownloadUrl(id) + '&' + query, {
    signal, credentials: 'include', headers: getAuthHeaders(),
  });
}

export function encryptedHint(file: PlmVaultFile) {
  return /terminal-lock|E-SafeNet|密文隔离|终端加密|待明文替换/i.test(file.note || '') || /\.cry$/i.test(file.fileName);
}

export function VaultThumbnail({ file, name, small, isolated, onEncrypted }: {
  file?: PlmVaultFile; name: string; small?: boolean; isolated?: boolean; onEncrypted?: (id: string) => void;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [image, setImage] = React.useState('');
  const kind = previewKind(name);
  const id = file?.fileId;
  React.useEffect(() => {
    setImage('');
    if (!id || isolated || !ref.current || !window.IntersectionObserver || !['image', 'model', 'pdf'].includes(kind ?? '')) return;
    const controller = new AbortController();
    let url = '';
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      // Only visible tiles consult the protected preview. Do not retain model or PDF bodies.
      void requestPreview(id, new URLSearchParams({ preview: 'file' }), controller.signal).then(async res => {
        if (controller.signal.aborted) return;
        if (res.ok && res.headers.get('X-RD-Preview-Encrypted') === 'terminal-lock') onEncrypted?.(id);
        if (res.ok && kind === 'image' && /^image\/(png|jpeg|webp|gif|bmp)\b/.test(res.headers.get('Content-Type') ?? '')) {
          const blob = await res.blob();
          if (!controller.signal.aborted) setImage(url = URL.createObjectURL(blob));
        } else await res.body?.cancel();
      }).catch(() => { /* Type artwork remains available when the preview is restricted. */ });
    });
    observer.observe(ref.current);
    return () => {
      controller.abort();
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, kind, isolated, onEncrypted]);
  const domain = domainOf(name, file?.fileCategory);
  const Icon = isolated ? Lock : domain === '硬件' ? Cpu : domain === '固件' ? Terminal :
    domain === '文档' || kind === 'pdf' ? FileText : Box;
  const label = isolated ? '密文隔离 · 待明文替换' : [domain, name.split('.').pop()?.toUpperCase().slice(0, 10)].join(' · ');
  return <span ref={ref} title={label} aria-label={label} style={{
    width: small ? 36 : '100%', height: small ? 36 : undefined, aspectRatio: small ? '1' : '16 / 10',
    borderRadius: small ? 7 : 0, background: 'var(--muted)', color: 'var(--muted-foreground)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column',
    fontSize: 12, gap: 10, flexShrink: 0, position: 'relative',
  }}>
    {image && !isolated ? <img alt="" src={image} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
      : <><Icon size={small ? 20 : 48} strokeWidth={1.4} />{!small && label}</>}
  </span>;
}
