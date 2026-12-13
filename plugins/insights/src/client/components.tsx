import { Select } from '@soundworkbench/workbench-kit';
import React from 'react';
import { createPortal } from 'react-dom';
import { beijingTime, compactDate, display, errorMessage, forbiddenMessage, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import type { Json, JsonObject } from '../server/sync/contracts';
import styles from '@insights/style';
import { isPrivateField, redactPersonalText } from '../shared/personal-text';
import { formatCompanyMetric, records, relationLabels, specNumber, tenderLabels, verificationLabels } from '../shared/catalog';
import { categoryName, externalLink, newsFollowTarget, newsInsight, type FollowTarget } from '../shared/reader';

import { countryLabel, tenderBudget } from '../shared/localized-values';
import type { MediaKind } from '../server/product-image-path';

const labels: Record<string, string> = {
  news: '行业动态', tenders: '招投标', companies: '对标企业', products: '对标机型',
  industries: '行业', applications: '应用', exhibitions: '展会', taxonomy: '分类快照',
};
const fields: Record<string, [string, string][]> = {
  news: [['publishedAt', '发布日期'], ['sourceName', '来源'], ['category', '类别'], ['summary', '摘要']],
  tenders: [['publishedAt', '发布日期'], ['buyer', '采购机构'], ['region', '地区'], ['status', '状态'], ['deadline', '截止日期'],
    ['budget', '预算'], ['currency', '币种'], ['projectNo', '项目编号'], ['requirement', '采购需求']],
  companies: [['registeredName', '登记名称'], ['region', '地区'], ['country', '国家'], ['relation', '业务关系'],
    ['industries', '覆盖行业'], ['markets', '应用市场'], ['productCount', '机型数']],
  exhibitions: [['nameEn', '英文名称'], ['city', '城市'], ['country', '国家'], ['startDate', '开始日期'], ['endDate', '结束日期'], ['venue', '场馆']],
  products: [['companyName', '厂商'], ['productLine', '产品线'], ['familyName', '产品族'], ['status', '在售状态'],
    ['launchedAt', '推出年份'], ['statusVerifiedAt', '核验时间']],
  industries: [['kind', '类型'], ['description', '场景说明'], ['topCompanies', '覆盖公司']],
  applications: [['kind', '类型'], ['description', '场景说明'], ['topCompanies', '覆盖公司']],
  taxonomy: [['industryId', '行业节点'], ['applicationId', '应用节点']],
};

const regions = { overseas: '海外', domestic: '国内', unknown: '地区待核' };
const statuses = {
  open: '招标中', award: '已中标', awarded: '已中标', closed: '已截止', cancelled: '已取消', unknown: '状态待核',
  on_sale: '在售', suspected_discontinued: '疑似停产', discontinued: '已停产', not_launched: '未上市',
};
const enumLabels: Record<string, Record<string, string>> = {
  region: regions, status: statuses,
  kind: { industry: '行业', application: '应用' },
  relation: relationLabels,
};
const dateFields = new Set(['publishedAt', 'deadline', 'startDate', 'endDate', 'statusVerifiedAt']);

function rowField(row: InsightsRow, key: string) {
  const value = row.payload[key];
  if (key === 'productLine' && row.productLineLabel) return row.productLineLabel;
  if (key === 'familyName' && row.familyLabel) return row.familyLabel;
  if (key === 'relation' && row.companyRelation) return relationLabels[row.companyRelation] ?? row.companyRelation;
  if (key === 'region' && row.companyRegion) return regions[row.companyRegion as keyof typeof regions] ?? row.companyRegion;
  if (key === 'status' && row.tenderStage) return row.tenderStatus ?? tenderLabels[row.tenderStage];
  if (key === 'launchedAt' && typeof value === 'string') return /^\d{4}/.exec(value)?.[0] ?? value;
  if (key === 'productCount' && row.productCount !== undefined) return display(row.productCount);
  if (key === 'country') return countryLabel(value) || '—';
  if (row.section === 'tenders' && dateFields.has(key)) return compactDate(value);
  if (dateFields.has(key)) return beijingTime(typeof value === 'string' ? value : undefined);
  if (key === 'category') return categoryName(value);
  const label = display(value);
  const options = enumLabels[key];
  return options && Object.prototype.hasOwnProperty.call(options, label) ? options[label] : label;
}

function rowMetadata(row: InsightsRow) {
  const keys = row.section === 'tenders' ? ['publishedAt', 'buyer', 'region', 'status', 'budget', 'deadline']
    : fields[row.section]?.slice(0, 3).map(([key]) => key) ?? [];
  return keys.flatMap((key) => {
    const label = rowField(row, key);
    if (label === '—') return [];
    if (key === 'budget') {
      return ['预算 ' + formatBudget(row)];
    }
    return [key === 'deadline' ? '截止 ' + label : label];
  }).join(' · ');
}

export const sectionLabel = (section: string) => labels[section] ?? section;
export function rowTitle(row: InsightsRow) {
  return display(row.payload.title ?? row.payload.model ?? row.payload.name ?? row.payload.nameZh ?? row.payload.nameEn ?? row.sourceId);
}

export function detailLink(menu: string, sourceId: string) {
  return '/insights/' + menu + '?' + new URLSearchParams({ sourceId });
}

const shareKeys = {
  news: ['summary', 'sourceName', 'publishedAt'],
  tenders: ['buyer', 'deadline'],
  companies: ['country', 'markets'],
  products: ['companyName', 'productLine'],
  exhibitions: ['startDate', 'endDate', 'venue', 'city', 'country'],
} as const;

function shareValue(value: Json): Json {
  if (typeof value === 'string') return redactPersonalText(value);
  if (Array.isArray(value)) return value.map(shareValue);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !isPrivateField(key))
    .map(([key, entry]) => [key, shareValue(entry)]));
}

