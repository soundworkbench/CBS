import { useDictionary } from '../admin-config/runtime';
import { ownerFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { personName } from '../../shared/ipd-ops/person';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import { Lock, Plus } from 'lucide-react';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_RISK_STATUSES,
  IPD_RISK_STATUS_LABELS,
  type IpdRiskCreateInput,
  type IpdRiskLevel,
  type IpdRiskListFilter,
  type IpdRiskListResponse,
  type IpdRiskRecord,
  type IpdRiskStatus,
  type IpdRiskUpdateInput,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { RdSelect } from '../ui/RdSelect';
import { useListPage } from '../ui/useListPage';
import { createIpdRiskApi, deleteIpdRiskApi, fetchIpdRisks, updateIpdRiskApi } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import type { IpdProjectOption } from './RequirementsView';
import {
  DeleteRecordButton,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './sharedStyles';

const RISK_LEVEL_TONE = { high: 'danger', medium: 'warn', low: 'quiet' } as const;

const RISK_STATUS_TONE: Record<IpdRiskStatus, 'danger' | 'warn' | 'info' | 'ok'> = {
  triggered: 'danger',
  mitigating: 'info',
  monitoring: 'warn',
  closed: 'ok',
};

function stopClick(event: React.MouseEvent) {
  event.stopPropagation();
}

function projectLabelFor(projectId: string | null | undefined, map: Map<string, string>): string {
  return formatProjectDisplayName(projectId, projectId ? map.get(projectId) : undefined);
}

export interface RisksViewProps {
  projectId?: string;
  projectOptions?: IpdProjectOption[];
  readOnly?: boolean;
  allowSyncedMove?: boolean;
  initialData?: IpdRiskListResponse;
  onFetchRisks?: (filter: IpdRiskListFilter) => Promise<IpdRiskListResponse>;
  onCreateRisk?: (input: IpdRiskCreateInput) => Promise<IpdRiskRecord>;
  onUpdateRisk?: (id: number, input: IpdRiskUpdateInput) => Promise<IpdRiskRecord>;
  onDeleteRisk?: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
}

export function RisksView({
  projectId,
  projectOptions = [],
  readOnly = false,
  allowSyncedMove = !readOnly,
  initialData,
  onFetchRisks = fetchIpdRisks,
  onCreateRisk = createIpdRiskApi,
  onUpdateRisk = updateIpdRiskApi,
  onDeleteRisk = deleteIpdRiskApi,
}: RisksViewProps) {
  useIpdWave2bStyles();
  const swrScopeKey = useSwrScopeKey();
  const useDefaultFetcher = onFetchRisks === fetchIpdRisks;
  const cacheKey = `ipd:risks:${projectId || 'all'}`;
  const initialCached = !initialData && useDefaultFetcher
    ? getCached<IpdRiskListResponse>(swrScopeKey, cacheKey)
    : undefined;
  const [data, setData] = useState<IpdRiskListResponse | null>(initialData ?? initialCached ?? null);
  const [loading, setLoading] = useState(!initialData && !initialCached);
  const hasDataRef = useRef(Boolean(initialData || initialCached));
  hasDataRef.current = Boolean(data);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>(projectId ? [projectId] : []);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<IpdRiskRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formProjectId, setFormProjectId] = useState(projectId ?? '');
  const types = useDictionary('risk_type');
  const [riskType, setRiskType] = useState('');
  const [formLevel, setFormLevel] = useState<IpdRiskLevel>('medium');
  const [formStatus, setFormStatus] = useState<IpdRiskStatus>('monitoring');
  const [formMitigation, setFormMitigation] = useState('');
  const [formOwner, setFormOwner] = useState<Person | null>(null);
  const [formDueDate, setFormDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const projectMap = useMemo(
    () => new Map(projectOptions.map((p) => [p.projectId, p.projectName || p.projectId])),
    [projectOptions],
  );

  const loadList = useCallback(async (forceRefresh = false) => {
    if (!hasDataRef.current) setLoading(true);
    setErrorMsg(null);
    try {
      const res = useDefaultFetcher
        ? await swrFetch(
            swrScopeKey,
            cacheKey,
            () => onFetchRisks(projectId ? { projectId } : {}),
            { forceRefresh },
          )
        : await onFetchRisks(projectId ? { projectId } : {});
      setData(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载风险列表失败'));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, onFetchRisks, projectId, swrScopeKey, useDefaultFetcher]);

  useEffect(() => {
    if (!initialData) void loadList(false);
  }, [initialData, loadList]);

  const allItems = data?.items ?? [];

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (levelFilter.length && !levelFilter.includes(item.riskLevel)) return false;
      if (statusFilter.length && !statusFilter.includes(item.status)) return false;
      if (projectFilter.length && !projectFilter.includes(item.projectId ?? '')) return false;
      if (q) {
        const hay = `${item.riskCode} ${item.title} ${item.mitigationPlan} ${item.ownerName} ${projectLabelFor(item.projectId, projectMap)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allItems, levelFilter, statusFilter, projectFilter, query, projectMap]);

  const filterKey = JSON.stringify({ query, levelFilter, statusFilter, projectFilter });
  const { rows, offset, pagination } = useListPage(filteredItems, '风险列表分页', filterKey, 20);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);

  const hasActiveFilters = Boolean(
    query.trim() || levelFilter.length || statusFilter.length || (!projectId && projectFilter.length),
  );

  const resetFilters = () => {
    setQuery('');
    setLevelFilter([]);
    setStatusFilter([]);
    if (!projectId) setProjectFilter([]);
  };

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id));
  const toggleSelectAll = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const row of rows) {
        if (checked) next.add(row.id);
        else next.delete(row.id);
      }
      return next;
    });
  };
  const toggleSelectRow = (id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const openCreate = () => {
    setEditing(null);
    setFormTitle('');
    setFormDesc('');
    setFormProjectId(projectId ?? projectOptions[0]?.projectId ?? '');
    setRiskType('');
    setFormLevel('medium');
    setFormStatus('monitoring');
    setFormMitigation('');
    setFormOwner(null);
    setFormDueDate('');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const openEdit = (item: IpdRiskRecord) => {
    setEditing(item);
    setFormTitle(item.title);
    setFormDesc(item.description);
    setFormProjectId(item.projectId ?? '');
    setRiskType(item.riskType ?? '');
    setFormLevel(item.riskLevel);
    setFormStatus(item.status);
    setFormMitigation(item.mitigationPlan);
    setFormOwner(null);
    setFormDueDate(item.dueDate ?? '');
    setDrawerError(null);
    setDrawerOpen(true);
  };

  const synced = editing?.sourceSystem === 'meegle';
  const isDrawerReadOnly = readOnly;
  const canMove = synced && allowSyncedMove;
  const moved = canMove && formProjectId && formProjectId !== editing.projectId;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((readOnly && !moved) || busy || !formTitle.trim()) return;
    setBusy(true);
    setDrawerError(null);
    try {
      if (editing) {
        const updated = await onUpdateRisk(editing.id, readOnly ? { projectId: formProjectId, lockVersion: editing.lockVersion } : {
          ...(formTitle !== editing.title && { title: formTitle.trim() }),
          ...(formLevel !== editing.riskLevel && { riskLevel: formLevel }),
          ...(formMitigation !== editing.mitigationPlan && { mitigationPlan: formMitigation.trim() }),
          ...(formOwner && ownerFields(formOwner)),
          ...(riskType && riskType !== editing.riskType && { riskType }),
          ...(formDesc !== editing.description && { description: formDesc.trim() }),
          ...(formProjectId !== (editing.projectId ?? '') && { projectId: formProjectId.trim() || null }),
          ...(formStatus !== editing.status && { status: formStatus }),
          ...(formDueDate !== (editing.dueDate ?? '') && { dueDate: formDueDate || null }),
          lockVersion: editing.lockVersion,
        });
        setData(prev => prev && projectId && updated.projectId !== projectId
          ? { ...prev, total: prev.total - 1, items: prev.items.filter(x => x.id !== updated.id) }
          : prev && { ...prev, items: prev.items.map(x => x.id === updated.id ? updated : x) });
      } else {
        const created = await onCreateRisk({
          title: formTitle.trim(),
          description: formDesc.trim(),
          projectId: formProjectId.trim() || null,
          ...(riskType && { riskType }),
          riskLevel: formLevel,
          status: formStatus,
          mitigationPlan: formMitigation.trim(),
          ...(formOwner && ownerFields(formOwner)),
          dueDate: formDueDate || null,
        });
        setData((prev) => prev ? { ...prev, total: prev.total + 1, items: [created, ...prev.items] } : prev);
      }
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '保存风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (isDrawerReadOnly || synced || !editing || busy) return;
    setBusy(true);
    setDrawerError(null);
    try {
      await onDeleteRisk(editing.id, editing.lockVersion);
      setData((prev) => prev ? { ...prev, total: Math.max(0, prev.total - 1), items: prev.items.filter((x) => x.id !== editing.id) } : prev);
      setSelectedIds((prev) => {
        if (!prev.has(editing.id)) return prev;
        const next = new Set(prev);
        next.delete(editing.id);
        return next;
      });
      invalidateSwr('ipd:risks');
      setDrawerOpen(false);
      if (!initialData) void loadList(true);
    } catch (err) {
      setDrawerError(errorText(err, '删除风险失败'));
    } finally {
      setBusy(false);
    }
  };

  const projectFacetOptions = useMemo(() => {
    const ids = new Set<string>(projectOptions.map((p) => p.projectId));
    for (const item of allItems) if (item.projectId) ids.add(item.projectId);
    return Array.from(ids).map((id) => ({
      value: id,
      label: projectLabelFor(id, projectMap),
      count: allItems.filter((item) => item.projectId === id).length,
    }));
  }, [allItems, projectMap, projectOptions]);

  return (
    <section className="rd-ipd-page" data-ipd-view="risks">
      <WorkbenchPageHeader
        title="项目风险"
        actions={!readOnly && (
          <Button className="cs-btn--primary" data-action="new-risk" onClick={openCreate}>
            <Plus size={14} aria-hidden />
            登记风险
          </Button>
        )}
      />

      {errorMsg && <Alert variant="destructive" onRetry={loadList}>{errorMsg}</Alert>}

      <div className="rd-ledger-card">
        <WorkbenchDataTableToolbar
          search={{
            'aria-label': '搜索风险',
            placeholder: '搜索风险编号、标题、缓解措施或责任人…',
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }}
          filters={
            <>
              <WorkbenchFacetedFilter
                title="风险等级"
                value={levelFilter}
                onChange={setLevelFilter}
                options={IPD_RISK_LEVELS.map((value) => ({
                  value,
                  label: IPD_RISK_LEVEL_LABELS[value],
                  count: allItems.filter((r) => r.riskLevel === value).length,
                }))}
              />
              <WorkbenchFacetedFilter
                title="状态"
                value={statusFilter}
                onChange={setStatusFilter}
                options={IPD_RISK_STATUSES.map((value) => ({
                  value,
                  label: IPD_RISK_STATUS_LABELS[value],
                  count: allItems.filter((r) => r.status === value).length,
                }))}
              />
              {!projectId && projectFacetOptions.length > 0 && (
                <WorkbenchFacetedFilter
                  title="项目"
                  value={projectFilter}
                  onChange={setProjectFilter}
                  options={projectFacetOptions}
                />
              )}
            </>
          }
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
        />

        <div className="rd-ledger-table-wrap">
          <Table className="rd-ledger-table" aria-label="风险列表">
            <TableHeader>
              <TableRow>
                <TableHead className="rd-col-check" onClick={stopClick}>
                  <Checkbox
                    aria-label="全选风险"
                    disabled={!rows.length}
                    checked={allSelected}
                    onCheckedChange={(v) => toggleSelectAll(v === true)}
                  />
                </TableHead>
                <TableHead>风险标题</TableHead>
                <TableHead>所属项目</TableHead>
                <TableHead>风险等级</TableHead>
                <TableHead>风险类型</TableHead>
                <TableHead>缓解措施</TableHead>
                <TableHead>责任人</TableHead>
                <TableHead>截止日期</TableHead>
                <TableHead>状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !data ? (
                <TableRow><TableCell colSpan={9} className="rd-empty-cell">正在加载风险数据…</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="rd-empty-cell">当前筛选条件下暂无风险记录</TableCell></TableRow>
              ) : (
                rows.map((item) => (
                  <TableRow
                    key={item.id}
                    data-risk-row={item.riskCode}
                    data-clickable="true"
                    onClick={() => openEdit(item)}
                  >
                    <TableCell className="rd-col-check" onClick={stopClick}>
                      <Checkbox
                        aria-label={`选择风险 ${item.riskCode}`}
                        data-risk-select={item.id}
                        checked={selectedIds.has(item.id)}
                        onCheckedChange={(v) => toggleSelectRow(item.id, v === true)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="rd-cell-clamp-2" title={item.title} style={{ fontWeight: 500 }}>{item.title}</div>
                    </TableCell>
                    <TableCell className="rd-col-nowrap">{projectLabelFor(item.projectId, projectMap)}</TableCell>
                    <TableCell className="rd-col-nowrap"><StatusPill tone={RISK_LEVEL_TONE[item.riskLevel]}>{IPD_RISK_LEVEL_LABELS[item.riskLevel]}</StatusPill></TableCell>
                    <TableCell className="rd-col-nowrap">{item.riskType ? types.label(item.riskType) : '—'}</TableCell>
                    <TableCell style={{ maxWidth: 280 }}><div className="rd-cell-clamp-2" title={item.mitigationPlan || '—'}>{item.mitigationPlan || '—'}</div></TableCell>
                    <TableCell className="rd-col-nowrap">{personName(item.ownerName) || '待分配'}</TableCell>
                    <TableCell className="rd-col-nowrap">{item.dueDate || '—'}</TableCell>
                    <TableCell className="rd-col-nowrap"><StatusPill tone={RISK_STATUS_TONE[item.status]}>{IPD_RISK_STATUS_LABELS[item.status]}</StatusPill></TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <LedgerFooter
          summary={`共 ${filteredItems.length} 条风险${selectedIds.size > 0 ? ` · 已选 ${selectedIds.size} 条` : ''}`}
          pagination={pagination}
        />
      </div>

      <RightDrawer
        open={drawerOpen}
        title={editing ? `${editing.riskCode} · 风险详情` : '登记风险'}
        subtitle={editing ? `${IPD_RISK_LEVEL_LABELS[editing.riskLevel]} · v${editing.lockVersion}` : '登记项目技术、供应链或交付风险及缓解计划'}
        drawerKey="risk-drawer"
        onClose={() => setDrawerOpen(false)}
      >
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {synced && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 6, border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted, fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
              {readOnly && !canMove && <><Lock size={13} aria-hidden />只读</>}
              <span>{editing.localEditedFields?.length ? '本地已修改（防同步覆盖）' : '飞书同步 · 修改仅保存在本地'}</span>
            </div>
          )}
          {drawerError && <Alert variant="destructive">{drawerError}</Alert>}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>风险类型</span>
            <RdSelect aria-label="风险类型" disabled={isDrawerReadOnly} value={riskType} onValueChange={setRiskType}
              options={[...(!editing?.riskType ? [{ value: '', label: '未指定' }] : []),
                ...types.choices([], editing?.riskType)]} />
          </label>
          <label className="grid gap-1">
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>风险标题</span>
            <input
              type="text"
              aria-label="风险标题"
              required
              disabled={isDrawerReadOnly}
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>风险等级</span>
              <RdSelect
                aria-label="风险等级"
                disabled={isDrawerReadOnly}
                value={formLevel}
                onValueChange={(v) => setFormLevel(v as IpdRiskLevel)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_RISK_LEVELS.map(value => ({ value, label: IPD_RISK_LEVEL_LABELS[value] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>状态</span>
              <RdSelect
                aria-label="风险状态"
                disabled={isDrawerReadOnly}
                value={formStatus}
                onValueChange={(v) => setFormStatus(v as IpdRiskStatus)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_RISK_STATUSES.map((k) => ({ value: k, label: IPD_RISK_STATUS_LABELS[k] }))}
              />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>所属项目</span>
              <RdSelect
                aria-label="风险所属项目"
                disabled={busy || (!canMove && (isDrawerReadOnly || Boolean(projectId)))}
                value={formProjectId}
                onValueChange={setFormProjectId}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={[
                  ...(!synced || !formProjectId ? [{ value: '', label: '未关联项目' }] : []),
                  ...projectOptions.map((p) => ({ value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName) })),
                ]}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>截止日期</span>
              <input
                type="date"
                aria-label="风险截止日期"
                disabled={isDrawerReadOnly}
                value={formDueDate}
                onChange={(e) => setFormDueDate(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </label>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>责任人</span>
            <ResponsiblePersonPicker label="风险责任人" disabled={readOnly || busy}
              value={formOwner ?? { name: editing?.ownerName ?? '', userId: editing?.ownerUserId, departmentName: editing?.ownerDepartmentName }}
              onChange={setFormOwner} />
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>缓解措施</span>
            <Textarea
              rows={3}
              aria-label="缓解措施"
              disabled={isDrawerReadOnly}
              value={formMitigation}
              onChange={(e) => setFormMitigation(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>风险背景说明</span>
            <Textarea
              rows={3}
              aria-label="风险描述"
              disabled={isDrawerReadOnly}
              value={formDesc}
              onChange={(e) => setFormDesc(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
            <div>
              {editing && !synced && !isDrawerReadOnly && (
                <DeleteRecordButton key={editing.id} kind="风险" title={editing.title} busy={busy} onDelete={handleDelete} />
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>关闭</button>
              {(!isDrawerReadOnly || moved) && (
                <button type="submit" disabled={busy} style={PRIMARY_BTN_STYLE}>
                  {busy ? '保存中…' : editing ? '保存修改' : '确认登记'}
                </button>
              )}
            </div>
          </div>
          {editing ? (
            <div
              data-drawer-sync-meta="risk"
              style={{
                marginTop: 8,
                padding: '8px 10px',
                borderTop: NEUTRAL_BORDER,
                fontSize: 11.5,
                color: IPD_OPS_TOKENS.textSecondary,
                display: 'flex',
                flexWrap: 'wrap',
                gap: '4px 12px',
              }}
            >
              <span>风险编号：{editing.riskCode}</span>
              <span>同步来源：{synced ? '飞书同步' : '本地登记'}</span>
            </div>
          ) : null}
        </form>
      </RightDrawer>
    </section>
  );
}
