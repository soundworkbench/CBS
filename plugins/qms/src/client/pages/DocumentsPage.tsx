import React, { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, Checkbox, DetailDrawer, EncryptedFallbackCard, Input, Select, StatusPill, Textarea,
  WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit';
import { QMS_DOC_LEVELS, QMS_DOC_STATUSES, type QmsControlledDoc } from '../../shared/compliance';
import { EMPTY_QMS_CAPABILITIES } from '../../shared/roles';
import { createControlledDoc, getControlledDoc, listControlledDocs, publishControlledDoc, type DocumentRow } from '../api';
import type { QmsPageProps } from './DashboardPage';
import {
  detailColumn, levelLabels, numeric, openRow, options, pageSize, pagination, ReadState,
  useComplianceQuery, useComplianceWrite,
} from './compliance';

const tabs = [{ key: 'library', label: '受控文库' }, { key: 'due', label: '复审提醒' }] as const;
const statuses: Record<QmsControlledDoc['status'], string> = {
  draft: '草稿', reviewing: '审核中', effective: '受控生效', obsolete: '已作废回收',
};
type Target = { id: number } | { create: true; source?: QmsControlledDoc };

function baseline(doc: DocumentRow) {
  return doc.plmFileId && doc.plmDocRev ? doc.plmFileId + ' · ' + doc.plmDocRev : '—';
}

function DraftForm({ source, busy, submit }: {
  source?: QmsControlledDoc; busy: boolean; submit(body: Parameters<typeof createControlledDoc>[0]): void;
}) {
  const [docLevel, setLevel] = useState<QmsControlledDoc['docLevel']>(source?.docLevel ?? 'procedure');
  const [file, setFile] = useState(source?.plmFileId ?? '');
  const [rev, setRev] = useState(source?.plmDocRev ?? '');
  const paired = !!file.trim() === !!rev.trim();
  return <form className="qms-form-stack" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    if (paired && !busy) submit({
      docCode: field('code'), revision: field('revision'), title: field('title'), docLevel,
      reviewCycleDays: Number(field('cycle')), plmFileId: file.trim() || null, plmDocRev: rev.trim() || null,
      contentSummary: field('summary'),
    });
  }}>
    <div className="qms-form-row-2">
      <label className="qms-field">文件编号<Input name="code" required minLength={2} maxLength={80}
        defaultValue={source?.docCode} readOnly={!!source} /></label>
      <label className="qms-field">版本<Input name="revision" required maxLength={40} /></label>
    </div>
    <label className="qms-field">标题<Input name="title" required minLength={2} maxLength={200} defaultValue={source?.title} /></label>
    <div className="qms-form-row-2">
      <div className="qms-field">文件层级
        <Select<typeof docLevel> label="文件层级" options={options(QMS_DOC_LEVELS, levelLabels)} value={docLevel} onValueChange={setLevel} />
      </div>
      <label className="qms-field">复审周期（天）<Input name="cycle" type="number" required min={1} max={36500}
        defaultValue={source?.reviewCycleDays ?? 365} /></label>
    </div>
    <div className="qms-form-row-2">
      <label className="qms-field">PLM 图档编号<Input maxLength={128} value={file} onChange={e => setFile(e.target.value)} /></label>
      <label className="qms-field">PLM 图档版本<Input maxLength={80} value={rev} onChange={e => setRev(e.target.value)} /></label>
    </div>
    {!paired && <span role="alert">请同时填写图档编号和版本，或同时留空。</span>}
    <label className="qms-field">正文摘要<Textarea name="summary" maxLength={4000} defaultValue={source?.contentSummary} /></label>
    <Button type="submit" disabled={busy || !paired}>保存草稿</Button>
  </form>;
}

function DocumentDetail({ id, admin, edit, open, publish, busy }: {
  id: number; admin: boolean; edit: boolean; open(target: Target): void; busy: boolean;
  publish(doc: QmsControlledDoc, training: boolean): void;
}) {
  const [training, setTraining] = useState(false);
  const detail = useComplianceQuery(useCallback((signal: AbortSignal) => getControlledDoc(id, signal), [id]));
  const data = detail.data;
  if (!data) return <ReadState {...detail} />;
  if (data.obsoleteBlocked) {
    const current = data.replacement;
    return <EncryptedFallbackCard state="encrypted" title="该旧版已作废回收，普通成员禁止查看/下载正文"
      description={current ? `现行版本为 ${current.docCode} · ${current.revision}，请使用现行版本。` : '暂无现行版本，请联系体系文控。'}
      actions={current && <Button onClick={() => open({ id: current.id })}>查看现行版本</Button>} />;
  }
  const doc = data.item;
  return <div className="qms-form-stack">
    <h3 className="qms-section-title">{doc.title} · {doc.docCode} · {doc.revision}</h3>
    <div className="qms-detail-kv">
      <div>{levelLabels[doc.docLevel]} · {statuses[doc.status]}</div>
      <div>PLM 基线 · {baseline(doc)}</div>
      <div>复审周期 · {doc.reviewCycleDays} 天</div>
      <div>下次复审 · {doc.nextReviewAt?.slice(0, 10) ?? '—'}</div>
    </div>
    <h3 className="qms-section-title">正文摘要</h3>
    <p className="qms-compliance-text">{doc.contentSummary || '暂无摘要'}</p>
    {edit && doc.status === 'effective' &&
      <Button variant="outline" onClick={() => open({ create: true, source: doc })}>起草新版本</Button>}
    {admin && (doc.status === 'draft' || doc.status === 'reviewing') && <>
      <label className="qms-inline-row">
        <Checkbox checked={training} disabled={busy} onCheckedChange={value => setTraining(value === true)} />
        同步触发培训签收
      </label>
      <Button disabled={busy} onClick={() => publish(doc, training)}>签批生效并作废旧版</Button>
    </>}
  </div>;
}

