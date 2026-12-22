import { ArrowRight } from 'lucide-react';
import React from 'react';
import { useEffect, useState } from 'react';
import { fetchTrReadiness } from './plmApi.js';
import { injectPlmUiStyles } from './plm-ui.theme';
import { injectPlmTrReadinessStyles } from './plm-tr-readiness.theme';

injectPlmUiStyles();
injectPlmTrReadinessStyles();
import type {
  PlmTrReadinessCheckItem,
  PlmTrReadinessResponse,
} from '../../shared/plm/index.js';

export interface PlmTrReadinessCardProps {
  projectId: string;
  nodeKey?: string;
  stage: string;
  readOnly?: boolean;
  material?: string;
  onJumpPlm?: (target: { tab: string; subTab?: string; productId?: string }) => void;
}

function getStatusDotClass(status: PlmTrReadinessCheckItem['status']): string {
  if (status === 'pass') return 'plm-health-dot plm-health-dot--fresh';
  if (status === 'warn') return 'plm-health-dot plm-health-dot--warn';
  return 'plm-health-dot plm-health-dot--alert';
}

export function PlmTrReadinessCard({
  projectId,
  nodeKey,
  stage,
  readOnly,
  material,
  onJumpPlm,
}: PlmTrReadinessCardProps) {
  const [data, setData] = useState<PlmTrReadinessResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setData(null);
    fetchTrReadiness({ projectId, material, nodeKey, stage })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, material, nodeKey, stage]);

  if (loading && !data) {
    return (
      <div className="plm-tr-card" data-plm-tr-readiness="loading">
        <div className="plm-tr-head">
          <span className="plm-crosslink-title">PLM 齐套核验（TR / DCP）</span>
          <span className="plm-muted">核验中…</span>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const overallBadge =
    data.overallStatus === 'pass'
      ? { cls: 'cs-badge cs-badge--success', text: `齐套通过 ${data.passedCount}/${data.totalCount}` }
      : data.overallStatus === 'warn'
        ? { cls: 'cs-badge cs-badge--warning', text: `待关注 ${data.passedCount}/${data.totalCount}` }
        : { cls: 'cs-badge cs-badge--danger', text: `存在阻塞 ${data.passedCount}/${data.totalCount}` };

  return (
    <div className="plm-tr-card" data-plm-tr-readiness={data.material || projectId}>
      <div className="plm-tr-head">
        <span className="plm-crosslink-title">PLM 齐套核验（{data.totalCount} 项核验）</span>
        <span className={overallBadge.cls}>
          <i className="cs-dot" />
          {overallBadge.text}
        </span>
      </div>

      <div className="plm-tr-list">
        {data.checks.map((chk) => (
          <button
            key={chk.key}
            type="button"
            className="plm-tr-row"
            disabled={readOnly}
            title={chk.detail}
            onClick={() =>
              onJumpPlm?.({
                tab: chk.jumpTab,
                subTab: chk.jumpSubTab,
                productId: data.material || material,
              })
            }
          >
            <span className="plm-tr-row-top">
              <span className="plm-tr-row-left">
                <i className={getStatusDotClass(chk.status)} />
                <span className="plm-tr-label">{chk.label}</span>
              </span>
              {!readOnly && <ArrowRight className="plm-tr-arrow" size={14} aria-hidden="true" />}
            </span>
            <span className="plm-tr-detail">{chk.detail}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