export function shareText(row: InsightsRow, origin: string) {
  if (!Object.hasOwn(shareKeys, row.section) || !row.sourceId || redactPersonalText(row.sourceId) !== row.sourceId) return '';
  const section = row.section as keyof typeof shareKeys;
  const path = detailLink(section, row.sourceId);
  const sanitized = { ...row, payload: shareValue(row.payload) as JsonObject };
  const facts = shareKeys[section].map((key) => rowField(sanitized, key)).filter((value) => value !== '—').join(' · ');
  return [redactPersonalText(`【${sectionLabel(section)}】${rowTitle(sanitized)}`),
    facts && redactPersonalText(facts).replace(/\s+/g, ' ').slice(0, 220), new URL(path, origin).href].filter(Boolean).join('\n');
}

export function ShareButton({ row, compact = false }: { row: InsightsRow; compact?: boolean }) {
  const [status, setStatus] = React.useState<'idle' | 'copied' | 'manual'>('idle');
  const [share, setShare] = React.useState('');
  const pressed = React.useRef(false);
  async function copy(button: HTMLButtonElement) {
    if (pressed.current) {
      pressed.current = false;
      setStatus('idle');
      return;
    }
    const value = shareText(row, window.location.origin);
    if (!value) return;
    pressed.current = true;
    setStatus('copied');
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText(value);
    } catch {
      const input = document.createElement('textarea');
      input.value = value;
      input.style.cssText = 'position:fixed;opacity:0;inset:0;pointer-events:none';
      const container = button.closest('dialog') ?? button.closest('.cry-ins-root');
      container?.append(input);
      input.select();
      try {
        if (!document.execCommand('copy')) throw new Error();
      } catch {
        if (pressed.current) { setShare(value); setStatus('manual'); }
      } finally {
        input.remove();
        button.focus();
      }
    }
  }
  if (!Object.hasOwn(shareKeys, row.section) || !row.sourceId) return null;
  return <>
    <button data-slot="button" type="button" aria-pressed={status !== 'idle'} onClick={(event) => void copy(event.currentTarget)}>
      {compact && <ActionIcon kind="share" />}{compact ? '分享' : '复制分享'}
    </button>
    {status === 'copied' && <small role="status" className={compact ? 'cry-ins-sr-only' : undefined}>已复制</small>}
    {status === 'manual' && <textarea data-slot="input" readOnly aria-label="请手动复制分享内容" value={share}
      ref={(input) => input?.select()} onFocus={(event) => event.target.select()} />}
  </>;
}

export function ResultState({ loading, error, empty = false }: { loading?: boolean; error?: string; empty?: boolean }) {
  if (error) return <p className={error === forbiddenMessage ? 'sw-state sw-forbidden' : 'sw-state sw-error'} role="alert">{error}</p>;
  if (loading) return <p className="sw-state sw-loading" role="status">正在读取数据…</p>;
  if (empty) return <p className="sw-state sw-empty">暂无匹配记录</p>;
  return null;
}

