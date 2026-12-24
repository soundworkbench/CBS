import { errorText } from '../api/feedback';
import { Button, Checkbox, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { RecordDetailLayout, type RecordDetailTab } from '@soundworkbench/workbench-kit';
import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import { ensureKitRecordsStyles, numericCell, Skeleton } from '../ui/WorkbenchDensity';
import React, { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  PART_DETAIL_TABS,
  resolvePartDetailTab,
  type CompanyPart,
  type PartDetail,
  type PartDocument,
} from '../../shared/part-selector';
import { formatTierPrices, operatingTemperature, PartCompareModal } from './PartCompareModal';
import { FileCover, PartFilePreview } from './PartFilePreview';
import { partDetailHash, partSelectorApi, type PartSelectorApi } from './partSelectorApi';
import { partSelectorColors as c, partStyles as s } from './partSelectorStyles';
import { usePartComparison, type PartComparison } from './usePartComparison';

export interface PartDetailPageProps {
  sapCode: string;
  api?: PartSelectorApi;
  comparison?: PartComparison;
  backLabel?: string;
  onBack?: () => void;
  onOpenPart?: (sapCode: string) => void;
  onStartReplacement?: (part: CompanyPart) => void;
  onEditEngineering?: (sapCode: string) => void;
  onOpenVault?: (sapCode: string) => void;
  refreshRevision?: number;
  initialTab?: string | number;
}

function readPartTabFromLocation(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const hash = window.location.hash ?? '';
    const qIdx = hash.indexOf('?');
    if (qIdx !== -1) {
      const hashTab = new URLSearchParams(hash.slice(qIdx + 1)).get('tab');
      if (hashTab) return hashTab;
    }
    const searchTab = new URLSearchParams(window.location.search ?? '').get('tab');
    return searchTab || undefined;
  } catch {
    return undefined;
  }
}

interface IndexedDetailRow {
  id: number;
  cells: ReactNode[];
}

function DetailTable({ columns, rows, empty, numeric = [] }: { columns: string[]; rows: ReactNode[][]; empty: string; numeric?: number[] }) {
  const columnsKey = columns.join('\0');
  const numericKey = numeric.join(',');
  const tableColumns = useMemo<WorkbenchColumn<IndexedDetailRow>[]>(() => columns.map((column, index) => ({
    key: `col-${index}`,
    header: column,
    align: numeric.includes(index) ? 'right' : undefined,
    cell: (row) => {
      const value = row.cells[index] ?? '—';
      return numeric.includes(index) ? <span style={numericCell}>{value}</span> : value;
    },
  })), [columnsKey, numericKey]);
  const indexedRows = useMemo<IndexedDetailRow[]>(() => rows.map((cells, id) => ({ id, cells })), [rows]);
  if (!rows.length) return <div style={s.empty}>{empty}</div>;
  return (
    <div style={s.tableWrap}>
      <WorkbenchDataTable<IndexedDetailRow>
        label={columns.join('、')}
        rows={indexedRows}
        columns={tableColumns}
        rowKey={(row) => row.id}
        pagination={null}
        empty={empty}
      />
    </div>
  );
}

const PART_DETAIL_TAB_IDS = ['spec-docs', 'where-used', 'avl-ecn', 'quality'] as const;
const DETAIL_SECTION_TITLE: React.CSSProperties = { margin: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.4 };
const ACTION_BUTTON_STYLE: React.CSSProperties = { width: '100%', minWidth: 0, justifyContent: 'center' };

