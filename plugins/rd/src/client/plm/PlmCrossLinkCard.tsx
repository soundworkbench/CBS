import React from 'react';
import { useEffect, useState } from 'react';
import type { PlmBomSummaryCard, PlmOverviewResponse } from '../../shared/plm/index.js';
import { fetchPlmOverview } from './plmApi.js';

export interface PlmCrossLinkCardProps {
  productId?: string;
  productName?: string;
  feishuProjId?: string;
  bomSummary?: PlmBomSummaryCard | null;
  onNavigateToPlm: (target: { productId: string; tab?: 'bom' | 'ecn' }) => void;
}

let cachedOverview: { data: PlmOverviewResponse; ts: number } | null = null;
let inflightOverview: Promise<PlmOverviewResponse> | null = null;

function loadCachedOverview(): Promise<PlmOverviewResponse> {
  const now = Date.now();
  if (cachedOverview && now - cachedOverview.ts < 30_000) {
    return Promise.resolve(cachedOverview.data);
  }
  if (!inflightOverview) {
    inflightOverview = fetchPlmOverview()
      .then((data) => {
        cachedOverview = { data, ts: Date.now() };
        return data;
      })
      .finally(() => {
        inflightOverview = null;
      });
  }
  return inflightOverview;
}

function matchBomSummary(
  list: PlmBomSummaryCard[],
  opts: { productId?: string; productName?: string; feishuProjId?: string },
): PlmBomSummaryCard | null {
  if (opts.productId) {
    const exact = list.find(
      (b) => b.id.toLowerCase() === opts.productId!.toLowerCase(),
    );
    if (exact) return exact;
  }
  if (opts.productName) {
    const norm = opts.productName.toLowerCase().replace(/\s+/g, '');
    const matched = list.find((b) => {
      const bName = b.productName.toLowerCase().replace(/\s+/g, '');
      const bId = b.id.toLowerCase().replace(/_/g, '');
      return norm.includes(bId) || bName.includes(norm) || norm.includes(bName);
    });
    if (matched) return matched;
  }
  if (opts.feishuProjId) {
    const byProj = list.find((b) => b.feishuProjId === opts.feishuProjId);
    if (byProj) return byProj;
  }
  return null;
}

export function PlmCrossLinkCard({
  productId,
  productName,
  feishuProjId,
  bomSummary: providedSummary,
  onNavigateToPlm,
}: PlmCrossLinkCardProps) {
  const [summary, setSummary] = useState<PlmBomSummaryCard | null>(
    providedSummary ?? null,
  );

  useEffect(() => {
    if (providedSummary !== undefined) {
      setSummary(providedSummary);
      return;
    }
    let cancelled = false;
    loadCachedOverview()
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
  }, [providedSummary, productId, productName, feishuProjId]);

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
        <button
          type="button"
          className="plm-crosslink-btn"
          data-plm-crosslink-go={summary.id}
          onClick={() => onNavigateToPlm({ productId: summary.id, tab: 'bom' })}
        >
          前往 PLM 查看 →
        </button>
      </div>
    </div>
  );
}