export function Pager({ page, setPage }: { page: Page<unknown>; setPage(page: number): void }) {
  const max = Math.max(1, Math.ceil(page.total / page.pageSize));
  return <nav aria-label="分页" className="sw-pagination cry-ins-pager">
    <span>共 {page.total} 条 · 第 {page.page} / {max} 页</span>
    <button data-slot="button" type="button" onClick={() => setPage(page.page - 1)} disabled={page.page <= 1}>上一页</button>
    <button data-slot="button" type="button" onClick={() => setPage(page.page + 1)} disabled={page.page >= max}>下一页</button>
  </nav>;
}

export function RowList({ rows, open }: { rows: InsightsRow[]; open(row: InsightsRow): void }) {
  return <ul className="cry-ins-list">
    {rows.map((row) => <li key={row.id}>
        <button data-slot="button" type="button" onClick={() => open(row)}>
          <strong>{rowTitle(row)}</strong>
          <span>{rowMetadata(row) || sectionLabel(row.section)}</span>
        </button>
      </li>)}
  </ul>;
}

export function ExternalLink({ value, children }: { value: unknown; children: React.ReactNode }) {
  const link = externalLink(value);
  return link && <a href={link} target="_blank" rel="noopener noreferrer">{children}</a>;
}

export function ActionIcon({ kind }: { kind: 'open' | 'save' | 'follow' | 'share' | 'details' | 'convert' | 'play' }) {
  const symbols = { open: '↗', save: '☆', follow: '+', share: '⇧', details: '›', convert: '→', play: '▶' };
  return <span aria-hidden="true" className="cry-ins-action-icon">{symbols[kind]}</span>;
}

function ProxiedImage({ id, kind, enabled, className, size, alt, fallback, children }: {
  id: string; kind?: MediaKind; enabled?: boolean; className: string; size?: string;
  alt: string; fallback: React.ReactNode; children?: React.ReactNode;
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const ref = React.useRef<HTMLSpanElement>(null);
  const [image, setImage] = React.useState('');
  React.useEffect(() => {
    if (!enabled || !api || !ref.current) return;
    const controller = new AbortController();
    let url: string | undefined;
    const load = () => {
      void api.request({
        method: 'get', url: 'insightsWorkbench:productImage', params: { source_id: id, ...(kind && { kind }) },
        responseType: 'blob', signal: controller.signal, skipNotify: true,
      }).then(({ data }) => {
        if (!controller.signal.aborted && data instanceof Blob) {
          url = URL.createObjectURL(data);
          setImage(url);
        }
      }).catch(() => {});
    };
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect();
        load();
      }
    }, { rootMargin: '96px' });
    if (observer) observer.observe(ref.current);
    else load();
    return () => {
      observer?.disconnect();
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, enabled, id, kind]);
  return <span ref={ref} className={className} data-size={size} data-loaded={Boolean(image)}>
    {image ? <img src={image} alt={alt} onError={() => setImage('')} /> : fallback}
    {children}
  </span>;
}

export function ProductImage({ row, size = 'thumb' }: { row: InsightsRow; size?: 'thumb' | 'card' | 'detail' }) {
  return <ProxiedImage key={row.sourceId} id={row.sourceId} enabled={row.hasImage} className="cry-ins-image" size={size}
    alt={rowTitle(row)} fallback={<span className="cry-ins-image-placeholder" role="img" aria-label="产品图片暂缺" />} />;
}

export function BrandMark({ name, id = '', kind = 'logo', compact = false }: {
  name: string; id?: string; kind?: 'logo' | 'sourceLogo'; compact?: boolean;
}) {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() || '·';
  return <span className="cry-ins-brand" data-compact={compact} aria-hidden="true">
    <ProxiedImage key={id + kind} id={id} kind={kind} enabled={Boolean(id)} alt="" className="cry-ins-brand-image" fallback={initial} />
  </span>;
}

export function StoryCover({ row, video }: { row: InsightsRow; video: boolean }) {
  if (!row.hasCover && !video) return null;
  return <ProxiedImage key={row.sourceId} id={row.sourceId} kind="cover" enabled={row.hasCover}
    className="cry-ins-story-cover" alt="" fallback={null}>
    {video && <span className="cry-ins-play" aria-label="视频" role="img"><ActionIcon kind="play" /></span>}
  </ProxiedImage>;
}

