import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { RefreshCw } from 'lucide-react';
import type {
  InsightsReconcileRequest,
  InsightsReconcileStatusResponse,
  InsightsReconcileSummary,
} from '../../shared/wave2-ops/index';
import {
  fetchInsightsReconcileStatus,
  runInsightsReconcileApi,
  useWave2OpsAuth,
  Wave2OpsApiError,
} from './wave2OpsApi';

const TOKENS = {
  brand: 'var(--cs-brand)',
  border: 'var(--cs-border-subtle)',
  surface: 'var(--cs-surface)',
  surfaceMuted: 'var(--cs-subtle)',
  textPrimary: 'var(--cs-text-heading)',
  textSecondary: 'var(--cs-muted)',
  danger: 'var(--cs-danger-fg)',
  warning: 'var(--cs-warning-fg)',
  success: 'var(--cs-success-fg)',
  info: 'var(--cs-info-fg)',
  neutral: 'var(--cs-muted)',
} as const;

const BORDER_1PX = `1px solid ${TOKENS.border}`;

export interface InsightsReconcileBarProps {
  apiClient?: APIClientLike | null;
  initialStatus?: InsightsReconcileStatusResponse | null;
  buttonVariant?: 'primary' | 'secondary';
  onReconciled?: (summary: InsightsReconcileSummary) => void;
  onFetchStatus?: () => Promise<InsightsReconcileStatusResponse>;
  onRunReconcile?: (req?: InsightsReconcileRequest) => Promise<InsightsReconcileSummary>;
}

function formatReconcileTime(iso: string | null | undefined): string {
  if (!iso) return '尚未执行自动对账';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function MetricPill({
  label,
  value,
  dotColor,
  testId,
}: {
  label: string;
  value: number;
  dotColor: string;
  testId: string;
}) {
  return (
    <span
      data-testid={testId}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '2px 9px',
        border: BORDER_1PX,
        borderRadius: 999,
        background: TOKENS.surfaceMuted,
        color: TOKENS.textPrimary,
        fontSize: 12,
        fontWeight: 500,
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          background: dotColor,
          flexShrink: 0,
        }}
      />
      <span style={{ color: TOKENS.textSecondary }}>{label}</span>
      <strong>{value}</strong>
    </span>
  );
}

