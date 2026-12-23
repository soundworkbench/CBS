import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  Checkbox,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataCard,
} from '@soundworkbench/workbench-kit/patterns';
import { Pencil, Play, Plus } from 'lucide-react';
import type { EvidenceGrade, Graded, JsonObject, LockedNode, MetricQueryResult, MetricView, Page } from '../contracts';
import type { Session } from './conflict-action';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { formatMetricUnit, formatRoleLabel, ontologyWords } from './i18n';
import { lockedMetricsQuery } from './queries';
import { failureMessage, listAllLockedNodes, useResource } from './resources';

function EvidenceGradePill({
  grade,
  degraded = false,
  chinese,
}: {
  grade?: EvidenceGrade;
  degraded?: boolean;
  chinese: boolean;
}) {
  const words = ontologyWords(chinese);
  const resolved: EvidenceGrade = grade ?? 'empirical_estimate';
  if (resolved === 'constitution_proved') {
    return <StatusPill tone="ok">{words.gradeConstitutionProved}</StatusPill>;
  }
  if (resolved === 'certified_rule') {
    return <StatusPill tone="info">{words.gradeCertifiedRule}</StatusPill>;
  }
  return (
    <StatusPill tone="warn">
      {degraded ? words.gradePendingEstimate : words.gradeEmpiricalEstimate}
    </StatusPill>
  );
}

const METRIC_WRITER_ROLES = new Set(['root', 'ontology_steward']);
const ASSIGNABLE_ROLES = ['root', 'ontology_steward', 'ontology_reviewer', 'ontology_reader'] as const;

const SOURCE_VIEW_DIMENSIONS: Record<string, readonly string[]> = {
  ontology_entity_counts: ['entity_type', 'owner_line', 'status'],
  ontology_conflict_summary: ['entity_type', 'conflict_kind', 'state'],
};