export function Visualization({ children }: { children(container: HTMLElement): React.ReactNode }) {
  const [container, setContainer] = React.useState<HTMLElement>();
  const attach = React.useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const root = node.shadowRoot ?? node.attachShadow({ mode: 'open' });
    const existing = root.firstElementChild;
    if (existing instanceof HTMLElement) {
      setContainer(existing);
    } else {
      const target = node.ownerDocument.createElement('div');
      target.className = 'cry-ins-root cry-ins-visual';
      root.append(target);
      setContainer(target);
    }
  }, []);
  return <div className="sw-table-frame cry-ins-visual-host" ref={attach}>
    {container && createPortal(<><style>{styles}</style>{children(container)}</>, container)}
  </div>;
}

function followTarget(row: InsightsRow): FollowTarget | undefined {
  if (row.section === 'news') return newsFollowTarget(row.payload);
  const key = (name: string) => typeof row.payload[name] === 'string' ? row.payload[name] : undefined;
  if (row.section === 'companies') return { target_type: 'company', target_key: row.sourceId, label: rowTitle(row) };
  const family = key('familyId');
  if (row.section === 'products' && family) {
    return { target_type: 'product_family', target_key: family, label: display(row.payload.familyName ?? family) };
  }
  if (row.section === 'industries' || row.section === 'applications') {
    return { target_type: row.section === 'industries' ? 'industry' : 'application', target_key: row.sourceId, label: rowTitle(row) };
  }
  return { target_type: 'keyword', target_key: rowTitle(row).slice(0, 180), label: rowTitle(row).slice(0, 100) };
}

export function finishDrawerClose(dialog: HTMLDialogElement, close: () => void) {
  const animations = dialog.getAnimations?.() ?? [];
  if (!animations.length) { close(); return; }
  void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
    if (!dialog.open) close();
  });
}

