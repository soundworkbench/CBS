import React, { useCallback, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  Button, Checkbox, CollectionView, DetailDrawer, EncryptedFallbackCard, Input, Select, StatusPill, Textarea,
  WorkbenchPage, WorkbenchPageHeader, WorkbenchTabs,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { QMS_DOC_LEVELS, QMS_DOC_STATUSES, type QmsControlledDoc } from '../../shared/compliance';
import { EMPTY_QMS_CAPABILITIES } from '../../shared/capabilities';
import { createControlledDoc, getControlledDoc, listControlledDocs, publishControlledDoc, type DocumentRow } from '../api';
import { useQmsRuntimeSettings } from '../useQmsRuntimeSettings';
import type { QmsPageProps } from './DashboardPage';
import {
  levelLabels, numeric, options, pageSize, ReadState,
  useComplianceQuery, useComplianceWrite,
} from './compliance';

const tabs = [{ key: 'library', label: '受控文库' }, { key: 'due', label: '复审提醒' }] as const;
const statuses: Record<QmsControlledDoc['status'], string> = {
  draft: '草稿', reviewing: '审核中', effective: '受控生效', obsolete: '已作废回收',
};
const docLevelFilter: CollectionFilterDef<DocumentRow> = {
  key: 'docLevel',
  label: '层级',
  pinned: true,
  options: options(QMS_DOC_LEVELS, levelLabels),
};
const docStatusFilter: CollectionFilterDef<DocumentRow> = {
  key: 'status',
  label: '状态',
  pinned: true,
  options: options(QMS_DOC_STATUSES, statuses),
};
const libraryFilters: readonly CollectionFilterDef<DocumentRow>[] = [docLevelFilter, docStatusFilter];
const dueFilters: readonly CollectionFilterDef<DocumentRow>[] = [docLevelFilter];
type Target = { id: number } | { create: true; source?: QmsControlledDoc };

function pickSingle<K extends string>(
  values: readonly string[] | undefined,
  allowed: Record<K, string>,
): K | undefined {
  if (!values?.length) return undefined;
  const latest = values[values.length - 1];
  return latest && Object.prototype.hasOwnProperty.call(allowed, latest) ? (latest as K) : undefined;
}

function baseline(doc: DocumentRow) {
  return doc.plmFileId && doc.plmDocRev ? doc.plmFileId + ' · ' + doc.plmDocRev : '—';
}

function DraftForm({ source, busy, cycleDays, submit }: {
  source?: QmsControlledDoc; busy: boolean; cycleDays: number; submit(body: Parameters<typeof createControlledDoc>[0]): void;
}) {
  const [docLevel, setLevel] = useState<QmsControlledDoc['docLevel']>(source?.docLevel ?? 'procedure');
  const [file, setFile] = useState(source?.plmFileId ?? '');
  const [rev, setRev] = useState(source?.plmDocRev ?? '');
  // Unset until the user edits it, so that the field follows settings that load after the form opened.
  const [cycle, setCycle] = useState<string>();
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
        value={cycle ?? source?.reviewCycleDays ?? cycleDays} onChange={e => setCycle(e.target.value)} /></label>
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
  const { inspectionRules: { docReviewAlertDays, defaultDocReviewCycleDays } } = useQmsRuntimeSettings();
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
    listControlledDocs({
      page,
      pageSize,
      docLevel: level || undefined,
      keyword: keyword.trim() || undefined,
      ...(due ? { dueReviewOnly: true } : { status: status || undefined }),
    }, signal), [page, due, level, status, keyword]));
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
  const columns: CollectionColumnOption<DocumentRow>[] = [
    {
      key: 'docCode',
      label: '文件编号',
      primary: true,
      render: row => <span className="qms-code-mono">{row.docCode}</span>,
    },
    { key: 'title', label: '标题', render: row => row.title },
    { key: 'docLevel', label: '层级', render: row => levelLabels[row.docLevel] },
    { key: 'revision', label: '版本', render: row => <span className="qms-code-mono">{row.revision}</span> },
    {
      key: 'plmFileId',
      label: 'PLM 受控图档基线',
      render: row => <span className="qms-code-mono">{row.status === 'obsolete' ? '—' : baseline(row)}</span>,
    },
    {
      key: 'status',
      label: '状态',
      render: row => (
        <StatusPill tone={row.status === 'effective' ? 'ok' : row.status === 'reviewing' ? 'info' : 'neutral'}>
          {statuses[row.status]}
        </StatusPill>
      ),
    },
    {
      key: 'nextReviewAt',
      label: '下次复审日',
      render: row => (
        <span className={numeric}>
          {due && row.nextReviewAt && Date.parse(row.nextReviewAt) < Date.now() && (
            <StatusPill tone="danger">已超期</StatusPill>
          )}{' '}
          {row.nextReviewAt?.slice(0, 10) ?? '—'}
        </span>
      ),
    },
  ];
  const filterValues: CollectionFilterValues = {
    ...(level ? { docLevel: [level] } : {}),
    ...(!due && status ? { status: [status] } : {}),
  };
  return <WorkbenchPage as="main">
    <WorkbenchPageHeader title="体系文件" actions={edit &&
      <Button size="sm" onClick={() => setTarget({ create: true })}><Plus size={16} aria-hidden />新建受控文件</Button>} />
    <WorkbenchTabs<typeof tab> label="体系文件视图" items={tabs} value={tab}
      onChange={v => { setTab(v); setTarget(undefined); setNotice(''); setPage(1); }} />
    {notice && <div role="status">{notice}</div>}
    <CollectionView<DocumentRow>
      label={due ? '复审提醒' : '受控文库'}
      items={list.data?.items ?? []}
      getItemId={row => String(row.id)}
      columns={columns}
      manual
      totalCount={list.data?.total ?? 0}
      pageSize={pageSize}
      offset={(page - 1) * pageSize}
      onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
      contextKey={tab}
      searchable
      searchPlaceholder="文件编号或标题"
      search={keyword}
      onSearchChange={value => { setKeyword(value); setPage(1); }}
      filters={due ? dueFilters : libraryFilters}
      filterValues={filterValues}
      onFilterValuesChange={next => {
        setLevel(pickSingle(next.docLevel, levelLabels) ?? '');
        if (!due) {
          setStatus(pickSingle(next.status, statuses) ?? '');
        }
        setPage(1);
      }}
      contextBar={due ? (
        <div className="qms-inline-row" role="note">
          <StatusPill tone="info">已锁定生效状态（{docReviewAlertDays} 天内待复审）</StatusPill>
          <span className="qms-muted-text">已超期或未来 {docReviewAlertDays} 天内需复审的受控生效文件，关键词与层级筛选保持同步。</span>
        </div>
      ) : undefined}
      activeId={target && 'id' in target ? String(target.id) : null}
      onActiveIdChange={id => {
        if (!id) {
          if (!busy) setTarget(undefined);
          return;
        }
        const numericId = Number(id);
        if (Number.isFinite(numericId)) setTarget({ id: numericId });
      }}
      loading={list.loading}
      loadingMessage="正在加载受控文件…"
      error={list.error || undefined}
      onRetry={list.reload}
      emptyTitle={due ? '暂无待复审文件' : '暂无匹配的受控文件'}
    />
    {target && <DetailDrawer open size="md" title={'id' in target ? '受控文件详情' : '新建受控文件'}
      onOpenChange={v => { if (!v && !busy) setTarget(undefined); }}
      footer={error && <span role="alert">{error}</span>}>
      {'id' in target ? <DocumentDetail key={target.id} id={target.id} admin={capabilities.canPublishControlledDocs}
        edit={edit} open={setTarget} busy={busy} publish={(doc, triggerTraining) => save(async () => {
          const { item, training } = await publishControlledDoc({ id: doc.id, rowVersion: doc.rowVersion, triggerTraining });
          finish(`${item.docCode} · ${item.revision} 已生效` + (training ? `，已派发 ${training.dispatchedCount} 项培训签收` : ''));
        })} /> : edit && <DraftForm source={target.source} busy={busy} cycleDays={defaultDocReviewCycleDays} submit={body => save(async () => {
          const { item } = await createControlledDoc(body);
          finish(`已保存草稿 ${item.docCode} · ${item.revision}`);
        })} />}
    </DetailDrawer>}
  </WorkbenchPage>;
}