function readSpecString(spec: JsonObject | undefined, ...keys: string[]) {
  if (!spec || typeof spec !== 'object') return '';
  for (const key of keys) {
    const value = spec[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function formatNumber(value: number, chinese: boolean) {
  return value.toLocaleString(chinese ? 'zh-CN' : 'en-US');
}

function formatTimestamp(value: string, chinese: boolean) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString(chinese ? 'zh-CN' : 'en-US');
}

function isDegradedState(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'pending_data' || normalized === 'degraded' || normalized === 'placeholder';
}

function isPendingMetric(metric: MetricView): boolean {
  return isDegradedState(readSpecString(metric.measure_spec_json, 'source_state'));
}

function resolveMetricGrade(metric: MetricView & { evidence_grade?: EvidenceGrade }): EvidenceGrade {
  return metric.evidence_grade ?? (isPendingMetric(metric) ? 'empirical_estimate' : 'certified_rule');
}

export function MetricExplorer({
  api,
  session,
  chinese,
  refresh,
  onRefresh,
}: {
  api: WorkbenchApi;
  session?: Session;
  chinese: boolean;
  refresh: number;
  onRefresh(): void;
}) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);
  const roles = session?.actor.roles ?? [];
  const canEdit = roles.some(role => METRIC_WRITER_ROLES.has(role));
  const isAdmin = roles.includes('root');

  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [sort, setSort] = useState<CollectionSort | null>(null);
  const [drawerMode, setDrawerMode] = useState<'closed' | 'inspect' | 'create' | 'edit'>('closed');
  const [selectedMetric, setSelectedMetric] = useState<(MetricView & { evidence_grade?: EvidenceGrade }) | null>(null);
  const [selectedDimensions, setSelectedDimensions] = useState<string[]>([]);
  const [querying, setQuerying] = useState(false);
  const [queryResult, setQueryResult] = useState<{ data: MetricQueryResult; queriedAt: string } | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);
  const [localLocks, setLocalLocks] = useState<Record<string, LockedNode>>({});
  const [lockFormOpen, setLockFormOpen] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [lockSaving, setLockSaving] = useState(false);
  const querySeqRef = useRef(0);

  useEffect(() => () => {
    querySeqRef.current += 1;
  }, []);

  // Upsert metric form state
  const [metricCode, setMetricCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [domainId, setDomainId] = useState('');
  const [description, setDescription] = useState('');
  const [sourceViewKey, setSourceViewKey] = useState('ontology_entity_counts');
  const [allowedDimensions, setAllowedDimensions] = useState<string[]>(['entity_type']);
  const [unit, setUnit] = useState('');
  const [formula, setFormula] = useState('');
  const [certifiedBy, setCertifiedBy] = useState('');
  const [visibilityRoles, setVisibilityRoles] = useState<string[]>([]);
  const [status, setStatus] = useState<'active' | 'deprecated'>('active');
  const [editLockVersion, setEditLockVersion] = useState<number | undefined>(undefined);

  const metricQuery = useMemo(
    () => ({ offset, ...(domainFilter.trim() && { domain_id: domainFilter.trim() }) }),
    [offset, domainFilter],
  );
  const metricPage = useResource<Page<Graded<MetricView>>>(api, 'listMetrics', metricQuery, refresh, chinese);
  const lockedPage = useResource<Page<LockedNode>>(api, 'listLockedNodes', lockedMetricsQuery, refresh, chinese, listAllLockedNodes);

  const serverLockMap = useMemo(() => {
    const map = new Map<string, LockedNode>();
    const items = Array.isArray(lockedPage?.data?.items) ? lockedPage.data.items : [];
    for (const item of items) {
      if (item.active) map.set(item.target_key, item);
    }
    return map;
  }, [lockedPage?.data?.items]);

  function activeLockFor(metricCode: string): LockedNode | null {
    if (Object.hasOwn(localLocks, metricCode)) {
      const local = localLocks[metricCode]!;
      return local.active ? local : null;
    }
    return serverLockMap.get(metricCode) ?? null;
  }

  const rawMetrics = useMemo(
    () => (Array.isArray(metricPage?.data?.items) ? metricPage.data.items : []),
    [metricPage?.data?.items],
  );

  const domains = useMemo(() => {
    const collected = new Set(rawMetrics.flatMap(item => item.domain_id ? [item.domain_id] : []));
    if (domainFilter.trim()) collected.add(domainFilter.trim());
    return Array.from(collected).sort((a, b) => a.localeCompare(b));
  }, [rawMetrics, domainFilter]);

  const sortOptions: CollectionSortOption<Graded<MetricView>>[] = useMemo(() => [
    { key: 'metric', label: words.metricName, getValue: row => row.display_name },
    { key: 'domain_id', label: words.scopeDomain, getValue: row => row.domain_id },
    { key: 'version', label: words.metricVersion, getValue: row => row.lock_version },
    { key: 'status', label: words.state, getValue: row => row.status },
  ], [words.metricName, words.scopeDomain, words.metricVersion, words.state]);

  const visibleMetrics = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    let list = rawMetrics.filter(item => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (gradeFilter && resolveMetricGrade(item) !== gradeFilter) return false;
      if (!term) return true;
      return [item.metric_code, item.display_name, item.domain_id, item.description]
        .some(value => value.toLocaleLowerCase().includes(term));
    });
    if (sort) {
      const option = sortOptions.find(entry => entry.key === sort.key);
      if (option?.getValue) {
        const sign = sort.direction === 'asc' ? 1 : -1;
        const read = option.getValue;
        list = [...list].sort((a, b) => {
          const left = read(a);
          const right = read(b);
          if (left == null || right == null) return Number(left == null) - Number(right == null);
          if (typeof left === 'number' && typeof right === 'number') return sign * (left - right);
          return sign * String(left).localeCompare(String(right), chinese ? 'zh-CN' : 'en-US', { numeric: true });
        });
      }
    }
    return list;
  }, [rawMetrics, search, statusFilter, gradeFilter, sort, sortOptions, chinese]);

  const selectedIndex = selectedMetric ? visibleMetrics.findIndex(item => item.id === selectedMetric.id) : -1;

  function resetDryRun() {
    querySeqRef.current += 1;
    setQuerying(false);
    setQueryResult(null);
    setQueryError(null);
  }

  function openInspect(metric: MetricView & { evidence_grade?: EvidenceGrade }) {
    setSelectedMetric(metric);
    setSelectedDimensions(metric.allowed_dimensions_json.slice(0, 1));
    setLockFormOpen(false);
    setLockReason('');
    resetDryRun();
    setDrawerMode('inspect');
  }

  function openCreate() {
    resetDryRun();
    setSelectedMetric(null);
    setMetricCode('');
    setDisplayName('');
    setDomainId(domainFilter.trim());
    setDescription('');
    setSourceViewKey('ontology_entity_counts');
    setAllowedDimensions(['entity_type']);
    setUnit('');
    setFormula('');
    setCertifiedBy('');
    setVisibilityRoles([]);
    setStatus('active');
    setEditLockVersion(undefined);
    setNotice(null);
    setDrawerMode('create');
  }

  function openEdit(metric: MetricView) {
    resetDryRun();
    setSelectedMetric(metric);
    setMetricCode(metric.metric_code);
    setDisplayName(metric.display_name);
    setDomainId(metric.domain_id);
    setDescription(metric.description);
    setSourceViewKey(metric.source_view_key);
    setAllowedDimensions([...metric.allowed_dimensions_json]);
    setUnit(readSpecString(metric.measure_spec_json, 'unit'));
    setFormula(readSpecString(metric.measure_spec_json, 'formula'));
    setCertifiedBy(readSpecString(metric.measure_spec_json, 'certified_by', 'certifiedBy'));
    setVisibilityRoles([...metric.visibility_roles_json]);
    setStatus(metric.status);
    setEditLockVersion(metric.lock_version);
    setNotice(null);
    setDrawerMode('edit');
  }

  function closeDrawer() {
    resetDryRun();
    setLockFormOpen(false);
    setLockReason('');
    setDrawerMode('closed');
  }

  async function handleLockMetric(event: React.FormEvent) {
    event.preventDefault();
    if (!isAdmin || !selectedMetric || lockSaving || !lockReason.trim()) return;
    setLockSaving(true);
    setNotice(null);
    try {
      const prior = localLocks[selectedMetric.metric_code];
      const saved = await ontology.setNodeLock({
        target_kind: 'metric',
        target_key: selectedMetric.metric_code,
        active: true,
        lock_reason: lockReason.trim(),
        ...(prior && !prior.active ? { lock_version: prior.lock_version } : {}),
      });
      setLocalLocks(prev => ({ ...prev, [selectedMetric.metric_code]: saved }));
      setLockFormOpen(false);
      setLockReason('');
      setNotice({ kind: 'status', text: words.nodeLockedNotice });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  async function handleUnlockMetric() {
    if (!isAdmin || !selectedMetric || lockSaving) return;
    const currentLock = activeLockFor(selectedMetric.metric_code);
    if (!currentLock) return;
    setLockSaving(true);
    setNotice(null);
    try {
      const saved = await ontology.setNodeLock({
        target_kind: 'metric',
        target_key: currentLock.target_key,
        active: false,
        lock_version: currentLock.lock_version,
      });
      setLocalLocks(prev => ({ ...prev, [selectedMetric.metric_code]: saved }));
      setNotice({ kind: 'status', text: words.nodeUnlockedNotice });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setLockSaving(false);
    }
  }

  function handleSourceViewChange(nextSource: string) {
    setSourceViewKey(nextSource);
    const valid = SOURCE_VIEW_DIMENSIONS[nextSource] ?? [];
    setAllowedDimensions(prev => prev.filter(dim => valid.includes(dim)));
  }

  async function runDryRun() {
    if (!selectedMetric || querying) return;
    const seq = ++querySeqRef.current;
    setQuerying(true);
    setQueryError(null);
    try {
      const data = await ontology.queryMetric({
        metric_code: selectedMetric.metric_code,
        dimensions: selectedDimensions,
      });
      if (querySeqRef.current !== seq) return;
      setQueryResult({ data, queriedAt: new Date().toISOString() });
    } catch (error) {
      if (querySeqRef.current !== seq) return;
      const failure = failureMessage(error, chinese, words);
      setQueryError(failure.message);
    } finally {
      if (querySeqRef.current === seq) {
        setQuerying(false);
      }
    }
  }

  async function handleSaveMetric(event: React.FormEvent) {
    event.preventDefault();
    if (!canEdit || saving || !metricCode.trim() || !displayName.trim() || !domainId.trim()) return;
    setSaving(true);
    setNotice(null);
    const spec: JsonObject = drawerMode === 'edit' && selectedMetric?.measure_spec_json && typeof selectedMetric.measure_spec_json === 'object'
      ? { ...selectedMetric.measure_spec_json }
      : {};
    if (unit.trim()) spec.unit = unit.trim();
    else delete spec.unit;
    if (formula.trim()) spec.formula = formula.trim();
    else delete spec.formula;
    delete spec.certifiedBy;
    if (certifiedBy.trim()) spec.certified_by = certifiedBy.trim();
    else delete spec.certified_by;
    try {
      const saved = await ontology.upsertMetricView({
        metric_code: metricCode.trim(),
        display_name: displayName.trim(),
        domain_id: domainId.trim(),
        description: description.trim(),
        measure_spec_json: spec,
        allowed_dimensions_json: allowedDimensions,
        source_view_key: sourceViewKey,
        visibility_roles_json: visibilityRoles,
        status,
        ...(drawerMode === 'edit' && editLockVersion !== undefined ? { lock_version: editLockVersion } : {}),
      });
      setSelectedMetric(saved);
      setDrawerMode('inspect');
      setSelectedDimensions(saved.allowed_dimensions_json.slice(0, 1));
      resetDryRun();
      setNotice({ kind: 'status', text: words.metricSaved });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setSaving(false);
    }
  }

  const metricFilters: CollectionFilterDef<Graded<MetricView>>[] = [
    {
      key: 'domain_id',
      label: words.scopeDomain,
      pinned: true,
      searchable: true,
      options: domains.map(value => ({ value, label: value })),
    },
    {
      key: 'status',
      label: words.state,
      pinned: true,
      options: [
        { value: 'active', label: words.metricActive },
        { value: 'deprecated', label: words.metricDeprecated },
      ],
    },
    {
      key: 'evidence_grade',
      label: words.evidenceGrade,
      pinned: true,
      options: [
        { value: 'constitution_proved', label: words.gradeConstitutionProved },
        { value: 'certified_rule', label: words.gradeCertifiedRule },
        { value: 'empirical_estimate', label: words.gradeEmpiricalEstimate },
      ],
    },
  ];

  const metricFilterValues = useMemo<CollectionFilterValues>(() => ({
    ...(domainFilter.trim() ? { domain_id: [domainFilter.trim()] } : {}),
    ...(statusFilter ? { status: [statusFilter] } : {}),
    ...(gradeFilter ? { evidence_grade: [gradeFilter] } : {}),
  }), [domainFilter, statusFilter, gradeFilter]);

  function handleFilterValuesChange(next: CollectionFilterValues) {
    const nextDomain = next.domain_id?.at(-1) ?? '';
    if (nextDomain !== domainFilter) {
      setDomainFilter(nextDomain);
      setOffset(0);
    }
    setStatusFilter(next.status?.at(-1) ?? '');
    setGradeFilter(next.evidence_grade?.at(-1) ?? '');
  }

  const metricColumns: CollectionColumnOption<Graded<MetricView>>[] = [
    {
      key: 'metric',
      label: words.metricName,
      primary: true,
      locked: true,
      render: row => (
        <span className="ont-metric-primary" title={`${row.display_name} (${row.metric_code})`}>
          <strong>{row.display_name}</strong>
          <span className="ont-mono" title={row.metric_code}>{row.metric_code}</span>
        </span>
      ),
    },
    {
      key: 'domain_id',
      label: words.scopeDomain,
      render: row => <span className="ont-compact-cell">{row.domain_id}</span>,
    },
    {
      key: 'unit',
      label: words.metricUnit,
      render: row => (
        <span className="ont-compact-cell">
          {formatMetricUnit(readSpecString(row.measure_spec_json, 'unit'), chinese)}
        </span>
      ),
    },
    {
      key: 'evidence_grade',
      label: words.evidenceGrade,
      render: row => (
        <EvidenceGradePill
          grade={resolveMetricGrade(row)}
          degraded={isPendingMetric(row)}
          chinese={chinese}
        />
      ),
    },
    {
      key: 'version',
      label: words.metricVersion,
      render: row => <span className="ont-num ont-compact-cell">v{row.lock_version + 1}</span>,
    },
    {
      key: 'certified_by',
      label: words.certifiedBy,
      render: row => readSpecString(row.measure_spec_json, 'certified_by', 'certifiedBy') || '—',
    },
    {
      key: 'roles',
      label: words.allowedRoles,
      render: row => row.visibility_roles_json.length
        ? <span className="ont-role-tags">
            {row.visibility_roles_json.map((role, index) => (
              <React.Fragment key={role}>
                {index > 0 && <span aria-hidden="true">{chinese ? '、' : ', '}</span>}
                <span>{formatRoleLabel(role, chinese)}</span>
              </React.Fragment>
            ))}
          </span>
        : <span className="ont-muted ont-compact-cell">{words.allRolesVisible}</span>,
    },
    {
      key: 'status',
      label: words.state,
      render: row => {
        const locked = Boolean(activeLockFor(row.metric_code));
        return (
          <div className="ont-cell-summary">
            <StatusPill tone={row.status === 'active' ? 'ok' : 'neutral'}>
              {row.status === 'active' ? words.metricActive : words.metricDeprecated}
            </StatusPill>
            {locked && <StatusPill tone="warn">{words.nodeLocked}</StatusPill>}
          </div>
        );
      },
    },
  ];

  const metricTotalCount = metricPage?.data?.total ?? (
    metricPage?.data?.nextOffset != null ? offset + 31 : undefined
  );
  const metricError = metricPage?.error ? failureMessage(metricPage.error, chinese, words).message : undefined;

  const isFormMode = drawerMode === 'create' || drawerMode === 'edit';
  const availableDimsForSource = SOURCE_VIEW_DIMENSIONS[sourceViewKey] ?? [];
  const formDirty = isFormMode && Boolean(metricCode.trim() || displayName.trim() || description.trim());

  return (
    <div className="ont-gov-stack">
      {notice && (
        <p className="ont-notice" role={notice.kind === 'status' ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}

      <CollectionView<Graded<MetricView>>
        label={words.metrics}
        manual
        items={visibleMetrics}
        getItemId={row => row.id}
        totalCount={metricTotalCount}
        loading={!metricPage}
        loadingMessage={words.loading}
        error={metricError}
        onRetry={onRefresh}
        emptyTitle={words.noMetrics}
        searchable
        searchPlaceholder={words.findMetric}
        search={search}
        onSearchChange={setSearch}
        filters={metricFilters}
        filterValues={metricFilterValues}
        onFilterValuesChange={handleFilterValuesChange}
        sortOptions={sortOptions}
        sort={sort}
        onSortChange={setSort}
        columns={metricColumns}
        pageSize={30}
        offset={offset}
        onPageChange={value => { resetDryRun(); setOffset(value); setSelectedMetric(null); }}
        activeId={drawerMode === 'inspect' ? (selectedMetric?.id ?? null) : null}
        onActiveIdChange={id => {
          if (!id) {
            if (drawerMode === 'inspect') closeDrawer();
            return;
          }
          const matched = visibleMetrics.find(item => item.id === id);
          if (matched) openInspect(matched);
        }}
        actions={canEdit ? (
          <Button size="sm" onClick={openCreate}>
            <Plus size={15} aria-hidden />
            {words.newMetric}
          </Button>
        ) : undefined}
      />

      <DetailDrawer
        open={drawerMode !== 'closed'}
        onOpenChange={open => { if (!open) closeDrawer(); }}
        size="md"
        title={
          drawerMode === 'create'
            ? words.newMetric
            : drawerMode === 'edit'
              ? words.editMetric
              : (selectedMetric?.display_name ?? words.metricDetails)
        }
        code={drawerMode === 'inspect' ? selectedMetric?.metric_code : undefined}
        status={drawerMode === 'inspect' && selectedMetric
          ? <div className="ont-cell-summary">
              <StatusPill tone={selectedMetric.status === 'active' ? 'ok' : 'neutral'}>
                {selectedMetric.status === 'active' ? words.metricActive : words.metricDeprecated}
              </StatusPill>
              {activeLockFor(selectedMetric.metric_code) && (
                <StatusPill tone="warn">{words.nodeLocked}</StatusPill>
              )}
            </div>
          : undefined}
        closeLabel={words.close}
        dirty={formDirty}
        dirtyConfirmTitle={words.dirtyDiscardTitle}
        dirtyConfirmDescription={words.dirtyDiscardDesc}
        dirtyConfirmActionLabel={words.dirtyDiscardConfirm}
        dirtyConfirmCancelLabel={words.dirtyDiscardCancel}
        onPrev={drawerMode === 'inspect' && selectedIndex > 0
          ? () => openInspect(visibleMetrics[selectedIndex - 1]!)
          : undefined}
        onNext={drawerMode === 'inspect' && selectedIndex >= 0 && selectedIndex < visibleMetrics.length - 1
          ? () => openInspect(visibleMetrics[selectedIndex + 1]!)
          : undefined}
        footer={
          isFormMode ? (
            <div className="ont-drawer-footer-actions">
              <Button variant="outline" disabled={saving} onClick={closeDrawer}>{words.cancel}</Button>
              <Button
                type="submit"
                form="ont-metric-form"
                disabled={saving || !metricCode.trim() || !displayName.trim() || !domainId.trim()}
              >
                {saving ? words.saving : words.saveMetric}
              </Button>
            </div>
          ) : drawerMode === 'inspect' && selectedMetric && canEdit ? (
            <div className="ont-drawer-footer-actions">
              <Button size="sm" variant="outline" onClick={() => openEdit(selectedMetric)}>
                <Pencil size={14} aria-hidden />
                {words.editMetric}
              </Button>
            </div>
          ) : undefined
        }
      >
        {isFormMode && (
          <form id="ont-metric-form" className="ont-drawer-form" onSubmit={handleSaveMetric}>
            <div className="ont-field">
              <Label htmlFor="ont-metric-code">{words.metricCode}</Label>
              <Input
                id="ont-metric-code"
                required
                disabled={drawerMode === 'edit'}
                maxLength={120}
                value={metricCode}
                onChange={event => setMetricCode(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-name">{words.metricName}</Label>
              <Input
                id="ont-metric-name"
                required
                maxLength={120}
                value={displayName}
                onChange={event => setDisplayName(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-domain">{words.scopeDomain}</Label>
              <Input
                id="ont-metric-domain"
                required
                maxLength={120}
                value={domainId}
                onChange={event => setDomainId(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-source">{words.sourceView}</Label>
              <Select
                id="ont-metric-source"
                label={words.sourceView}
                value={sourceViewKey}
                onValueChange={handleSourceViewChange}
                options={[
                  { value: 'ontology_entity_counts', label: words.sourceEntityCounts },
                  { value: 'ontology_conflict_summary', label: words.sourceConflictSummary },
                ]}
              />
            </div>
            <div className="ont-field">
              <Label>{words.allowedDimensions}</Label>
              <div className="ont-role-checks">
                {availableDimsForSource.map(dim => (
                  <label key={dim} className="ont-check-item">
                    <Checkbox
                      checked={allowedDimensions.includes(dim)}
                      onCheckedChange={checked => setAllowedDimensions(prev =>
                        checked === true ? [...prev, dim] : prev.filter(item => item !== dim))}
                    />
                    <span>{dim}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-unit">{words.metricUnit}</Label>
              <Input id="ont-metric-unit" maxLength={64} value={unit} onChange={event => setUnit(event.target.value)} />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-formula">{words.metricFormula}</Label>
              <Input id="ont-metric-formula" maxLength={500} value={formula} onChange={event => setFormula(event.target.value)} />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-cert">{words.certifiedBy}</Label>
              <Input id="ont-metric-cert" maxLength={120} value={certifiedBy} onChange={event => setCertifiedBy(event.target.value)} />
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-desc">{words.metricDescription}</Label>
              <textarea
                id="ont-metric-desc"
                data-slot="input"
                rows={3}
                maxLength={4000}
                value={description}
                onChange={event => setDescription(event.target.value)}
              />
            </div>
            <div className="ont-field">
              <Label>{words.allowedRoles}</Label>
              <div className="ont-role-checks">
                {ASSIGNABLE_ROLES.map(role => (
                  <label key={role} className="ont-check-item">
                    <Checkbox
                      checked={visibilityRoles.includes(role)}
                      onCheckedChange={checked => setVisibilityRoles(prev =>
                        checked === true ? [...prev, role] : prev.filter(item => item !== role))}
                    />
                    <span>{formatRoleLabel(role, chinese)}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="ont-field">
              <Label htmlFor="ont-metric-status">{words.state}</Label>
              <Select
                id="ont-metric-status"
                label={words.state}
                value={status}
                onValueChange={val => setStatus(val as 'active' | 'deprecated')}
                options={[
                  { value: 'active', label: words.metricActive },
                  { value: 'deprecated', label: words.metricDeprecated },
                ]}
              />
            </div>
          </form>
        )}

        {drawerMode === 'inspect' && selectedMetric && (() => {
          const selectedLock = activeLockFor(selectedMetric.metric_code);
          const queryDegraded = Boolean(
            isPendingMetric(selectedMetric)
            || queryResult?.data.rows.some(row => isDegradedState(row.source_state) || isDegradedState(row.dimensions?.source_state)),
          );
          return (
          <div className="ont-drawer-sections">
            {(selectedLock || isAdmin) && (
              <div className="ont-lock-bar">
                <div className="ont-lock-bar-row">
                  {selectedLock ? (
                    <span className="ont-muted">{words.lockReasonLabel}: {selectedLock.lock_reason}</span>
                  ) : (
                    <span className="ont-muted">{words.lockNode}</span>
                  )}
                  {isAdmin && (
                    selectedLock ? (
                      <Button size="sm" variant="outline" disabled={lockSaving} onClick={handleUnlockMetric}>
                        {lockSaving ? words.saving : words.unlockNode}
                      </Button>
                    ) : !lockFormOpen ? (
                      <Button size="sm" variant="outline" onClick={() => setLockFormOpen(true)}>
                        {words.lockNode}
                      </Button>
                    ) : null
                  )}
                </div>
                {isAdmin && !selectedLock && lockFormOpen && (
                  <form className="ont-lock-form" onSubmit={handleLockMetric}>
                    <div className="ont-field">
                      <Label htmlFor="ont-metric-lock-reason">{words.lockReasonLabel}</Label>
                      <Input
                        id="ont-metric-lock-reason"
                        required
                        maxLength={500}
                        placeholder={words.lockReasonPlaceholder}
                        value={lockReason}
                        onChange={event => setLockReason(event.target.value)}
                      />
                    </div>
                    <div className="ont-actions">
                      <Button size="sm" type="submit" disabled={lockSaving || !lockReason.trim()}>
                        {lockSaving ? words.saving : words.confirmLock}
                      </Button>
                      <Button size="sm" variant="outline" disabled={lockSaving} onClick={() => { setLockFormOpen(false); setLockReason(''); }}>
                        {words.cancel}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}

            <dl className="ont-properties">
              <div>
                <dt>{words.evidenceGrade}</dt>
                <dd>
                  <EvidenceGradePill
                    grade={resolveMetricGrade(selectedMetric)}
                    degraded={isPendingMetric(selectedMetric)}
                    chinese={chinese}
                  />
                </dd>
              </div>
              <div><dt>{words.scopeDomain}</dt><dd>{selectedMetric.domain_id}</dd></div>
              <div><dt>{words.sourceView}</dt><dd className="ont-mono">{selectedMetric.source_view_key}</dd></div>
              <div><dt>{words.metricUnit}</dt><dd>{formatMetricUnit(readSpecString(selectedMetric.measure_spec_json, 'unit'), chinese)}</dd></div>
              <div><dt>{words.metricVersion}</dt><dd className="ont-num">v{selectedMetric.lock_version + 1}</dd></div>
              <div><dt>{words.certifiedBy}</dt><dd>{readSpecString(selectedMetric.measure_spec_json, 'certified_by', 'certifiedBy') || '—'}</dd></div>
              <div>
                <dt>{words.allowedRoles}</dt>
                <dd>
                  {selectedMetric.visibility_roles_json.length
                    ? selectedMetric.visibility_roles_json.map(role => formatRoleLabel(role, chinese)).join(chinese ? '、' : ', ')
                    : words.allRolesVisible}
                </dd>
              </div>
            </dl>

            <section className="ont-section">
              <h3>{words.metricDescription}</h3>
              <p>{selectedMetric.description || '—'}</p>
            </section>

            <section className="ont-section">
              <h3>{words.metricFormula}</h3>
              <pre>
                {readSpecString(selectedMetric.measure_spec_json, 'formula') ||
                  JSON.stringify(selectedMetric.measure_spec_json, null, 2)}
              </pre>
            </section>

            <section className="ont-section ont-review-box">
              <div className="ont-subheading">
                <div className="ont-cell-summary">
                  <h3>{words.dryRunTitle}</h3>
                  {queryResult && (
                    <EvidenceGradePill
                      grade={queryResult.data.evidence_grade ?? resolveMetricGrade(selectedMetric)}
                      degraded={queryDegraded}
                      chinese={chinese}
                    />
                  )}
                </div>
                {queryResult && (
                  <span className="ont-muted">
                    {words.queriedAt}: {formatTimestamp(queryResult.queriedAt, chinese)}
                  </span>
                )}
              </div>

              {selectedMetric.allowed_dimensions_json.length > 0 && (
                <div className="ont-role-checks">
                  {selectedMetric.allowed_dimensions_json.map(dim => (
                    <label key={dim} className="ont-check-item">
                      <Checkbox
                        checked={selectedDimensions.includes(dim)}
                        onCheckedChange={checked => setSelectedDimensions(prev =>
                          checked === true ? [...prev, dim] : prev.filter(item => item !== dim))}
                      />
                      <span>{dim}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="ont-actions">
                <Button size="sm" disabled={querying} onClick={runDryRun}>
                  <Play size={14} aria-hidden />
                  {querying ? words.runningQuery : words.runQuery}
                </Button>
              </div>

              {queryError && <p className="ont-notice" role="alert">{queryError}</p>}

              {queryResult && (
                queryResult.data.rows.length > 0 ? (
                  <WorkbenchDataCard>
                    <Table className="ont-metric-result-table" aria-label={words.dryRunTitle}>
                      <TableHeader>
                        <TableRow>
                          {queryResult.data.dimensions.map(dim => <TableHead key={dim} scope="col">{dim}</TableHead>)}
                          <TableHead scope="col">{words.evidenceGrade}</TableHead>
                          <TableHead scope="col" className="ont-num-col">{words.queryResultValue}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {queryResult.data.rows.map((row, idx) => {
                          const rowDegraded = isDegradedState(row.source_state) || isDegradedState(row.dimensions?.source_state) || isPendingMetric(selectedMetric);
                          return (
                            <TableRow key={idx}>
                              {queryResult.data.dimensions.map(dim => (
                                <TableCell key={dim}>{row.dimensions[dim] ?? '—'}</TableCell>
                              ))}
                              <TableCell>
                                <EvidenceGradePill
                                  grade={row.evidence_grade ?? queryResult.data.evidence_grade ?? resolveMetricGrade(selectedMetric)}
                                  degraded={rowDegraded}
                                  chinese={chinese}
                                />
                              </TableCell>
                              <TableCell className="ont-num ont-num-col">{formatNumber(row.value, chinese)}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </WorkbenchDataCard>
                ) : (
                  <p className="ont-muted">{words.noMetricRows}</p>
                )
              )}
            </section>
          </div>
          );
        })()}
      </DetailDrawer>
    </div>
  );
}
