import {
  Alert, AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogTitle, StatusPill, Button, DetailDrawer, Dialog, DialogContent,
  DialogDescription, DialogTitle, EmptyState, Input, Label, Select,
  Skeleton, Textarea,
  WorkbenchDataTable, WorkbenchHoverCard, WorkbenchPagination,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import {
  ArrowRight, BarChart3, BookOpen, Briefcase, ChevronDown, ChevronRight, ChevronUp,
  ExternalLink as OpenIcon, Globe, MessageSquare, Newspaper, Play, Plus, Send, Star, X,
} from 'lucide-react';
import { beijingTime, compactDate, display, errorMessage, forbiddenMessage, InsightsRuntime, request, useOptimisticAction, useRead, useReadSession, type InsightsRow, type Page } from './api';
import type { Json, JsonObject } from '../server/sync/contracts';
import { isPrivateField, redactPersonalText } from '../shared/personal-text';
import { formatCompanyMetric, records, relationLabels, specNumber, tenderLabels, verificationLabels } from '../shared/catalog';
import { categoryName, externalLink, newsFollowTarget, newsInsight, type Channel, type FollowTarget } from '../shared/reader';

import { companyRevenue, countryLabel, tenderBudget, tenderSource } from '../shared/localized-values';
import type { MediaKind } from '../server/product-image-path';

const labels: Record<string, string> = {
  news: '行业动态', tenders: '招投标', companies: '对标企业', products: '对标机型',
  industries: '行业', applications: '应用', exhibitions: '展会', taxonomy: '分类快照',
};
const fields: Record<string, [string, string][]> = {
  news: [['publishedAt', '发布日期'], ['sourceName', '来源'], ['category', '类别'], ['summary', '摘要']],
  tenders: [['publishedAt', '发布日期'], ['buyer', '采购机构'], ['region', '地区'], ['status', '状态'], ['deadline', '截止日期'],
    ['budget', '预算'], ['currency', '币种'], ['projectNo', '项目编号'], ['sourceName', '来源'], ['requirement', '采购需求']],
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
  if (key === 'sourceName' && row.section === 'tenders') return tenderSource(display(value));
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

export function RecordPreview({ row, open, disabled, children }: {
  row: InsightsRow; open(): void; disabled?: boolean; children?: React.ReactNode;
}) {
  const name = rowTitle(row);
  const trigger = children ? <button type="button" className="cry-ins-interactive-row cry-ins-product-open"
    aria-label={`查看 ${name} 参数`} onClick={open}>{children}</button>
    : <Button variant="ghost" className="cry-ins-link-button" onClick={open}>{name}</Button>;
  return <WorkbenchHoverCard trigger={trigger} disabled={disabled} align="start">
    <strong>{name}</strong>
    <div>{rowMetadata(row)}</div>
    {row.section === 'companies' && <div>
      {typeof row.productCount === 'number' ? `机型 ${row.productCount} 款` : '机型 —'}
      {' · '}
      {typeof row.activity?.count === 'number' ? `近 3 个月动态 ${row.activity.count} 条` : '近 3 个月动态 —'}
    </div>}
    {row.section === 'products' && <div>在售状态 · {rowField(row, 'status')}</div>}
  </WorkbenchHoverCard>;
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
      const container = button.closest('[role="dialog"]') ?? button.closest('.cry-ins-root');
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
    <Button size={compact ? "sm" : "default"} variant="outline" aria-pressed={status !== 'idle'} onClick={(event) => void copy(event.currentTarget)}>
      {compact && <ActionIcon kind="share" />}{compact ? '分享' : '复制分享'}
    </Button>
    {status === 'copied' && <small role="status" className={compact ? 'cry-ins-sr-only' : undefined}>已复制</small>}
    {status === 'manual' && <Dialog open onOpenChange={open => {
      if (!open) { pressed.current = false; setStatus('idle'); setShare(''); }
    }}>
      <DialogContent>
        <DialogTitle>复制分享</DialogTitle>
        <DialogDescription>无法访问剪贴板，请手动复制以下内容。</DialogDescription>
        <Textarea readOnly aria-label="请手动复制分享内容" value={share}
          onFocus={event => event.target.select()} />
      </DialogContent>
    </Dialog>}
  </>;
}

export function ResultState({ loading, error, empty = false, emptyTitle = '暂无匹配记录', description }: {
  loading?: boolean; error?: string; empty?: boolean; emptyTitle?: string; description?: string;
}) {
  if (error) return <Alert variant="destructive" className={error === forbiddenMessage ? 'sw-forbidden' : undefined}>{error}</Alert>;
  if (loading) return <div role="status" aria-label="正在读取数据" aria-busy="true"><Skeleton /><Skeleton /><Skeleton /></div>;
  if (empty) return <EmptyState title={emptyTitle} description={description} />;
  return null;
}

type PageInfo = Pick<Page<unknown>, 'total' | 'page' | 'pageSize'>;
export function pageControls(page: PageInfo | undefined, setPage: (page: number) => void, unit = '条') {
  if (!page) return {};
  const max = Math.max(1, Math.ceil(page.total / page.pageSize));
  return {
    summary: `共 ${page.total.toLocaleString('zh-CN')} ${unit} · ${max} 页`,
    pagination: max > 1 && <WorkbenchPagination label="分页" previous="上一页" next="下一页" pageSize={page.pageSize}
      offset={(page.page - 1) * page.pageSize} nextOffset={page.page < max ? page.page * page.pageSize : null}
      onChange={offset => setPage(Math.floor(offset / page.pageSize) + 1)} />,
  };
}

export function Pager({ page, setPage }: { page: PageInfo; setPage(page: number): void }) {
  const { summary, pagination } = pageControls(page, setPage);
  return <div className="cry-ins-toolbar cry-ins-pager"><span>{summary}</span>{pagination}</div>;
}

export function ActionLink({ href, children }: React.PropsWithChildren<{ href: string }>) {
  return <a data-slot="button" data-variant="outline" data-size="sm" href={href}>{children}</a>;
}

export function RowList({ rows, open }: { rows: InsightsRow[]; open(row: InsightsRow): void }) {
  return <ul className="cry-ins-list">
    {rows.map((row) => <li key={row.id}>
        <button type="button" className="cry-ins-interactive-row" onClick={() => open(row)}>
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

export function ActionIcon({ kind }: { kind: 'open' | 'save' | 'follow' | 'share' | 'details' | 'convert' | 'play' | 'expand' | 'collapse' | 'close' }) {
  const Icon = {
    open: OpenIcon, save: Star, follow: Plus, share: Send, details: ChevronRight, convert: ArrowRight,
    play: Play, expand: ChevronDown, collapse: ChevronUp, close: X,
  }[kind];
  return <Icon aria-hidden="true" className="cry-ins-action-icon" size={16} />;
}

export function ChannelIcon({ channel }: { channel: Channel }) {
  const Icon = {
    official: Globe,
    linkedin: Briefcase,
    wechat: MessageSquare,
    youtube: Play,
    media: Newspaper,
    standard: BookOpen,
    earnings: BarChart3,
  }[channel];
  return <Icon aria-hidden="true" className="cry-ins-channel-icon" size={13} />;
}

type MediaEntry = {
  status: 'loading' | 'ready' | 'failed';
  url?: string;
  controller: AbortController;
  promise: Promise<string | null>;
  refs: number;
  listeners: Set<() => void>;
};

type MediaStore = {
  session: number;
  entries: Map<string, MediaEntry>;
};

const mediaStores = new WeakMap<NonNullable<React.ContextType<typeof InsightsRuntime>>['api'], MediaStore>();

function disposeMediaEntry(entry: MediaEntry) {
  if (entry.status === 'loading') entry.controller.abort();
  if (entry.url) {
    URL.revokeObjectURL(entry.url);
    entry.url = undefined;
  }
  entry.listeners.clear();
}

function getMediaStore(api: NonNullable<React.ContextType<typeof InsightsRuntime>>['api'], session: number): MediaStore {
  let store = mediaStores.get(api);
  if (!store) {
    store = { session, entries: new Map() };
    mediaStores.set(api, store);
    return store;
  }
  if (store.session !== session) {
    for (const entry of store.entries.values()) disposeMediaEntry(entry);
    store.entries.clear();
    store.session = session;
  }
  return store;
}

function isRenderableImageBlob(data: unknown): data is Blob {
  if (!(data instanceof Blob) || data.size <= 0) return false;
  if (!data.type) return true;
  return data.type.startsWith('image/') || data.type === 'application/octet-stream';
}

function acquireMedia(
  api: NonNullable<React.ContextType<typeof InsightsRuntime>>['api'],
  session: number,
  id: string,
  kind?: MediaKind,
  onInvalidate?: () => void,
) {
  const store = getMediaStore(api, session);
  const key = `${kind ?? 'product'}:${id}`;
  let entry = store.entries.get(key);
  if (!entry) {
    const controller = new AbortController();
    const created: MediaEntry = {
      status: 'loading',
      controller,
      refs: 0,
      listeners: new Set(),
      promise: Promise.resolve(null),
    };
    created.promise = api.request({
      method: 'get',
      url: 'insightsWorkbench:productImage',
      params: { source_id: id, ...(kind && { kind }) },
      responseType: 'blob',
      signal: controller.signal,
      skipNotify: true,
    }).then(({ data }) => {
      if (controller.signal.aborted || store.session !== session || store.entries.get(key) !== created || created.refs <= 0) {
        return null;
      }
      if (isRenderableImageBlob(data)) {
        created.url = URL.createObjectURL(data);
        created.status = 'ready';
        return created.url;
      }
      created.status = 'failed';
      return null;
    }).catch(() => {
      if (store.entries.get(key) === created) created.status = 'failed';
      return null;
    });
    store.entries.set(key, created);
    entry = created;
  }
  entry.refs++;
  if (onInvalidate) entry.listeners.add(onInvalidate);
  let released = false;
  return {
    entry,
    markFailed() {
      if (entry.status === 'failed') return;
      entry.status = 'failed';
      if (entry.url) {
        URL.revokeObjectURL(entry.url);
        entry.url = undefined;
      }
      for (const listener of entry.listeners) listener();
    },
    release() {
      if (released) return;
      released = true;
      if (onInvalidate) entry.listeners.delete(onInvalidate);
      entry.refs--;
      if (entry.refs <= 0) {
        if (store.entries.get(key) === entry) store.entries.delete(key);
        disposeMediaEntry(entry);
      }
    },
  };
}

function ProxiedImage({ id, kind, enabled, className, size, alt, fallback, collapseOnError = false, children }: {
  id: string; kind?: MediaKind; enabled?: boolean; className: string; size?: string;
  alt: string; fallback: React.ReactNode; collapseOnError?: boolean; children?: React.ReactNode;
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const session = useReadSession(api);
  const ref = React.useRef<HTMLSpanElement>(null);
  const handleRef = React.useRef<ReturnType<typeof acquireMedia> | null>(null);
  const [image, setImage] = React.useState('');
  const [failed, setFailed] = React.useState(!enabled);

  React.useEffect(() => {
    setImage('');
    handleRef.current = null;
    if (!enabled || !id || !api || !ref.current) {
      setFailed(true);
      return;
    }
    setFailed(false);
    let active = true;
    const onInvalidate = () => {
      if (!active) return;
      setImage('');
      setFailed(true);
    };
    const load = () => {
      if (!active || handleRef.current) return;
      const handle = acquireMedia(api, session, id, kind, onInvalidate);
      handleRef.current = handle;
      if (handle.entry.status === 'ready' && handle.entry.url) {
        setImage(handle.entry.url);
        return;
      }
      if (handle.entry.status === 'failed') {
        setFailed(true);
        return;
      }
      void handle.entry.promise.then((url) => {
        if (!active) return;
        if (url && handle.entry.status === 'ready') {
          setImage(url);
        } else {
          setFailed(true);
        }
      });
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
      active = false;
      observer?.disconnect();
      handleRef.current?.release();
      handleRef.current = null;
    };
  }, [api, session, enabled, id, kind]);

  if (collapseOnError && failed) return null;
  return <span ref={ref} className={className} data-size={size} data-enabled={Boolean(enabled)} data-loaded={Boolean(image)}>
    {image ? <img src={image} alt={alt} loading="lazy" decoding="async" onError={() => {
      handleRef.current?.markFailed();
      setImage('');
      setFailed(true);
    }} /> : fallback}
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
  if (!row.hasCover) return null;
  return <ProxiedImage key={row.sourceId} id={row.sourceId} kind="cover" enabled={row.hasCover}
    className="cry-ins-story-cover" alt="" fallback={null} collapseOnError>
    {video && <span className="cry-ins-play" aria-label="视频" role="img"><ActionIcon kind="play" /></span>}
  </ProxiedImage>;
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

export function detailNavigation<T>(
  items: readonly T[] | undefined,
  isCurrent: (item: T) => boolean,
  select: (item: T) => void,
): { onPrev?: () => void; onNext?: () => void; position?: { current: number; total: number } } {
  if (!items || items.length < 2) return {};
  const index = items.findIndex(isCurrent);
  if (index < 0) return {};
  return {
    onPrev: index > 0 ? () => select(items[index - 1]) : undefined,
    onNext: index < items.length - 1 ? () => select(items[index + 1]) : undefined,
    position: { current: index + 1, total: items.length },
  };
}

export interface DetailProps {
  row: InsightsRow;
  close(): void;
  onChange?(): void;
  children?: React.ReactNode;
  startAtAction?: boolean;
  marketSegments?: { id: string; name: string }[];
  writeDisabled?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  position?: { current: number; total: number };
  returnFocus?: () => HTMLElement | null | undefined;
  onRestoreAnchor?: () => void;
}

type PendingDecision = {
  key: string;
  title: string;
  values: object;
  confirmation: string;
  expiresAt: string;
  onConfirm: () => void;
  onCancel: () => void;
};

function DetailBody({
  row, recordKey, onChange, children, startAtAction = false, marketSegments, writeDisabled = false,
  onStateChange, onDecisionChange,
}: {
  row: InsightsRow;
  recordKey: string;
  onChange?(): void;
  children?: React.ReactNode;
  startAtAction?: boolean;
  marketSegments?: { id: string; name: string }[];
  writeDisabled?: boolean;
  onStateChange(state: { key: string; dirty: boolean; busy: boolean }): void;
  onDecisionChange(decision: PendingDecision | undefined): void;
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const conversion = React.useRef<HTMLButtonElement>(null);
  const [note, setNote] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [modelCode, setModelCode] = React.useState('');
  const [candidateA, setCandidateA] = React.useState('');
  const [candidateB, setCandidateB] = React.useState('');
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
  const dirty = Boolean(
    note.trim() || tags.trim() || modelCode.trim() || candidateA.trim() || candidateB.trim() || summary.trim()
  );

  React.useEffect(() => {
    onStateChange({ key: recordKey, dirty, busy });
  }, [onStateChange, recordKey, dirty, busy]);

  React.useEffect(() => {
    if (startAtAction) conversion.current?.scrollIntoView({ block: 'center' });
  }, [startAtAction]);

  async function submit<T>(action: string, values: object, success: (value: T) => string, onDone?: (value: T) => void) {
    if (!api || busy || writeDisabled) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const value = await request<T>(api, action, 'post', values);
      setMessage({ text: success(value) });
      onDone?.(value);
      onChange?.();
    } catch (error) {
      setMessage({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  function doTriage(status: string) {
    if (!api || writeDisabled) return;
    triage.change((current) => current === status ? (status === 'watchlist' && ['news', 'tenders'].includes(row.section) ? null : 'unreviewed') : status,
      async (next) => {
        const saved = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', {
          section: row.section, sourceId: row.sourceId, ...(row.nodeType ? { nodeType: row.nodeType } : {}),
          status: next, ...(note.trim() && { note: note.trim() }),
          ...(tags.trim() && { tags: tags.split(/[，,]/).map((item) => item.trim()).filter(Boolean) }),
        });
        setNote('');
        setTags('');
        return saved.currentStatus ?? saved.status;
      }, onChange);
  }
  function conversionStatus(status: string) {
    if (status === 'completed') return '转化已完成';
    if (status === 'failed') return '转化待重试';
    return '转化已进入待办';
  }
  function clearConversionInputs() {
    setCandidateA('');
    setCandidateB('');
    setModelCode('');
    setSummary('');
  }
  function doConversion(action: string, extra: object = {}) {
    onDecisionChange(undefined);
    const values = { action, sourceId: row.sourceId, retry: true, ...extra };
    return submit<{ status: string; confirmation?: string; expiresAt?: string }>(
      'convertToOntology', { ...values, prepareConfirmation: true }, (result) => {
        if (result.status === 'confirmation_required' && result.confirmation && result.expiresAt) {
          const { confirmation, expiresAt } = result;
          onDecisionChange({
            key: recordKey,
            title: rowTitle(row),
            values,
            confirmation,
            expiresAt,
            onCancel: () => setMessage(undefined),
            onConfirm: () => {
              if (Date.parse(expiresAt) <= Date.now()) {
                setMessage({ error: '确认已过期，请重新发起转化' });
                return;
              }
              void submit<{ status: string }>(
                'convertToOntology',
                { ...values, confirmation },
                ({ status }) => conversionStatus(status),
                clearConversionInputs,
              );
            },
          });
          return '请确认提交本体动作';
        }
        return conversionStatus(result.status);
      },
      (result) => {
        if (result.status !== 'confirmation_required') clearConversionInputs();
      },
    );
  }

  const source = row.payload.url ?? row.payload.officialUrl ?? row.payload.website;
  const companyProfileMetrics = row.section === 'companies' ? (() => {
    const rev = companyRevenue(row.payload.revenue);
    const activityCount = typeof row.activity?.count === 'number' && Number.isFinite(row.activity.count)
      ? `${row.activity.count.toLocaleString('zh-CN')} 条` : '—';
    return <dl className="cry-ins-company-metrics">
      <div><dt>营收</dt><dd><span className="cry-ins-num" title={rev.rate && rev.rate !== 1 ? `${rev.source} · 参考汇率 ${rev.rate}` : rev.source}>
        {rev.label}{rev.code && <>（{rev.source}）</>}
      </span></dd></div>
      <div><dt>员工数</dt><dd>{formatCompanyMetric(row.payload.headcount)}</dd></div>
      <div><dt>近 3 个月动态</dt><dd>{activityCount}</dd></div>
    </dl>;
  })() : null;
  const companyNewsHref = row.section === 'companies'
    ? '/insights/news?' + new URLSearchParams({
      companyId: row.sourceId,
      from: '/insights/companies?' + new URLSearchParams({ sourceId: row.sourceId }),
    }).toString()
    : '';
  return <div className="cry-ins-drawer-body" data-section={row.section}>
    {row.section === 'products' && <ProductImage row={row} size="detail" />}
    {row.section === 'companies' ? <>
      <section className="cry-ins-profile-section" data-profile-part="overview" aria-label="基本概况与核验指标">
        <h3>基本概况与核验指标</h3>
        <dl>{fields.companies.map(([key, name]) => <React.Fragment key={key}>
          <dt>{name}</dt><dd>{rowField(row, key)}</dd>
        </React.Fragment>)}</dl>
        {companyProfileMetrics}
        <CompanyFacts row={row} />
        <div className="cry-ins-toolbar cry-ins-light-actions">
          <ShareButton row={row} />
          <ActionLink href={companyNewsHref}>公司动态</ActionLink>
          <ExternalLink value={source}>访问官网 <ActionIcon kind="open" /></ExternalLink>
        </div>
      </section>
      {children}
    </> : <>
      <dl>{fields[row.section]?.map(([key, name]) => <React.Fragment key={key}>
        <dt>{name}</dt><dd>{key === 'budget' ? <TenderBudget row={row} details /> : rowField(row, key)}</dd>
      </React.Fragment>)}</dl>
      {row.section === 'news' && newsInsight(row.payload) && <p className="cry-ins-story-insight"><strong>洞察</strong> {newsInsight(row.payload)}</p>}
      <div className="cry-ins-toolbar cry-ins-light-actions">
        {row.section !== 'exhibitions' && <ShareButton row={row} />}
        {row.section === 'products' && <Button variant="outline" onClick={() => {
          conversion.current?.scrollIntoView({ block: 'center' });
          conversion.current?.form?.querySelector('input')?.focus({ preventScroll: true });
        }}>研发对标</Button>}
        {children && row.section === 'products' && children}
      </div>
      <ExternalLink value={row.section === 'exhibitions' ? null : source}>{row.section === 'products' ? '访问官网' : '查看公开原文'} <ActionIcon kind="open" /></ExternalLink>
      {row.section === 'products' && <ProductEvidence row={row} />}
      {row.section === 'tenders' && <TenderEvidence row={row} />}
      {row.section !== 'products' && children}
    </>}
    <section className="sw-form-card cry-ins-actions" aria-label="研判与转化">
      <h3>研判与转化</h3>
      <Label>研判备注<Textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} /></Label>
      <Label>标签<Input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="用逗号分隔" /></Label>
      <div className="sw-form-actions">
        {(['useful', 'noise', 'watchlist'] as const).map((status) => <Button variant="outline" key={status}
          disabled={writeDisabled} aria-pressed={triage.value === status} onClick={() => doTriage(status)}>
          {{ useful: '有用', noise: '噪音', watchlist: '待观察' }[status]}
        </Button>)}
        {target && <Button variant="outline" aria-pressed={follow.value} disabled={writeDisabled || follows.loading || Boolean(follows.error)}
          onClick={() => {
            if (api && !writeDisabled) follow.change((current) => !current, async (following) => {
              const result = await request<{ following: boolean }>(api, 'toggleFollow', 'post', { ...target, following });
              return result.following;
            }, onChange);
          }}>{follow.value ? '取消关注' : '关注'}</Button>}
        {row.section === 'companies' && <a href={'/insights/products?' + new URLSearchParams({ companyId: row.sourceId })}>查找研发对标机型</a>}
      </div>
      {row.section === 'tenders' && <form className="sw-form-grid" onSubmit={(event) => {
        event.preventDefault();
        void doConversion('tender_to_opportunity', candidateA.trim() && candidateB.trim()
          ? { candidateAUrn: candidateA.trim(), candidateBUrn: candidateB.trim() } : {});
      }}>
        <Label>候选客商 URN A<Input value={candidateA} maxLength={255} onChange={(event) => {
          setCandidateA(event.target.value);
          onDecisionChange(undefined);
        }} /></Label>
        <Label>候选客商 URN B<Input value={candidateB} maxLength={255} onChange={(event) => {
          setCandidateB(event.target.value);
          onDecisionChange(undefined);
        }} /></Label>
        <Button type="submit"
          ref={conversion} disabled={writeDisabled || busy || Boolean(candidateA.trim()) !== Boolean(candidateB.trim())}>转商机本体</Button>
      </form>}
      {row.section === 'products' && <form className="sw-form-grid" onSubmit={(event) => {
        event.preventDefault();
        void doConversion('product_to_benchmark', { targetModelCode: modelCode.trim() });
      }}>
        <Label>自有 ProductModel 型号<Input required value={modelCode} maxLength={180}
          onChange={(event) => { setModelCode(event.target.value); onDecisionChange(undefined); }} /></Label>
        <Button type="submit" ref={conversion} disabled={busy || !modelCode.trim()}>提交研发对标</Button>
      </form>}
      {segmentId && <form className="sw-form-grid" onSubmit={(event) => {
        event.preventDefault();
        void doConversion('market_to_planning_gap', { sourceId: segmentId, summary: summary.trim() });
      }}>
        {marketSegments && <Label>细分方向<Select label="细分方向" value={segmentId}
          onValueChange={(value) => { setSegment(value); onDecisionChange(undefined); }}
          options={marketSegments.map(({ id, name }) => ({ value: id, label: name }))} /></Label>}
        <Label>市场空白说明<Textarea required value={summary} maxLength={2000} onChange={(event) => setSummary(event.target.value)} /></Label>
        <Button type="submit" disabled={busy || !summary.trim()}>推送市场空白线索至规划工作台</Button>
      </form>}
      {message?.text && <p role="status">{message.text}</p>}
      <ResultState error={message?.error || triage.error || follow.error || follows.error} />
    </section>
  </div>;
}

export function Detail({
  row, close, onChange, children, startAtAction = false, marketSegments, writeDisabled = false,
  onPrev, onNext, position, returnFocus, onRestoreAnchor,
}: DetailProps) {
  const recordKey = `${row.section}:${row.id}`;
  const opener = React.useRef<HTMLElement | null>(null);
  React.useState(() => {
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) opener.current = active;
  });
  const returnFocusRef = React.useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const onRestoreAnchorRef = React.useRef(onRestoreAnchor);
  onRestoreAnchorRef.current = onRestoreAnchor;
  React.useEffect(() => () => {
    if (typeof document === 'undefined') return;
    onRestoreAnchorRef.current?.();
    const currentFocus = document.activeElement;
    if (currentFocus && currentFocus !== document.body && currentFocus !== document.documentElement && currentFocus.isConnected) return;
    const preferred = returnFocusRef.current?.();
    const connectedPreferred = preferred?.isConnected ? preferred : null;
    const connectedOpener = opener.current?.isConnected ? opener.current : null;
    const target = connectedPreferred ?? connectedOpener;
    if (target) target.focus({ preventScroll: Boolean(onRestoreAnchorRef.current) || !connectedOpener });
  }, []);
  const [drawerState, setDrawerState] = React.useState<{ key: string; dirty: boolean; busy: boolean }>({
    key: recordKey, dirty: false, busy: false,
  });
  const [decision, setDecision] = React.useState<PendingDecision>();
  const activeDecision = decision?.key === recordKey ? decision : undefined;
  const dirty = (drawerState.key === recordKey && drawerState.dirty) || Boolean(activeDecision);
  const busy = drawerState.key === recordKey && drawerState.busy;
  const wide = row.section === 'products' || row.section === 'companies' || row.section === 'tenders';

  return <>
    <DetailDrawer
      open
      onOpenChange={(open) => { if (!open) close(); }}
      title={rowTitle(row)}
      code={sectionLabel(row.section)}
      closeLabel="关闭详情"
      size={wide ? 'lg' : 'md'}
      recordKey={recordKey}
      onPrev={onPrev}
      onNext={onNext}
      position={position}
      dirty={dirty}
      busy={busy}
      returnFocus={returnFocus}
      className="cry-ins-drawer"
    >
      <DetailBody
        row={row}
        recordKey={recordKey}
        onChange={onChange}
        startAtAction={startAtAction}
        marketSegments={marketSegments}
        writeDisabled={writeDisabled}
        onStateChange={setDrawerState}
        onDecisionChange={setDecision}
      >
        {children}
      </DetailBody>
    </DetailDrawer>
    {activeDecision && <AlertDialog open onOpenChange={(open) => { if (!open) setDecision(undefined); }}>
      <AlertDialogContent>
        <AlertDialogTitle>确认提交本体动作？</AlertDialogTitle>
        <AlertDialogDescription>将使用「{activeDecision.title}」的研判信息提交转化。</AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} onClick={activeDecision.onCancel}>取消确认</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={() => {
            setDecision(undefined);
            activeDecision.onConfirm();
          }}>确认提交</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>}
  </>;
}

export function formatBudget(row: InsightsRow) {
  return tenderBudget(row.payload.budget, row.payload.currency, row.payload.region === 'domestic')?.label ?? display(row.payload.budget);
}

export function TenderBudget({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  const budget = tenderBudget(row.payload.budget, row.payload.currency, row.payload.region === 'domestic');
  if (!budget) return <span className="cry-ins-num">{display(row.payload.budget)}</span>;
  return <span className="cry-ins-num" title={budget.rate && budget.rate !== 1 ? `${budget.source} · 参考汇率 ${budget.rate}` : budget.source}>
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
    <WorkbenchDataTable label="参数与公开证据" rows={specs.map((spec, index) => ({ spec, index }))}
      rowKey={row => row.index} pagination={null} empty="暂无参数记录" columns={[
        { key: 'metric', header: '指标', cell: ({ spec }) => <>{display(spec.label ?? spec.key)}
          {spec.condition && <small>{display(spec.condition)}</small>}</> },
        { key: 'value', header: '值', cell: ({ spec }) => valueWithUnit(spec) },
        { key: 'status', header: '核验状态', cell: ({ spec }) =>
          <StatusPill tone={spec.verification === 'verified' ? 'ok' : 'quiet'}>
            {verificationLabels[display(spec.verification)] ?? '待核验'}
          </StatusPill> },
        { key: 'normalized', header: '归一化值', cell: ({ spec: { normalized } }) =>
          normalized && typeof normalized === 'object' && !Array.isArray(normalized) ? valueWithUnit(normalized) : display(normalized) },
        { key: 'sources', header: '公开来源', cell: ({ spec }) => {
          const sources = [...new Set([spec.sourceUrl, ...(Array.isArray(spec.sourceUrls) ? spec.sourceUrls : [])]
            .flatMap(value => externalLink(value) ?? []))];
          return sources.length ? sources.map((source, i) =>
            <React.Fragment key={source}><ExternalLink value={source}>来源 {i + 1} <ActionIcon kind="open" /></ExternalLink>{' '}</React.Fragment>) : '—';
        } },
      ]} />
    {(['statusEvidence', 'launchEvidence'] as const).map((field) => {
      const entries = records(row.payload[field]);
      if (!entries.length) return null;
      return <div key={field}><h3>{field === 'statusEvidence' ? '上市状态证据' : '推出年份证据'}</h3>
        <ul>{entries.map((entry, index) => <li key={index}>
          {display(entry.quote ?? entry.observedAt)} <ExternalLink value={entry.sourceUrl}>公开来源 <ActionIcon kind="open" /></ExternalLink>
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
      {fact.period ? ' · ' + display(fact.period) : ''} <ExternalLink value={fact.sourceUrl}>公开来源 <ActionIcon kind="open" /></ExternalLink>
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
      {' '}<ExternalLink value={lot.sourceUrl ?? lot.url}>标段来源 <ActionIcon kind="open" /></ExternalLink>
    </li>)}</ul>}
    <p>中标方 · {display(winners)}</p>
    {contacts.length > 0 && <><h3>采购机构渠道</h3><dl>{contacts.map(([key, value]) => (
      <React.Fragment key={key}><dt>{contactLabels[key]}</dt><dd>{value}</dd></React.Fragment>
    ))}</dl></>}
  </section>;
}
