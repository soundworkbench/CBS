import React, { useEffect, useState } from 'react';
import { Button, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import type { IpdIssueSeverity } from '../../shared/ipd-ops/types';
import { errorText } from '../api/feedback';
import { pages } from '../api/routeCache';
import { RdSelect } from '../ui/RdSelect';
import { useViewer } from '../viewer';
import type { DocRmaPilotApiClient } from './docRmaPilotApi';
import { BORDER_SUBTLE, INPUT_STYLE, TEXT_MUTED } from './docRmaPilotStyles';

type Props = {
  batchId: number;
  api: Pick<DocRmaPilotApiClient, 'listPilotIssues' | 'createPilotIssue'>;
  canCreate: boolean;
};

export function PilotBatchIssuesSection({ batchId, api, canCreate }: Props) {
  const viewer = useViewer();
  const [list, setList] = useState<Awaited<ReturnType<Props['api']['listPilotIssues']>> | null>(null);
  const rows = list?.rows;
  const [expanded, setExpanded] = useState(false);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<IpdIssueSeverity>('S2');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api.listPilotIssues(batchId).then(
      result => { if (active) setList(result); },
      err => { if (active) setError(errorText(err, '加载关联试制问题失败')); },
    );
    return () => { active = false; };
  }, [api, batchId, reload]);

  async function save() {
    if (!title.trim() || !canCreate || saving) return;
    setSaving(true);
    setError('');
    try {
      const issue = await api.createPilotIssue({
        pilot_batch_id: batchId, title: title.trim(), severity, reproSteps: description.trim(),
      });
      pages.issues.invalidate(viewer);
      setList(current => current && { ...current, rows: [issue, ...current.rows] });
      setTitle('');
      setDescription('');
      setSeverity('S2');
      setExpanded(false);
    } catch (err) {
      setError(errorText(err, '登记试制问题失败'));
    } finally {
      setSaving(false);
    }
  }

  const closed = rows?.filter(issue => issue.status === 'closed').length ?? 0;
  return (
    <section aria-label="关联试制问题" style={{ marginTop: 20, display: 'grid', gap: 10, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        <strong>关联试制问题</strong>
        {rows && canCreate && (
          <Button type="button" size="sm" aria-expanded={expanded} disabled={saving}
            onClick={() => { setExpanded(!expanded); setError(''); }}>
            {expanded ? '收起登记' : '登记问题'}
          </Button>
        )}
      </div>
      {error && <div role="alert" style={{ color: 'var(--destructive)' }}>{error}</div>}
      {!rows && (error
        ? <Button type="button" size="sm" variant="ghost" onClick={() => setReload(n => n + 1)}>重新加载</Button>
        : '正在加载关联问题…')}
      {rows && <span style={{ color: TEXT_MUTED }}>未关闭 {rows.length - closed} · 已闭环 {closed}</span>}
      {list && canCreate && expanded && (
        <form style={{ display: 'grid', gap: 8 }} onSubmit={e => { e.preventDefault(); void save(); }}>
          <label>问题标题
            <Input aria-label="问题标题" required maxLength={240} style={INPUT_STYLE}
              value={title} onChange={e => setTitle(e.target.value)} />
          </label>
          <RdSelect aria-label="严重等级" value={severity} onValueChange={value => setSeverity(value as IpdIssueSeverity)}
            options={Object.entries(list.severityLabels).map(([value, label]) => ({ value, label }))} />
          <Textarea aria-label="问题描述" rows={3} maxLength={4000} style={INPUT_STYLE} placeholder="现象或复现步骤，请勿填写联系方式"
            value={description} onChange={e => setDescription(e.target.value)} />
          <Button type="submit" size="sm" disabled={saving || !title.trim()}>保存问题</Button>
        </form>
      )}
      {rows?.length === 0 && !expanded && <span style={{ color: TEXT_MUTED }}>暂无关联试制问题</span>}
      {rows?.map(issue => (
        <div key={issue.id} style={{ borderTop: BORDER_SUBTLE, paddingTop: 8, overflowWrap: 'anywhere' }}>
          <div style={{ color: TEXT_MUTED }}>{issue.severity} · {list?.statusLabels?.[issue.status] ?? issue.status}</div>
          <strong>{issue.title}</strong>
          {issue.reproSteps && <div style={{ whiteSpace: 'pre-wrap' }}>{issue.reproSteps}</div>}
        </div>
      ))}
    </section>
  );
}
