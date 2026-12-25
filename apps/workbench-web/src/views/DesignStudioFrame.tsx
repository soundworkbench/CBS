import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkbenchViewer } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { useAPIClient } from '../nocobase-compat';
import './DesignStudioFrame.css';

export const STUDIO_IFRAME_NAME = 'cbs-design-studio-frame';
export const STUDIO_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups';

const MAX_AUTO_RETRIES = 1;

interface StudioTicketPayload {
  ticket?: unknown;
  exchangeUrl?: unknown;
  studioOrigin?: unknown;
  artifactId?: unknown;
}

type StudioTicketResponse = StudioTicketPayload & {
  data?: StudioTicketPayload;
};

interface PendingSubmission {
  id: number;
  exchangeUrl: string;
  ticket: string;
  artifactId: string | null;
}

export function parseStudioOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function extractTicketPayload(body: StudioTicketResponse | null | undefined): StudioTicketPayload | null {
  if (!body || typeof body !== 'object') return null;
  if ('ticket' in body || 'exchangeUrl' in body) return body;
  if (body.data && typeof body.data === 'object') return body.data;
  return null;
}

export interface DesignStudioFrameProps {
  studioOrigin: string;
  artifactId: string | null;
  viewer?: WorkbenchViewer | null;
}

export default function DesignStudioFrame({
  studioOrigin,
  artifactId,
  viewer = null,
}: DesignStudioFrameProps) {
  const apiClient = useAPIClient();
  const [status, setStatus] = useState<'connecting' | 'ready' | 'error'>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submission, setSubmission] = useState<PendingSubmission | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const autoRetryCountRef = useRef<number>(0);
  const submissionSeqRef = useRef<number>(0);
  const lastSubmittedIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const viewerRef = useRef<WorkbenchViewer | null>(viewer);
  viewerRef.current = viewer;

  const viewerKey = viewer?.viewerKey ?? null;

  const connectStudio = useCallback(
    async (reason: 'initial' | 'auto-retry' | 'manual-retry') => {
      abortRef.current?.abort();
      const activeViewer = viewerRef.current;
      if (activeViewer && (activeViewer.signal.aborted || !activeViewer.isCurrent())) {
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      inFlightRef.current = true;

      const onViewerAbort = () => controller.abort();
      activeViewer?.signal.addEventListener('abort', onViewerAbort, { once: true });

      setStatus('connecting');
      setErrorMessage(null);

      try {
        const response = await apiClient.request<StudioTicketResponse>({
          url: 'workbenchShell:studioTicket',
          method: 'post',
          data: { artifactId: artifactId || null },
          skipNotify: true,
          signal: controller.signal,
        });

        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          (activeViewer && !activeViewer.isCurrent())
        ) {
          return;
        }

        const payload = extractTicketPayload(response.data);
        const ticket = typeof payload?.ticket === 'string' ? payload.ticket.trim() : '';
        const exchangeUrl = typeof payload?.exchangeUrl === 'string' ? payload.exchangeUrl.trim() : '';
        const responseOrigin =
          typeof payload?.studioOrigin === 'string' ? parseStudioOrigin(payload.studioOrigin) : null;
        const exchangeOrigin = parseStudioOrigin(exchangeUrl);

        if (
          !ticket ||
          !exchangeUrl ||
          exchangeOrigin !== studioOrigin ||
          (payload?.studioOrigin !== undefined && responseOrigin !== studioOrigin)
        ) {
          setSubmission(null);
          setStatus('error');
          setErrorMessage('工坊连接校验失败，已阻止不安全的票据提交，请重试。');
          return;
        }

        const resolvedArtifactId =
          typeof payload?.artifactId === 'string' && payload.artifactId.trim()
            ? payload.artifactId.trim()
            : artifactId || null;

        const nextId = ++submissionSeqRef.current;
        setSubmission({
          id: nextId,
          exchangeUrl,
          ticket,
          artifactId: resolvedArtifactId,
        });
        setStatus('ready');
      } catch {
        if (
          !mountedRef.current ||
          controller.signal.aborted ||
          (activeViewer && !activeViewer.isCurrent())
        ) {
          return;
        }
        setSubmission(null);
        setStatus('error');
        setErrorMessage(
          reason === 'auto-retry'
            ? '工坊会话自动重连失败，请点击下方按钮重新连接。'
            : '暂时无法连接活体设计工坊，请点击下方按钮重试。',
        );
      } finally {
        activeViewer?.signal.removeEventListener('abort', onViewerAbort);
        if (abortRef.current === controller) {
          inFlightRef.current = false;
        }
      }
    },
    [apiClient, artifactId, studioOrigin, viewerKey],
  );

  useEffect(() => {
    mountedRef.current = true;
    autoRetryCountRef.current = 0;
    void connectStudio('initial');
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
    };
  }, [connectStudio]);

  useEffect(() => {
    const activeViewer = viewerRef.current;
    if (!activeViewer) return;
    const onAbort = () => {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      setSubmission(null);
    };
    if (activeViewer.signal.aborted) {
      onAbort();
      return;
    }
    activeViewer.signal.addEventListener('abort', onAbort, { once: true });
    return () => {
      activeViewer.signal.removeEventListener('abort', onAbort);
    };
  }, [viewerKey]);

  useEffect(() => {
    if (!submission || submission.id === lastSubmittedIdRef.current) return;
    const form = formRef.current;
    if (!form) return;

    if (parseStudioOrigin(submission.exchangeUrl) !== studioOrigin) {
      setSubmission(null);
      setStatus('error');
      setErrorMessage('工坊连接校验失败，已阻止不安全的票据提交，请重试。');
      return;
    }

    lastSubmittedIdRef.current = submission.id;
    form.submit();
  }, [submission, studioOrigin]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow || event.origin !== studioOrigin) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if ((data as { type?: unknown }).type !== 'studio:session_expired') return;
      if (inFlightRef.current) return;

      if (autoRetryCountRef.current < MAX_AUTO_RETRIES) {
        autoRetryCountRef.current += 1;
        void connectStudio('auto-retry');
        return;
      }

      setSubmission(null);
      setStatus('error');
      setErrorMessage('工坊会话已过期，自动重连次数已达上限，请手动重新连接。');
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [studioOrigin, connectStudio]);

  const handleManualReconnect = useCallback(() => {
    autoRetryCountRef.current = 0;
    void connectStudio('manual-retry');
  }, [connectStudio]);

  return (
    <div className="sw-design-studio-shell" data-sw-view="design-studio">
      {submission ? (
        <form
          ref={formRef}
          method="POST"
          action={submission.exchangeUrl}
          target={STUDIO_IFRAME_NAME}
          style={{ display: 'none' }}
          aria-hidden="true"
        >
          <input type="hidden" name="ticket" value={submission.ticket} />
          {submission.artifactId ? (
            <input type="hidden" name="artifactId" value={submission.artifactId} />
          ) : null}
        </form>
      ) : null}

      {status === 'error' ? (
        <div className="sw-design-studio-state" role="alert">
          <h2 className="sw-design-studio-state-title">活体设计工坊暂不可用</h2>
          <p className="sw-design-studio-state-desc">
            {errorMessage ?? '暂时无法连接活体设计工坊，请重新连接。'}
          </p>
          <button
            type="button"
            className="sw-design-studio-retry"
            onClick={handleManualReconnect}
          >
            重新连接工坊
          </button>
        </div>
      ) : null}

      <iframe
        ref={iframeRef}
        name={STUDIO_IFRAME_NAME}
        title="活体设计工坊"
        sandbox={STUDIO_IFRAME_SANDBOX}
        className="sw-design-studio-iframe"
        hidden={status === 'error'}
      />
    </div>
  );
}
