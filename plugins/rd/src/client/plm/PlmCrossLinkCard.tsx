import { ArrowRight } from 'lucide-react';
import { useViewer } from '../viewer';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import React from 'react';
import { useEffect, useState } from 'react';
import type { PlmBomSummaryCard, PlmOverviewResponse } from '../../shared/plm/index.js';
import { fetchPlmOverview } from './plmApi.js';

export interface PlmCrossLinkCardProps {
  productId?: string;
  readOnly?: boolean;
  productName?: string;
  feishuProjId?: string;
  bomSummary?: PlmBomSummaryCard | null;
  onNavigateToPlm: (target: { productId: string; tab?: 'bom' | 'ecn' }) => void;
}

const overviews = createViewerCache<PlmOverviewResponse>();

export function matchBomSummary(
  list: PlmBomSummaryCard[],
  opts: { productId?: string; productName?: string; feishuProjId?: string },
): PlmBomSummaryCard | null {
  if (opts.feishuProjId) {
    const byProj = list.find((b) => b.feishuProjId === opts.feishuProjId);
    if (byProj) return byProj;
  }
  if (opts.productId) {
    const exact = list.find(
      (b) => (!opts.feishuProjId || !b.feishuProjId) && b.id.toLowerCase() === opts.productId!.toLowerCase(),
    );
    if (exact) return exact;
  }
  if (!opts.feishuProjId && opts.productName) {
    const norm = opts.productName.toLowerCase().replace(/\s+/g, '');
    const matched = list.find((b) => {
      const bName = b.productName.toLowerCase().replace(/\s+/g, '');
      const bId = b.id.toLowerCase().replace(/_/g, '');
      return norm.includes(bId) || bName.includes(norm) || norm.includes(bName);
    });
    if (matched) return matched;
  }
  return null;
}

export function PlmCrossLinkCard({
  productId,
  readOnly,
  productName,
  feishuProjId,
  bomSummary: providedSummary,
  onNavigateToPlm,
}: PlmCrossLinkCardProps) {
  const viewer = useViewer();
  const [summary, setSummary] = useState<PlmBomSummaryCard | null>(
    providedSummary ?? null,
  );

  useEffect(() => {
    if (providedSummary !== undefined) {
      setSummary(providedSummary);
      return;
    }
    setSummary(null);
    let cancelled = false;
    (viewer ? overviews.refresh(viewer, 'overview', fetchPlmOverview) : fetchPlmOverview())
      .then((ov) => {
        if (cancelled) return;
        setSummary(
          matchBomSummary(ov.bomSummaries, {
            productId,
            productName,
            feishuProjId,
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [providedSummary, productId, productName, feishuProjId, viewer]);

  if (!summary) return null;

  return (
    <div className="plm-crosslink" data-plm-crosslink={summary.id}>
      <div className="plm-crosslink-head">
        <span className="plm-crosslink-title">PLM 受控基线 · {summary.productName}</span>
        {summary.openEcnCount > 0 ? (
          <span className="cs-badge cs-badge--warning">
            <i className="cs-dot" />
            {summary.openEcnCount} 项 ECN 进行中
          </span>
        ) : (
          <span className="cs-badge cs-badge--success">
            <i className="cs-dot" />
            基线受控
          </span>
        )}
      </div>

      <div className="plm-crosslink-sub">
        <span className="plm-rev">{summary.baseRev}</span>
        <span>·</span>
        <span>{summary.rowCount} 项 BOM 物料</span>
        {summary.changedCount > 0 && (
          <>
            <span>·</span>
            <span>{summary.changedCount} 项待发红线</span>
          </>
        )}
      </div>

      <div className="plm-crosslink-foot">
        <span className="plm-muted">{summary.sapStatus}</span>
        {!readOnly && <button
          type="button"
          className="plm-crosslink-btn"
          data-plm-crosslink-go={summary.id}
          onClick={() => onNavigateToPlm({ productId: summary.id, tab: 'bom' })}
        >
          前往 PLM 查看 <ArrowRight size={14} aria-hidden="true" />
        </button>}
      </div>
    </div>
  );
}