export function Detail({ row, close, onChange, children, startAtAction = false, marketSegments }: {
  row: InsightsRow; close(): void; onChange?(): void; children?: React.ReactNode; startAtAction?: boolean; marketSegments?: { id: string; name: string }[];
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const dialog = React.useRef<HTMLDialogElement>(null);
  const title = React.useId();
  const conversion = React.useRef<HTMLButtonElement>(null);
  const [note, setNote] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [modelCode, setModelCode] = React.useState('');
  const [candidateA, setCandidateA] = React.useState('');
  const [candidateB, setCandidateB] = React.useState('');
  const [decision, setDecision] = React.useState<{ values: object; confirmation: string; expiresAt: string }>();
  const [summary, setSummary] = React.useState('');
  const [segment, setSegment] = React.useState('');
  const segmentId = row.section === 'taxonomy' && row.nodeType === 'segments' ? row.sourceId : segment || marketSegments?.[0]?.id;
  const [message, setMessage] = React.useState<{ error?: string; text?: string }>();
  const [busy, setBusy] = React.useState(false);
  const target = followTarget(row);
  const follows = useRead<Page<JsonObject>>('list', target && row.followed === undefined ? {
    collection: 'ins_user_follows', targetType: target.target_type, targetKey: target.target_key, pageSize: 1,
  } : null);
  const follow = useOptimisticAction(row.followed ?? Boolean(follows.value?.total));
  const triage = useOptimisticAction<string | null>(row.triage ?? (row.bookmarked ? 'watchlist' : null));
  React.useEffect(() => {
    dialog.current?.showModal();
    if (startAtAction) conversion.current?.scrollIntoView({ block: 'center' });
  }, [startAtAction]);

  async function submit<T>(action: string, values: object, success: (value: T) => string) {
    if (!api || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage({ text: success(await request<T>(api, action, 'post', values)) });
      onChange?.();
    } catch (error) {
      setMessage({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  function doTriage(status: string) {
    if (!api) return;
    triage.change((current) => current === status ? (status === 'watchlist' && ['news', 'tenders'].includes(row.section) ? null : 'unreviewed') : status,
      async (next) => {
        const saved = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', {
          section: row.section, sourceId: row.sourceId, ...(row.nodeType ? { nodeType: row.nodeType } : {}),
          status: next, ...(note.trim() && { note: note.trim() }),
          ...(tags.trim() && { tags: tags.split(/[，,]/).map((item) => item.trim()).filter(Boolean) }),
        }, undefined, true);
        return saved.currentStatus ?? saved.status;
      }, onChange);
  }
  function conversionStatus(status: string) {
    if (status === 'completed') return '转化已完成';
    if (status === 'failed') return '转化待重试';
    return '转化已进入待办';
  }
  function doConversion(action: string, extra: object = {}) {
    setDecision(undefined);
    const values = { action, sourceId: row.sourceId, retry: true, ...extra };
    return submit<{ status: string; confirmation?: string; expiresAt?: string }>(
      'convertToOntology', { ...values, prepareConfirmation: true }, (result) => {
        if (result.status === 'confirmation_required' && result.confirmation && result.expiresAt) {
          setDecision({ values, confirmation: result.confirmation, expiresAt: result.expiresAt });
          return '请确认提交本体动作';
        }
        return conversionStatus(result.status);
      },
    );
  }

  const source = row.payload.url ?? row.payload.officialUrl ?? row.payload.website;
  return <dialog ref={dialog} className="cry-ins-drawer" data-section={row.section} aria-labelledby={title} onClose={(event) => finishDrawerClose(event.currentTarget, close)}>
    <header className="cry-ins-drawer-header">
      <h2 id={title}>{rowTitle(row)}</h2>
      <form method="dialog"><button data-slot="button" type="submit" aria-label="关闭详情">关闭</button></form>
    </header>
    <div className="cry-ins-drawer-body">
      {row.section === 'products' && <ProductImage row={row} size="detail" />}
      <dl>{fields[row.section]?.map(([key, name]) => <React.Fragment key={key}>
        <dt>{name}</dt><dd>{key === 'budget' ? <TenderBudget row={row} details /> : rowField(row, key)}</dd>
      </React.Fragment>)}</dl>
      {row.section === 'news' && newsInsight(row.payload) && <p className="cry-ins-story-insight"><strong>洞察</strong> {newsInsight(row.payload)}</p>}
      <div className="cry-ins-toolbar cry-ins-light-actions">
        {row.section !== 'exhibitions' && <ShareButton row={row} />}
        {row.section === 'products' && <button data-slot="button" type="button" onClick={() => {
          conversion.current?.scrollIntoView({ block: 'center' });
          conversion.current?.form?.querySelector('input')?.focus({ preventScroll: true });
        }}>研发对标</button>}
        {children && row.section === 'products' && children}
      </div>
      <ExternalLink value={row.section === 'exhibitions' ? null : source}>{row.section === 'products' || row.section === 'companies' ? '访问官网 ↗' : '查看公开原文 ↗'}</ExternalLink>
      {row.section === 'products' && <ProductEvidence row={row} />}
      {row.section === 'companies' && <CompanyFacts row={row} />}
      {row.section === 'tenders' && <TenderEvidence row={row} />}
      {row.section !== 'products' && children}
      <section className="sw-form-card cry-ins-actions" aria-label="研判与转化">
        <h3>研判与转化</h3>
        <label data-slot="label">研判备注<textarea data-slot="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} /></label>
        <label data-slot="label">标签<input data-slot="input" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="用逗号分隔" /></label>
        <div className="sw-form-actions">
          {(['useful', 'noise', 'watchlist'] as const).map((status) => <button data-slot="button" key={status} type="button"
            aria-pressed={triage.value === status} onClick={() => doTriage(status)}>
            {{ useful: '有用', noise: '噪音', watchlist: '待观察' }[status]}
          </button>)}
          {target && <button data-slot="button" type="button" aria-pressed={follow.value} disabled={follows.loading || Boolean(follows.error)}
            onClick={() => {
              if (api) follow.change((current) => !current, async (following) => {
                const result = await request<{ following: boolean }>(api, 'toggleFollow', 'post', { ...target, following }, undefined, true);
                return result.following;
              }, onChange);
            }}>{follow.value ? '取消关注' : '关注'}</button>}
          {row.section === 'companies' && <a href={'/insights/products?' + new URLSearchParams({ companyId: row.sourceId })}>查找研发对标机型</a>}
        </div>
        {row.section === 'tenders' && <form className="sw-form-grid" onSubmit={(event) => {
          event.preventDefault();
          void doConversion('tender_to_opportunity', candidateA.trim() && candidateB.trim()
            ? { candidateAUrn: candidateA.trim(), candidateBUrn: candidateB.trim() } : {});
        }}>
          <label data-slot="label">候选客商 URN A<input data-slot="input" value={candidateA} maxLength={255} onChange={(event) => {
            setCandidateA(event.target.value);
            setDecision(undefined);
          }} /></label>
          <label data-slot="label">候选客商 URN B<input data-slot="input" value={candidateB} maxLength={255} onChange={(event) => {
            setCandidateB(event.target.value);
            setDecision(undefined);
          }} /></label>
          <button data-slot="button" type="submit" data-variant="default" className="cry-ins-primary"
            ref={conversion} disabled={busy || Boolean(candidateA.trim()) !== Boolean(candidateB.trim())}>转商机本体</button>
        </form>}
        {row.section === 'products' && <form className="sw-form-grid" onSubmit={(event) => {
          event.preventDefault();
          void doConversion('product_to_benchmark', { targetModelCode: modelCode.trim() });
        }}>
          <label data-slot="label">自有 ProductModel 型号<input data-slot="input" required value={modelCode} maxLength={180}
            onChange={(event) => { setModelCode(event.target.value); setDecision(undefined); }} /></label>
          <button data-slot="button" type="submit" data-variant="default" className="cry-ins-primary" ref={conversion} disabled={busy || !modelCode.trim()}>提交研发对标</button>
        </form>}
        {decision && <div className="sw-form-actions">
          <button data-slot="button" type="button" data-variant="default" className="cry-ins-primary" disabled={busy} onClick={() => {
            setDecision(undefined);
            if (Date.parse(decision.expiresAt) <= Date.now()) {
              setMessage({ error: '确认已过期，请重新发起转化' });
              return;
            }
            void submit<{ status: string }>('convertToOntology', {
              ...decision.values, confirmation: decision.confirmation,
            }, ({ status }) => conversionStatus(status));
          }}>确认提交</button>
          <button data-slot="button" type="button" disabled={busy} onClick={() => { setDecision(undefined); setMessage(undefined); }}>取消确认</button>
        </div>}
        {segmentId && <form className="sw-form-grid" onSubmit={(event) => {
          event.preventDefault();
          void doConversion('market_to_planning_gap', { sourceId: segmentId, summary: summary.trim() });
        }}>
          {marketSegments && <label data-slot="label">细分方向<Select label="细分方向" value={segmentId}
            onValueChange={(value) => { setSegment(value); setDecision(undefined); }}
            options={marketSegments.map(({ id, name }) => ({ value: id, label: name }))} /></label>}
          <label data-slot="label">市场空白说明<textarea data-slot="input" required value={summary} maxLength={2000} onChange={(event) => setSummary(event.target.value)} /></label>
          <button data-slot="button" type="submit" data-variant="default" className="cry-ins-primary" disabled={busy || !summary.trim()}>推送市场空白线索至规划工作台</button>
        </form>}
        {message?.text && <p role="status">{message.text}</p>}
        <ResultState error={message?.error ?? triage.error ?? follow.error ?? follows.error} />
      </section>
    </div>
  </dialog>;
}

export function formatBudget(row: InsightsRow) {
  return tenderBudget(row.payload.budget, row.payload.currency, row.payload.region === 'domestic')?.label ?? display(row.payload.budget);
}

export function TenderBudget({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  const budget = tenderBudget(row.payload.budget, row.payload.currency, row.payload.region === 'domestic');
  if (!budget) return <>{display(row.payload.budget)}</>;
  return <span title={budget.rate && budget.rate !== 1 ? `${budget.source} · 参考汇率 ${budget.rate}` : budget.source}>
    {budget.label}{details && budget.rate && budget.rate !== 1 ? `（${budget.source}）` : ''}
  </span>;
}

function valueWithUnit(value: JsonObject) {
  const min = specNumber(value.min);
  const max = specNumber(value.max);
  const range = min !== null && max !== null ? min + '–' + max
    : min !== null ? (value.minInclusive === false ? '> ' : '≥ ') + min
    : max !== null ? (value.maxInclusive === false ? '< ' : '≤ ') + max : undefined;
  return [range ?? display(value.value), typeof value.unit === 'string' ? value.unit : ''].filter(Boolean).join(' ');
}

function ProductEvidence({ row }: { row: InsightsRow }) {
  const specs = records(row.payload.specs);
  return <section className="cry-ins-evidence">
    <h3>参数与公开证据</h3>
    {specs.length ? <div className="sw-table-frame cry-ins-table-scroll"><table className="cry-ins-table">
      <thead><tr><th>指标</th><th>值</th><th>核验状态</th><th>归一化值</th><th>公开来源</th></tr></thead>
      <tbody>{specs.map((spec, index) => {
        const sources = [...new Set([spec.sourceUrl, ...(Array.isArray(spec.sourceUrls) ? spec.sourceUrls : [])]
          .flatMap((value) => externalLink(value) ?? []))];
        const value = spec.normalized;
        return <tr key={index}>
          <th scope="row">{display(spec.label ?? spec.key)}{spec.condition && <small>{display(spec.condition)}</small>}</th>
          <td>{valueWithUnit(spec)}</td>
          <td><span data-slot="badge" className="cry-ins-badge" data-tone={spec.verification === 'verified' ? 'green' : undefined}>
            {verificationLabels[display(spec.verification)] ?? '待核验'}
          </span></td>
          <td>{value && typeof value === 'object' && !Array.isArray(value) ? valueWithUnit(value) : display(value)}</td>
          <td>{sources.length ? sources.map((source, i) =>
            <React.Fragment key={source}><ExternalLink value={source}>来源 {i + 1} ↗</ExternalLink>{' '}</React.Fragment>) : '—'}</td>
        </tr>;
      })}</tbody>
    </table></div> : <p>暂无参数记录</p>}
    {(['statusEvidence', 'launchEvidence'] as const).map((field) => {
      const entries = records(row.payload[field]);
      if (!entries.length) return null;
      return <div key={field}><h3>{field === 'statusEvidence' ? '上市状态证据' : '推出年份证据'}</h3>
        <ul>{entries.map((entry, index) => <li key={index}>
          {display(entry.quote ?? entry.observedAt)} <ExternalLink value={entry.sourceUrl}>公开来源 ↗</ExternalLink>
        </li>)}</ul>
      </div>;
    })}
  </section>;
}

function CompanyFacts({ row }: { row: InsightsRow }) {
  const facts = records(row.payload.facts);
  return <section className="cry-ins-evidence"><h3>已核验企业事实</h3>
    {facts.length ? <ul>{facts.map((fact, index) => <li key={index}>
      <strong>{display(fact.name ?? fact.code)}</strong> · {records([fact.value]).some((value) => 'unit' in value && 'value' in value) ? formatCompanyMetric(fact.value) : display(fact.value)}
      {fact.period ? ' · ' + display(fact.period) : ''} <ExternalLink value={fact.sourceUrl}>公开来源 ↗</ExternalLink>
    </li>)}</ul> : <p>暂无已核验事实</p>}
  </section>;
}

const contactLabels: Record<string, string> = {
  organization: '采购机构', agency: '代理机构', projectNo: '项目编号', officePhone: '办公电话', officeEmail: '办公邮箱',
};
function TenderEvidence({ row }: { row: InsightsRow }) {
  const lots = Array.isArray(row.payload.lots) ? row.payload.lots : [];
  const winners = Array.isArray(row.payload.winners) ? row.payload.winners : [];
  const contacts = Object.entries(row.officeContacts ?? {});
  return <section className="cry-ins-evidence">
    <h3>标段与中标方</h3>
    {lots.length > 0 && <ul>{lots.map((lot, index) => !lot || typeof lot !== 'object' || Array.isArray(lot)
      ? <li key={index}>{display(lot)}</li> : <li key={index}>
      <strong>{display(lot.title ?? lot.name ?? lot.label ?? lot.id ?? ('标段 ' + (index + 1)))}</strong>
      {['description', 'requirement', 'budget', 'currency', 'winner', 'winners'].map((key) =>
        lot[key] === undefined || lot[key] === null ? null : <span key={key}> · {display(lot[key])}</span>)}
      {' '}<ExternalLink value={lot.sourceUrl ?? lot.url}>标段来源 ↗</ExternalLink>
    </li>)}</ul>}
    <p>中标方 · {display(winners)}</p>
    {contacts.length > 0 && <><h3>采购机构渠道</h3><dl>{contacts.map(([key, value]) => (
      <React.Fragment key={key}><dt>{contactLabels[key]}</dt><dd>{value}</dd></React.Fragment>
    ))}</dl></>}
  </section>;
}