export function DocumentsPage({ capabilities = EMPTY_QMS_CAPABILITIES }: QmsPageProps) {
  const [tab, setTab] = useState<typeof tabs[number]['key']>('library');
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [level, setLevel] = useState<DocumentRow['docLevel'] | ''>('');
  const [status, setStatus] = useState<DocumentRow['status'] | ''>('');
  const [target, setTarget] = useState<Target>();
  const [notice, setNotice] = useState('');
  const { save, busy, error } = useComplianceWrite();
  const due = tab === 'due';
  const edit = capabilities.canManageInspections;
  const list = useComplianceQuery(useCallback((signal: AbortSignal) =>
    listControlledDocs({ page, pageSize, ...(due ? { dueReviewOnly: true } : { docLevel: level, status, keyword: keyword.trim() }) },
      signal), [page, due, level, status, keyword]));
  function reset() {
    setLevel(''); setKeyword(''); setStatus(''); setPage(1);
  }
  function finish(text: string) {
    setTarget(undefined);
    setNotice(text);
    setTab('library');
    reset();
    list.reload();
  }
  const columns: WorkbenchColumn<DocumentRow>[] = [
    { key: 'docCode', header: <span className={numeric}>文件编号</span>, cell: row =>
      detailColumn(row.docCode + ' ' + row.revision, row.docCode, () => setTarget({ id: row.id })) },
    { key: 'title', header: '标题', cell: row => row.title },
    { key: 'docLevel', header: '层级', cell: row => levelLabels[row.docLevel] },
    { key: 'revision', header: <span className={numeric}>版本</span>, cell: row => <span className={numeric}>{row.revision}</span> },
    { key: 'plmFileId', header: <span className={numeric}>PLM 受控图档基线</span>, cell: row =>
      <span className={numeric}>{row.status === 'obsolete' ? '—' : baseline(row)}</span> },
    { key: 'status', header: '状态', cell: row =>
      <StatusPill tone={row.status === 'effective' ? 'ok' : row.status === 'reviewing' ? 'info' : 'neutral'}>
        {statuses[row.status]}
      </StatusPill> },
    { key: 'nextReviewAt', header: <span className={numeric}>下次复审日</span>, cell: row =>
      <span className={numeric}>{due && row.nextReviewAt && Date.parse(row.nextReviewAt) < Date.now() &&
        <StatusPill tone="danger">已超期</StatusPill>} {row.nextReviewAt?.slice(0, 10) ?? '—'}</span> },
  ];
  const toolbar = due ? <WorkbenchDataTableToolbar summary="已超期或未来 30 天内需复审的生效文件" /> :
    <WorkbenchDataTableToolbar search={{ 'aria-label': '搜索受控文件', placeholder: '文件编号或标题', value: keyword,
      maxLength: 200, onChange: e => { setKeyword(e.target.value); setPage(1); } }}
      filters={<>
        <Select<typeof level> label="层级筛选" value={level} onValueChange={v => { setLevel(v); setPage(1); }}
          options={[{ value: '', label: '全部层级' }, ...options(QMS_DOC_LEVELS, levelLabels)]} />
        <Select<typeof status> label="状态筛选" value={status} onValueChange={v => { setStatus(v); setPage(1); }}
          options={[{ value: '', label: '全部状态' }, ...options(QMS_DOC_STATUSES, statuses)]} />
      </>} hasActiveFilters={!!(level || keyword || status)} onReset={reset} />;
  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="体系文件" actions={edit &&
      <Button size="sm" onClick={() => setTarget({ create: true })}><Plus size={16} aria-hidden />新建受控文件</Button>} />
    <WorkbenchTabs<typeof tab> label="体系文件视图" items={tabs} value={tab}
      onChange={v => { setTab(v); setTarget(undefined); setNotice(''); setPage(1); }} />
    {notice && <div role="status">{notice}</div>}
    <div className="qms-table-shell" onClick={openRow}>
      <WorkbenchDataTable label={due ? '复审提醒' : '受控文库'} rows={list.data?.items ?? []} rowKey={row => row.id}
        columns={columns} toolbar={toolbar} loading={list.loading} error={list.error} onRetry={list.reload}
        pagination={pagination(page, list.data?.total ?? 0, setPage)} empty={due ? '暂无待复审文件' : '暂无匹配的受控文件'} />
    </div>
    {target && <DetailDrawer open size="md" title={'id' in target ? '受控文件详情' : '新建受控文件'}
      onOpenChange={v => { if (!v && !busy) setTarget(undefined); }}
      footer={error && <span role="alert">{error}</span>}>
      {'id' in target ? <DocumentDetail key={target.id} id={target.id} admin={capabilities.canManageSettings}
        edit={edit} open={setTarget} busy={busy} publish={(doc, triggerTraining) => save(async () => {
          const { item, training } = await publishControlledDoc({ id: doc.id, rowVersion: doc.rowVersion, triggerTraining });
          finish(`${item.docCode} · ${item.revision} 已生效` + (training ? `，已派发 ${training.dispatchedCount} 项培训签收` : ''));
        })} /> : edit && <DraftForm source={target.source} busy={busy} submit={body => save(async () => {
          const { item } = await createControlledDoc(body);
          finish(`已保存草稿 ${item.docCode} · ${item.revision}`);
        })} />}
    </DetailDrawer>}
  </WorkbenchPage>;
}
