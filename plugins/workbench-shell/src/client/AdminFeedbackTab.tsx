import React, { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Badge, Button, Input, Textarea, WorkbenchEmpty, WorkbenchError, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';
import { FEEDBACK_CATEGORIES, FEEDBACK_STATUSES, type FeedbackItem, type FeedbackListSummary } from '../shared/feedback';
import type { WorkbenchDomain } from '../shared/registration';
import { FilterMenu, ToggleGroup } from './AdminControls';
import { categories, statuses } from './feedback-labels';
import { errorStatus, formatDateTime, shellAuthHeaders, shellFallbackFetch } from './shell-fetch';

type FeedbackList = { items: FeedbackItem[]; total: number; summary: FeedbackListSummary };
type Props = { domains: readonly WorkbenchDomain[]; chinese: boolean };
const limit = 20;

function Screenshot({ id, alt, chinese }: { id: string; alt: string; chinese: boolean }) {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    fetch('/api/workbenchShell:attachmentsGet?id=' + encodeURIComponent(id), {
      method: 'GET', credentials: 'same-origin', headers: shellAuthHeaders(), signal,
    }).then(response => {
      if (!response.ok) throw new Error('Attachment unavailable');
      return response.blob();
    }).then(blob => {
      if (signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }).catch(() => { if (!signal.aborted) setSrc(null); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  if (src === null) return <span className="sw-mcp-label">{chinese ? '截图加载失败' : 'Screenshot unavailable'}</span>;
  return src ? <img className="sw-admin-preview" src={src} alt={alt} /> : null;
}

function FeedbackEditor({ item, chinese, saving, setSaving, onSaved }: {
  item: FeedbackItem; chinese: boolean; saving: boolean; setSaving: (saving: boolean) => void; onSaved: () => void;
}) {
  const t = (zh: string, en: string) => chinese ? zh : en;
  const [status, setStatus] = useState(item.status);
  const [resolutionNote, setNote] = useState(item.resolutionNote ?? '');
  const [error, setError] = useState('');
  const { path, viewport, theme, recentErrors } = item.context;
  const size = typeof viewport === 'object' ? `${viewport.width} × ${viewport.height}` : viewport;

  async function save() {
    setSaving(true);
    setError('');
    try {
      await shellFallbackFetch<FeedbackItem>('feedbackTriage', 'POST', {
        id: item.id, status, resolutionNote, expectedUpdatedAt: item.updatedAt,
      });
      onSaved();
    } catch (err) {
      setError(errorStatus(err) === 409
        ? t('这条反馈已被其他人更新，请刷新后再处理。', 'Feedback changed. Refresh before editing again.')
        : t('保存失败，请重试。', 'Could not save. Please try again.'));
    } finally {
      setSaving(false);
    }
  }

  return <section className="sw-mcp-create-form" aria-label={t('受理反馈', 'Review feedback')}>
    <div className="sw-admin-bar sw-mcp-label">
      <span>{t('提报人 ID', 'Reporter ID')} {item.reporterUserId}</span>
      <time dateTime={item.createdAt}>{formatDateTime(item.createdAt, chinese, '—')}</time>
    </div>
    <p>{item.description}</p>
    <div className="sw-admin-bar sw-mcp-label">
      {path && <span>{t('页面路径', 'Path')} {path}</span>}
      {size && <span>{t('视口', 'Viewport')} {size}</span>}
      {theme && <span>{t('主题', 'Theme')} {theme}</span>}
    </div>
    {!!recentErrors?.length && <div>
      <strong>{t('最近报错', 'Recent errors')}</strong>
      <pre className="sw-mcp-pre">{recentErrors.map(e => typeof e === 'string' ? e : JSON.stringify(e)).join('\n')}</pre>
    </div>}
    {item.attachmentIds.map((id, i) => <Screenshot key={id} id={id} chinese={chinese} alt={t('截图', 'Screenshot') + ' ' + (i + 1)} />)}
    <ToggleGroup label={t('处理状态', 'Status')} value={status} onChange={setStatus}
      options={FEEDBACK_STATUSES.map(key => [key, statuses[key][chinese ? 0 : 1]] as const)} />
    <label className="sw-admin-col">{t('处理回复', 'Resolution note')}
      <Textarea rows={3} maxLength={4000} value={resolutionNote} onChange={e => setNote(e.target.value)} />
    </label>
    {error && <div role="alert" className="sw-admin-err">{error}</div>}
    <div><Button type="button" onClick={save}>{saving ? t('保存中…', 'Saving…') : t('保存处理', 'Save changes')}</Button></div>
  </section>;
}

export function AdminFeedbackTab({ domains, chinese }: Props) {
  const t = (zh: string, en: string) => chinese ? zh : en;
  const lang = chinese ? 0 : 1;
  const names = new Map(domains.map(d => [d.id, d.shortName || d.displayTitle || d.id]));
  const [filters, setFilters] = useState({ domainId: '', category: '', status: '', q: '', offset: 0 });
  const [list, setList] = useState<FeedbackList | null>();
  const [selected, setSelected] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const { domainId, category, status, q, offset } = filters;
  function reload(changes: Partial<typeof filters> = {}, success = false) {
    setSelected('');
    setSaved(success);
    setList(undefined);
    setFilters({ ...filters, ...changes });
  }

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const { offset, q, ...rest } = filters;
    shellFallbackFetch<FeedbackList>('feedbackList', 'GET', {
      ...rest, q: q.trim(), limit, ...(offset ? { offset } : {}),
    }, signal).then(data => {
      if (!signal.aborted) setList(data);
    }).catch(() => { if (!signal.aborted) setList(null); });
    return () => controller.abort();
  }, [filters]);

  return <fieldset disabled={saving} className="sw-mcp-section sw-admin-feedback" data-slot="admin-panel-feedback">
    <div className="sw-admin-bar">
      {FEEDBACK_STATUSES.map(key => <Badge variant="outline" key={key}>{statuses[key][lang]} {list?.summary[key] ?? '—'}</Badge>)}
      {saved && <span role="status">{t('处理已保存', 'Changes saved')}</span>}
    </div>
    <div className="sw-admin-bar">
      <div className="sw-mcp-search-box sw-admin-grow">
        <Search size={15} aria-hidden className="sw-mcp-search-icon" />
        <Input aria-label={t('搜索反馈', 'Search feedback')} placeholder={t('搜索编号或描述', 'Search code or description')}
          maxLength={100} value={q} onChange={e => reload({ q: e.target.value, offset: 0 })} />
      </div>
      <FilterMenu label={t('按工作台筛选', 'Workbench')} value={domainId} onChange={domainId => reload({ domainId, offset: 0 })}
        options={[['', t('全部工作台', 'All workbenches')], ...names]} />
      <FilterMenu label={t('按状态筛选', 'Filter by status')} value={status} onChange={status => reload({ status, offset: 0 })}
        options={[['', t('全部状态', 'All statuses')], ...FEEDBACK_STATUSES.map(k => [k, statuses[k][lang]] as const)]} />
      <FilterMenu label={t('按类型筛选', 'Filter by type')} value={category} onChange={category => reload({ category, offset: 0 })}
        options={[['', t('全部类型', 'All types')], ...FEEDBACK_CATEGORIES.map(k => [k, categories[k][lang]] as const)]} />
      <Button type="button" variant="ghost" size="sm" aria-label={t('刷新', 'Refresh')} onClick={() => reload()}>
        <RefreshCw size={14} aria-hidden />
      </Button>
    </div>
    {list === undefined && <WorkbenchLoading message={t('正在加载反馈…', 'Loading feedback…')} />}
    {list === null && <WorkbenchError message={t('加载反馈失败', 'Could not load feedback')}
      retryLabel={t('重试', 'Retry')} onRetry={() => reload()} />}
    {list && !list.items.length && <WorkbenchEmpty message={t('暂无反馈', 'No feedback')} />}
    {list?.items.map(item => {
      const expanded = selected === item.id;
      return <article className="sw-feedback-item" key={item.id}>
        <button type="button" className="sw-admin-entry" aria-expanded={expanded} onClick={() => {
          setSelected(expanded ? '' : item.id);
          setSaved(false);
        }}>
          <span className="sw-mcp-ttl-group">
            <strong>{item.code}</strong>
            <span>{names.get(item.domainId) ?? item.domainId}</span>
            <span>{categories[item.category][lang]}</span>
            <Badge variant="secondary">{statuses[item.status][lang]}</Badge>
          </span>
          {!expanded && <span className="truncate">{item.description}</span>}
        </button>
        {expanded && <FeedbackEditor item={item} chinese={chinese} saving={saving} setSaving={setSaving}
          onSaved={() => reload({ offset: 0 }, true)} />}
      </article>;
    })}
    {list && (offset > 0 || list.total > limit) && <div className="sw-admin-bar">
      <Button variant="outline" disabled={!offset} onClick={() => reload({ offset: offset - limit })}>{t('上一页', 'Previous')}</Button>
      <Button variant="outline" disabled={offset + limit >= list.total} onClick={() => reload({ offset: offset + limit })}>{t('下一页', 'Next')}</Button>
    </div>}
  </fieldset>;
}
