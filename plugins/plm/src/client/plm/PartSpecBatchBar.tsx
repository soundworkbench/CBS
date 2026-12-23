import React, { useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { requestAction } from '../api/workbenchApi';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { RdSelect } from '../ui/RdSelect';

type BatchScope = 'all_cleansable' | 'all_electronic' | 'active_bom_electronic' | 't1_cbb_electronic';

const SCOPE_OPTIONS: ReadonlyArray<{ value: BatchScope; label: string }> = [
  { value: 'all_cleansable', label: '全库可清洗采购件' },
  { value: 'all_electronic', label: '全部电子元器件 (9005)' },
  { value: 'active_bom_electronic', label: '在用 BOM 电子料' },
  { value: 't1_cbb_electronic', label: 'T1 核心电子料 (≥2 BOM)' },
];

type Result = {
  scanned: number; matched: number; written: number; skippedApproved: number; duplicateMpnGroups: number;
  images: number; failed: number; warnings: { sap_code: string; lifecycle: string }[];
  status: 'complete' | 'rate_limited' | 'unconfigured' | 'unavailable';
};

const feedback = { complete: '', rate_limited: '目录限流，已暂停', unconfigured: '未配置 DigiKey', unavailable: '目录暂不可用，已暂停' };

export function PartSpecBatchBar({ onChanged }: { onChanged: () => void }) {
  const allowed = useWorkbenchRoleAccess(['root','admin','rd_admin','plm_admin']);
  const [scope, setScope] = useState<BatchScope>('all_cleansable');
  const [busy,setBusy] = useState(false);
  const [summary,setSummary] = useState('');
  const [offset,setOffset] = useState(0);
  if (!allowed) return null;

  async function run(mode: 'dry_run' | 'apply' | 'enrich') {
    const enrich = mode === 'enrich';
    setBusy(true);
    setSummary(enrich ? '正在逐项查询 DigiKey…' : '正在解析…');
    try {
      const { data } = await requestAction<Result>({
        method: 'POST', action: enrich ? 'partSpecsBatchEnrichExternal' : 'partSpecsBatchParse',
        data: enrich ? { limit: 15 } : { scope, mode, offset, limit: 100 },
      });
      const counts = `扫描 ${data.scanned} · 匹配 ${data.matched} · 写入 ${data.written}`;
      setSummary(enrich
        ? `${counts} · 补图 ${data.images} · 失败 ${data.failed} · 生命周期预警 ${data.warnings.length} ${feedback[data.status]}`
        : `${mode === 'dry_run' ? '预演' : '草稿'} · ${counts} · 跳过已核准 ${data.skippedApproved} · 重复型号 ${data.duplicateMpnGroups} 组`);
      if (mode === 'apply') setOffset(data.scanned === 100 ? offset + 100 : 0);
      if (data.written || data.images) onChanged();
    } catch (error) {
      setSummary(error instanceof Error ? error.message : '批量操作失败');
    } finally { setBusy(false); }
  }

  return <div className="rd-inline-actions" style={{ flexWrap: 'wrap', marginTop: 8 }}>
    <RdSelect
      aria-label="批量解析范围"
      style={{ height: 28, fontSize: 12, width: 'auto', minWidth: 168 }}
      value={scope}
      disabled={busy}
      options={SCOPE_OPTIONS}
      onValueChange={value => { setScope(value as BatchScope); setOffset(0); }}
    />
    {offset > 0 && <span>第 {offset + 1} 条起</span>}
    <Button size="sm" variant="outline" disabled={busy} onClick={() => run('dry_run')}>预演规则解析</Button>
    <Button size="sm" disabled={busy} onClick={() => run('apply')}>批量写入待复核草稿</Button>
    <Button size="sm" variant="outline" disabled={busy} onClick={() => run('enrich')}>DigiKey 批量补图与规格（每批 15 条）</Button>
    <span role="status">{summary}</span>
  </div>;
}
