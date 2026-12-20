import { useEffect, useState } from 'react';
import type { QmsSupplierFreeze, QmsSupplierScorecard } from '../../shared/supplierQuality';
import { QmsClientApiError, listSupplierFreezes, listSupplierScorecards } from '../api';

export const gradeLabels: Record<QmsSupplierScorecard['grade'], string> = {
  A: 'A 级优选', B: 'B 级合格', C: 'C 级观察', D: 'D 级预警', insufficient_sample: '样本不足参考',
};
export const riskLabels: Record<QmsSupplierScorecard['plmRiskLevel'], string> = {
  normal: '正常', watch: '关注', restricted: '限制选型', frozen: '冻结优选',
};
export const statusLabels: Record<QmsSupplierFreeze['status'], string> = {
  pending: '待审批', approved: '已批准', rejected: '已驳回', released: '已解除',
};
export const syncLabels: Record<QmsSupplierFreeze['plmSyncStatus'], string> = {
  synced: '已同步 PLM', deferred: '待远端切流同步', pending: '待同步',
};

export function supplierError(error: unknown) {
  if (error instanceof QmsClientApiError) {
    if (error.status === 409) return '申请已更新，请刷新列表后重新查看';
    if (error.status === 403) return '无权执行此操作，申请人不能审批本人申请';
    if (error.status === 400) return '请核对供应商信息和申请内容';
  }
  return '请求未能完成，请稍后重试';
}

export function useSupplierQuery<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [result, setResult] = useState<{ data?: T; error?: string }>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult({});
    load(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ error: supplierError(error) });
    });
    return () => controller.abort();
  }, [load, revision]);
  return { ...result, loading: !result.error && result.data === undefined, reload: () => setRevision(n => n + 1) };
}

// The API only offers exact matches. Search and KPIs need the entire period, including later pages.
export async function loadPeriod(periodKey: string, signal: AbortSignal) {
  const cards: QmsSupplierScorecard[] = [];
  if (!periodKey) return cards;
  for (let page = 1; ; page++) {
    const result = await listSupplierScorecards({ periodKey, page, pageSize: 100 }, signal);
    cards.push(...result.items);
    if (signal.aborted || !result.items.length || cards.length >= result.total) return cards;
  }
}

export async function loadSyncSummary(signal: AbortSignal) {
  const statuses = ['deferred', 'pending', 'synced'] as const;
  const counts = await Promise.all(statuses.map(async plmSyncStatus => {
    const { total } = await listSupplierFreezes({ status: 'approved', plmSyncStatus, pageSize: 1 }, signal);
    return total ? syncLabels[plmSyncStatus] + ' ' + total : '';
  }));
  return counts.filter(Boolean).join(' · ') || '暂无已批准申请';
}
