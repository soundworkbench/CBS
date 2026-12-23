import React, { useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Download } from 'lucide-react';
import { fetchDocumentBytes, type PreResearchDocumentMeta } from './preResearchApi';

interface FileProps {
  apiClient?: APIClientLike | null;
  doc: PreResearchDocumentMeta;
}

// srcDoc doesn't carry the HTTP response policy. Allow embedded assets and inline
// interaction while keeping external requests, forms and base URL changes blocked.
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'">`;

export function HtmlPreview({ apiClient, doc }: FileProps) {
  const [htmlSource, setSource] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setSource(undefined);
    setFailed(false);
    void fetchDocumentBytes(apiClient, doc.docKey, 'html', controller.signal).then(source => {
      if (controller.signal.aborted) return;
      if (typeof source !== 'string' || !source.trim()) throw new Error();
      setSource(source.replace(/^(\s*<!doctype html\s*>)?/i, '$&' + policy));
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [apiClient, doc.docKey, attempt]);

  return (
    <div className="pr-iframe-wrap" data-pr-html-viewport="true">
      {failed ? (
        <div className="pr-empty-box" role="alert">
          在线 HTML 视图加载失败，请重试或直接下载原件查看。
          <button type="button" className="pr-btn pr-btn--sm" onClick={() => retry(n => n + 1)}>重试加载</button>
        </div>
      ) : htmlSource === undefined ? (
        <div className="pr-empty-box" role="status">正在加载 HTML 资料…</div>
      ) : (
        <iframe className="pr-iframe" title={doc.title} sandbox="allow-scripts" srcDoc={htmlSource}
          referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

export function DownloadOriginal({ apiClient, doc, primary = false, label = '下载原件' }:
  FileProps & { primary?: boolean; label?: string }) {
  const pending = useRef<AbortController>();
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  useEffect(() => () => pending.current?.abort(), [apiClient, doc.docKey]);

  async function download() {
    const controller = new AbortController();
    pending.current = controller;
    setState('busy');
    try {
      const blob = await fetchDocumentBytes(apiClient, doc.docKey, 'download', controller.signal);
      if (controller.signal.aborted) return;
      if (!(blob instanceof Blob)) throw new Error();
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = doc.fileName || `${doc.title}.${doc.format}`;
        link.click();
      } finally {
        setTimeout(URL.revokeObjectURL.bind(URL, url), 1000);
      }
      setState('ready');
    } catch {
      if (!controller.signal.aborted) setState('failed');
    }
  }

  return (
    <button type="button" className={`pr-btn pr-btn--sm${primary ? ' pr-btn--primary' : ''}`}
      data-pr-download-original="true" disabled={state === 'busy'} onClick={download}>
      <Download size={13} aria-hidden="true" />
      {state === 'failed' ? '下载失败，重试' : state === 'busy' ? '下载中…' : label}
    </button>
  );
}