function PartDetailContent({
  sapCode, api, comparison, backLabel = '返回物料台账', onBack, onOpenPart, onStartReplacement, onEditEngineering, onOpenVault, refreshRevision, initialTab,
}: Omit<PartDetailPageProps, 'api'> & { api: PartSelectorApi }) {
  const [state, setState] = useState<{ code: string; detail?: PartDetail; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setState((previous) => previous?.code === sapCode && previous.detail ? previous : undefined);
    api.detail(sapCode).then((detail) => { if (active) setState({ code: sapCode, detail }); })
      .catch((error: unknown) => {
        if (active) setState((previous) => ({
          code: sapCode,
          detail: previous?.code === sapCode ? previous.detail : undefined,
          error: errorText(error, '物料详情暂不可用'),
        }));
      });
    return () => { active = false; };
  }, [api, retry, sapCode, refreshRevision]);

  const detail = state?.code === sapCode ? state.detail : undefined;
  const error = state?.code === sapCode ? state.error : undefined;
  const loading = !detail && !error;
  const part = detail?.part;

  const resolvedInitial = resolvePartDetailTab(initialTab ?? readPartTabFromLocation());
  const [tab, setTab] = useState(resolvedInitial.tabIndex);
  const specsSectionRef = useRef<HTMLElement | null>(null);
  const docsSectionRef = useRef<HTMLElement | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [similar, setSimilar] = useState<CompanyPart[] | null>(null);
  const [similarBusy, setSimilarBusy] = useState(false);
  const [similarError, setSimilarError] = useState('');
  const [comparing, setComparing] = useState(false);
  const [preview, setPreview] = useState<PartDocument | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const similarRequest = useRef(0);
  const compare = usePartComparison(comparison);
  const datasheet = detail?.files.find((file) => file.id === detail.datasheetFileId);
  const step = detail?.files.find((file) => file.media === 'step');
  const image = detail?.files.find((file) => file.media === 'image');
  const hash = partDetailHash(part?.sapCode ?? sapCode);
  const qualifiedAvlCount = detail ? detail.avl.filter(({ status }) => ['approved', 'qualified', '合格'].includes(status)).length : 0;

  useEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useEffect(() => {
    const resolved = resolvePartDetailTab(initialTab ?? readPartTabFromLocation());
    setTab(resolved.tabIndex);
    if (detail && resolved.tabIndex === 0 && resolved.section) {
      const target = resolved.section === 'docs' ? docsSectionRef.current : specsSectionRef.current;
      if (target) {
        if (typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        target.focus({ preventScroll: true });
      }
    }
  }, [initialTab, detail]);

  function toggleParam(key: string) {
    similarRequest.current += 1;
    setSimilar(null);
    setSimilarError('');
    setSimilarBusy(false);
    setPicked((previous) => previous.includes(key)
      ? previous.filter((selected) => selected !== key)
      : previous.length < 6 ? [...previous, key] : previous);
  }

  async function findSimilar() {
    if (!part) return;
    const request = ++similarRequest.current;
    setSimilarBusy(true);
    setSimilarError('');
    setSimilar(null);
    try {
      const rows = await api.similar(part.sapCode, picked);
      if (similarRequest.current === request) setSimilar(rows);
    } catch (error) {
      if (similarRequest.current === request) setSimilarError(errorText(error, '无法检索替代料'));
    } finally {
      if (similarRequest.current === request) setSimilarBusy(false);
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(`已复制${label}`);
    } catch {
      setCopyStatus(`无法复制${label}`);
    }
  }

  function openPart(code: string) {
    return <a href={partDetailHash(code)} onClick={onOpenPart ? (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        onOpenPart(code);
      }
    } : undefined}>{code}</a>;
  }

  const handleBack = onBack ?? (() => {
    if (typeof window !== 'undefined') window.location.hash = '#plm/parts';
  });

  if (!detail || !part) {
    const fallbackComposer = loading ? (
      <div role="status" aria-label="正在加载物料详情" style={{ display: 'grid', gap: 14 }}>
        <div style={s.heroGrid}>
          {['物料信息', '工程决策'].map((item) => <div key={item} style={{ ...s.panel, padding: 16, display: 'grid', gap: 12 }}>
            <Skeleton width="48%" height={16} /><Skeleton width="80%" /><Skeleton width="65%" />
          </div>)}
        </div>
        <div style={{ ...s.panel, padding: 16, display: 'grid', gap: 12 }}>
          <Skeleton width="min(100%, 360px)" height={28} /><Skeleton width="84%" /><Skeleton width="72%" />
        </div>
      </div>
    ) : (
      <div role="alert" style={s.error}>
        {error} <Button size="sm" variant="outline" onClick={() => setRetry((value) => value + 1)}>重试</Button>
      </div>
    );

    const fallbackRelated = loading ? (
      <div style={{ display: 'grid', gap: 10 }}>
        <Skeleton width="48%" height={16} />
        <Skeleton width="80%" />
        <Skeleton width="65%" />
      </div>
    ) : <p style={s.muted}>暂无关联信息</p>;

    return (
      <section style={{ minWidth: 0, minHeight: '100%' }} aria-busy={loading}>
        <RecordDetailLayout
          code={sapCode}
          title={loading ? '正在加载物料详情…' : '物料详情暂不可用'}
          onBack={handleBack}
          backLabel={backLabel}
          tabs={[]}
          composer={fallbackComposer}
          related={fallbackRelated}
        />
      </section>
    );
  }

  const canFindSimilar = part.parameters.some(param => !param.displayOnly);
  const specs = part.parameters.length ? <>
    {canFindSimilar && <div style={{ ...s.spread, padding: '12px' }}>
      <span>选择 1–6 个参数查找同封装替代料 · 已选 {picked.length}/6</span>
      <Button size="sm" disabled={!picked.length || similarBusy}
        onClick={() => void findSimilar()}>{similarBusy ? '正在查找…' : '找库内同参数替代料'}</Button>
    </div>}
    <DetailTable columns={['选择', '参数', '规格值']} empty="暂无结构化规格"
      rows={part.parameters.map(({ key, label, value, displayOnly }) => [
        displayOnly ? <span style={s.muted}>仅展示</span> : <Checkbox style={s.checkbox} aria-label={label} checked={picked.includes(key)}
          disabled={picked.length === 6 && !picked.includes(key)} onCheckedChange={() => toggleParam(key)} />,
        label, value,
      ])} />
    {similarError && <p role="alert" style={s.error}>{similarError}</p>}
    {similar && <section aria-label="库内替代结果">
      <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px 12px 4px' }}>库内替代结果</h3>
      <DetailTable numeric={[4]} columns={['SAP 料号', '型号 / 名称', '封装', '优选', '整机引用']}
        rows={similar.map((candidate) => [
          openPart(candidate.sapCode), candidate.mpn || candidate.name, candidate.packageCode,
          candidate.preferredGrade, candidate.reuseCount,
        ])} empty="没有匹配所选参数与封装的优选物料" />
    </section>}
  </> : <div style={{ ...s.spread, padding: '12px 15px' }}>
    <p style={{ ...s.muted, margin: 0 }}>暂无结构化规格。请由物料工程师在物料主数据中维护参数，再查找同参数替代料。</p>
    {onEditEngineering && <Button size="sm" variant="outline"
      data-plm-drawer-trigger onClick={() => onEditEngineering(part.sapCode)}>工程主数据补录</Button>}
  </div>;

  const documents = <DetailTable columns={['图档', '类别', '版本', '操作']} empty="暂无可查看的受控图档"
    rows={detail.files.map((file) => [
      file.name, ({ pdf: 'PDF', step: '3D STEP', image: '图片', other: '图档' })[file.media],
      file.version, file.media === 'other' ? '电子仓查看' : <Button size="sm" variant="outline"
        onClick={() => setPreview(file)}>预览</Button>,
    ])} />;
  const specsAndDocs = (
    <div>
      <section
        ref={specsSectionRef}
        tabIndex={-1}
        aria-label="参数规格"
        data-part-detail-section="specs"
      >
        <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px 12px 4px' }}>参数规格</h3>
        {specs}
      </section>
      <section
        ref={docsSectionRef}
        tabIndex={-1}
        aria-label="规格书图档"
        data-part-detail-section="docs"
        style={{ borderTop: `1px solid ${c.border}` }}
      >
        <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px 12px 4px' }}>规格书图档</h3>
        {documents}
      </section>
    </div>
  );
  const whereUsed = <DetailTable columns={['整机料号', '整机名称', '防护护栏']} empty="暂无整机引用"
    rows={detail.whereUsed.map((row) => [openPart(row.sapCode), row.name,
      row.exLocked ? <strong style={s.error}>防护禁替</strong> : '—',
    ])} />;
  const avl = <>
    <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px' }}>二供 AVL</h3>
    <DetailTable columns={['供应商', 'MPN', '状态', '核验编号']} empty="暂无二供记录"
      rows={detail.avl.map((row) => [row.supplier, row.mpn, row.status, row.ref])} />
    <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px' }}>关联 ECN</h3>
    <DetailTable columns={['ECN 编号', '状态']} empty="暂无关联变更"
      rows={detail.changes.map((row) => [row.ref, row.status])} />
  </>;
  const quality = <>
    <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px' }}>合规证书</h3>
    <DetailTable columns={['证书编号', '类别', '状态', '到期日期']} empty="暂无关联证书"
      rows={detail.compliance.map((row) => [row.ref, row.type, row.status, row.expiresAt])} />
    <h3 style={{ ...DETAIL_SECTION_TITLE, padding: '12px' }}>RMA 摘要</h3>
    <DetailTable columns={['记录编号', '关联物料', '原因类别', '严重度', '状态']} empty="暂无关联 RMA"
      rows={detail.rma.map((row) => [row.ref, row.productSapCode, row.category, row.severity, row.status])} />
  </>;

  const summaryProperties = [
    {
      id: 'part-info',
      title: '关键属性',
      content: (
        <section aria-label="物料信息">
          <dl style={{ ...s.infoGrid, margin: 0 }}>
            {Object.entries({
              品牌: part.manufacturer, MPN: part.mpn, 封装: part.packageCode, 优选等级: part.preferredGrade,
              工作温区: operatingTemperature(part),
              核心规格: [part.description, ...part.parameters.slice(0, 3).map(({ value }) => value)].filter(Boolean).join(' · '),
            }).map(([label, value]) => <div key={label}>
              <dt style={s.muted}>{label}</dt><dd style={s.infoValue}>{value || '—'}</dd>
            </div>)}
          </dl>
        </section>
      ),
    },
    {
      id: 'part-media',
      title: '图档与 3D',
      content: (
        <>
          {(image || datasheet || step) && <section aria-label="物料图档">
            {image && <FileCover file={image} onPreview={() => setPreview(image)} />}
            <div style={s.row}>
              {datasheet && <Button size="sm" variant="outline"
                onClick={() => setPreview(datasheet)}>规格书 PDF</Button>}
              {step && <Button size="sm" variant="outline"
                onClick={() => setPreview(step)}>3D STEP 预览</Button>}
            </div>
          </section>}
          {!image && <div style={{ ...s.spread, marginTop: 8 }}>
            <p style={{ ...s.muted, margin: 0 }}>暂无封装图。可在受控图档中补录。</p>
            {onOpenVault && <Button size="sm" variant="outline"
              onClick={() => onOpenVault(part.sapCode)}>前往受控图档</Button>}
          </div>}
        </>
      ),
    },
  ];

  const decisionActions = (
    <div
      data-part-detail-actions="true"
      style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, width: '100%' }}
    >
      <Button size="sm" variant="outline" style={ACTION_BUTTON_STYLE} onClick={() => void copy(hash, '分享链接')}>复制分享链接</Button>
      <Button size="sm" variant="outline" style={ACTION_BUTTON_STYLE} disabled={compare.unavailable(part)}
        aria-pressed={compare.selected(part)} onClick={() => compare.toggle(part)}>
        {compare.selected(part) ? '已在对比' : '加入对比'}
      </Button>
      {(canFindSimilar || (onStartReplacement && !detail.exLocked)) && <Button size="sm" style={ACTION_BUTTON_STYLE} onClick={() => {
        if (onStartReplacement && !detail.exLocked) onStartReplacement(part);
        else {
          setTab(0);
          specsSectionRef.current?.focus({ preventScroll: true });
        }
      }}>{detail.exLocked ? '查找替代' : '发起替代'}</Button>}
      <Button size="sm" variant="outline" style={ACTION_BUTTON_STYLE} disabled={!detail.ecadKey}
        onClick={() => void copy(detail.ecadKey, ' ECAD 键')}>复制 ECAD 键</Button>
      {compare.parts.length >= 2 && <Button size="sm" variant="outline" style={ACTION_BUTTON_STYLE} onClick={() => setComparing(true)}>查看对比</Button>}
    </div>
  );

  const detailTabs: RecordDetailTab[] = [
    { id: PART_DETAIL_TAB_IDS[0], label: PART_DETAIL_TABS[0], content: specsAndDocs },
    { id: PART_DETAIL_TAB_IDS[1], label: PART_DETAIL_TABS[1], content: whereUsed },
    { id: PART_DETAIL_TAB_IDS[2], label: PART_DETAIL_TABS[2], content: avl },
    { id: PART_DETAIL_TAB_IDS[3], label: PART_DETAIL_TABS[3], content: quality },
  ];

  const relatedRail = (
    <section style={{ display: 'grid', gap: 10 }}>
      <h3 style={DETAIL_SECTION_TITLE}>工程决策卡</h3>
      <div style={s.spread}><span style={s.muted}>整机引用</span><strong>{part.reuseCount} 台</strong></div>
      <div style={s.spread}><span style={s.muted}>合格供应</span><strong>{qualifiedAvlCount} 家</strong></div>
      {detail.exLocked && <p role="status" style={s.notice}>命中防护禁替护栏，替代引入须走受控变更评审。</p>}
      <div style={{ ...s.stage, minHeight: 0, display: 'block', padding: '8px 10px', marginBottom: 0 }}>
        <div style={s.muted}>公开目录参考价区间</div>
        <strong>{formatTierPrices(part.publicTierPrices)}</strong>
        {part.publicTierPrices.length > 0 && <div style={{ ...s.muted, whiteSpace: 'pre-line' }}>
          {formatTierPrices(part.publicTierPrices, true)}
        </div>}
      </div>
      <div style={{ ...s.spread, borderTop: `1px solid ${c.border}`, paddingTop: 8 }}>
        <span style={s.muted}>关联变更 / 证书 / RMA</span>
        <strong>{detail.changes.length} / {detail.compliance.length} / {detail.rma.length}</strong>
      </div>
    </section>
  );

  const alertCount = (detail.exLocked ? 1 : 0) + detail.rma.filter((item) => item.status === 'open').length;

  return (
    <section style={{ minWidth: 0, minHeight: '100%' }} aria-busy={false}>
      <RecordDetailLayout
        code={part.sapCode}
        title={part.name || part.mpn || part.sapCode}
        subtitle={[part.manufacturer, part.mpn, part.packageCode].filter(Boolean).join(' · ') || undefined}
        status={part.lifecycle ? <StatusPill tone="info">{part.lifecycle}</StatusPill> : undefined}
        metric={`${part.reuseCount} 台引用 · ${qualifiedAvlCount} 家二供`}
        actions={decisionActions}
        onBack={handleBack}
        backLabel={backLabel}
        properties={summaryProperties}
        tabs={detailTabs}
        activeTab={PART_DETAIL_TAB_IDS[tab] ?? PART_DETAIL_TAB_IDS[0]}
        onTabChange={(id) => {
          const nextIdx = PART_DETAIL_TAB_IDS.indexOf(id as typeof PART_DETAIL_TAB_IDS[number]);
          if (nextIdx >= 0) setTab(nextIdx);
        }}
        composer={copyStatus ? <div role="status" style={s.muted}>{copyStatus}</div> : undefined}
        related={relatedRail}
        alertCount={alertCount}
      />
      {preview && <PartFilePreview file={preview} sapCode={part.sapCode} onClose={() => setPreview(null)} />}
      {comparing && <PartCompareModal parts={compare.parts} onClose={() => setComparing(false)} />}
    </section>
  );
}

export function PartDetailPage({ api = partSelectorApi, ...props }: PartDetailPageProps) {
  return <PartDetailContent key={props.sapCode} api={api} {...props} />;
}