export function InsightsReconcileBar({
  apiClient,
  initialStatus = null,
  buttonVariant = 'primary',
  onReconciled,
  onFetchStatus,
  onRunReconcile,
}: InsightsReconcileBarProps) {
  useWave2OpsAuth(apiClient);

  const [lastRun, setLastRun] = useState<InsightsReconcileSummary | null>(
    initialStatus?.lastRun ?? null,
  );
  const [cooldownSec, setCooldownSec] = useState<number>(
    initialStatus?.cooldownRemainingSec ?? 0,
  );
  const [running, setRunning] = useState<boolean>(Boolean(initialStatus?.inFlight));
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'danger' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (initialStatus !== null) return;
    let cancelled = false;
    const loader = onFetchStatus ?? fetchInsightsReconcileStatus;
    loader()
      .then((res) => {
        if (cancelled) return;
        setLastRun(res.lastRun ?? null);
        setCooldownSec(res.cooldownRemainingSec ?? 0);
        setRunning(Boolean(res.inFlight));
      })
      .catch(() => {
        // Non-blocking initial status load
      });
    return () => {
      cancelled = true;
    };
  }, [initialStatus, onFetchStatus]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const handleRun = useCallback(async () => {
    if (running || cooldownSec > 0) return;
    setRunning(true);
    setFeedback(null);
    try {
      const executor = onRunReconcile ?? runInsightsReconcileApi;
      const summary = await executor({ trigger: 'manual' });
      setLastRun(summary);
      setCooldownSec(60);
      setFeedback({
        tone: 'success',
        text: `三源对账完成：新增 ${summary.added} 条缺口，自动转待核验 ${summary.autoResolvedToVerifying} 条，仍未闭环 ${summary.stillOpen} 条。`,
      });
      onReconciled?.(summary);
    } catch (err: unknown) {
      if (err instanceof Wave2OpsApiError && err.code === 'RECONCILE_COOLDOWN') {
        const rem = Number(err.details?.cooldownRemainingSec ?? 60);
        setCooldownSec(Number.isFinite(rem) && rem > 0 ? rem : 60);
        setFeedback({ tone: 'info', text: err.message });
      } else {
        const msg = errorText(err, '三源对账执行失败，请稍后重试');
        setFeedback({ tone: 'danger', text: msg });
      }
    } finally {
      setRunning(false);
    }
  }, [cooldownSec, onReconciled, onRunReconcile, running]);

  const statusDot = running
    ? TOKENS.info
    : lastRun
      ? lastRun.added > 0
        ? TOKENS.warning
        : TOKENS.success
      : TOKENS.neutral;

  const buttonDisabled = running || cooldownSec > 0;

  return (
    <section
      aria-label="三源自动对账状态条"
      data-wave2-reconcile-bar="true"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 14px',
        background: TOKENS.surface,
        border: BORDER_1PX,
        borderRadius: 10,
        color: TOKENS.textPrimary,
        fontSize: 13,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            minWidth: 0,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontWeight: 600,
              color: TOKENS.textPrimary,
              whiteSpace: 'nowrap',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: statusDot,
                flexShrink: 0,
              }}
            />
            <span>SAP × 营销 × 规划三源对账</span>
          </span>

          <span
            data-testid="reconcile-last-time"
            style={{
              fontSize: 12,
              color: TOKENS.textSecondary,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            上次对账：{formatReconcileTime(lastRun?.reconciledAt)}
          </span>

          {lastRun ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <MetricPill
                testId="reconcile-count-added"
                label="新增"
                value={lastRun.added}
                dotColor={lastRun.added > 0 ? TOKENS.warning : TOKENS.neutral}
              />
              <MetricPill
                testId="reconcile-count-verifying"
                label="自动转待核验"
                value={lastRun.autoResolvedToVerifying}
                dotColor={lastRun.autoResolvedToVerifying > 0 ? TOKENS.success : TOKENS.neutral}
              />
              <MetricPill
                testId="reconcile-count-still-open"
                label="仍未闭环"
                value={lastRun.stillOpen}
                dotColor={lastRun.stillOpen > 0 ? TOKENS.info : TOKENS.neutral}
              />
              <MetricPill
                testId="reconcile-count-unchanged"
                label="历史保留"
                value={lastRun.unchanged}
                dotColor={TOKENS.neutral}
              />
            </div>
          ) : null}
        </div>

        <button
          type="button"
          data-testid="reconcile-trigger-btn"
          disabled={buttonDisabled}
          onClick={handleRun}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            height: 32,
            padding: '0 13px',
            border:
              buttonDisabled || buttonVariant === 'secondary'
                ? BORDER_1PX
                : `1px solid ${TOKENS.brand}`,
            borderRadius: 7,
            background: buttonDisabled
              ? TOKENS.surfaceMuted
              : buttonVariant === 'secondary'
                ? TOKENS.surface
                : TOKENS.brand,
            color: buttonDisabled
              ? TOKENS.textSecondary
              : buttonVariant === 'secondary'
                ? TOKENS.textPrimary
                : 'var(--cs-on-brand)',
            fontSize: 12.5,
            fontWeight: 500,
            cursor: buttonDisabled ? 'not-allowed' : 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <RefreshCw size={14} strokeWidth={1.8} />
          <span>
            {running
              ? '对账核验中…'
              : cooldownSec > 0
                ? `冷却中 (${cooldownSec}s)`
                : '一键重新三源对账'}
          </span>
        </button>
      </div>

      {feedback ? (
        <div
          role={feedback.tone === 'danger' ? 'alert' : 'status'}
          data-testid="reconcile-feedback"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 10px',
            border: BORDER_1PX,
            borderRadius: 7,
            background: TOKENS.surfaceMuted,
            color: TOKENS.textPrimary,
            fontSize: 12,
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background:
                feedback.tone === 'danger'
                  ? TOKENS.danger
                  : feedback.tone === 'success'
                    ? TOKENS.success
                    : TOKENS.info,
              flexShrink: 0,
            }}
          />
          <span>{feedback.text}</span>
        </div>
      ) : null}
    </section>
  );
}
