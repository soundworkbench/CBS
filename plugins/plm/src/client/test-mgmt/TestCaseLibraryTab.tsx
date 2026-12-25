import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FolderPlus, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Checkbox,
  CollectionView,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { useListPage } from '../ui/useListPage';
import { TestCaseAiReviewDrawer } from './TestCaseAiReviewDrawer';
import { TestCaseBatchDeleteDialog, TestCaseBatchMoveDialog } from './TestCaseBatchModals';
import { TestCaseImportModal } from './TestCaseImportModal';
import { TestCaseReqPicker } from './TestCaseReqPicker';
import { TestDrawer } from './TestDrawer';
import type { TestProjectOption } from './TestPlansTab';
import {
  formatTestCaseSource,
  PRIORITY_TONE,
  RUN_RESULT_LABELS,
  useTestTypeDictionary,
  type TestCaseHistoryRecord,
  type TestCaseRecord,
  type TestCaseStep,
  type TestCaseTypeCode,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPriority,
  type TestSuiteRecord,
} from './testMgmtApi';

export interface TestCaseLibraryTabProps {
  api: TestMgmtApiClient;
  suites: TestSuiteRecord[];
  cases: TestCaseRecord[];
  plans: TestPlanRecord[];
  projectOptions?: TestProjectOption[];
  loading: boolean;
  canWrite: boolean;
  createOpen: boolean;
  importOpen?: boolean;
  onCloseImport?: () => void;
  aiReviewOpen?: boolean;
  onCloseAiReview?: () => void;
  prefillReqCode?: string;
  onCloseCreate: () => void;
  onRefresh: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const PRIORITIES: readonly TestPriority[] = ['P0', 'P1', 'P2', 'P3'];

export function TestCaseLibraryTab({
  api,
  suites,
  cases,
  plans,
  projectOptions = [],
  loading,
  canWrite,
  createOpen,
  importOpen = false,
  onCloseImport,
  aiReviewOpen = false,
  onCloseAiReview,
  prefillReqCode,
  onCloseCreate,
  onRefresh,
  onToast,
}: TestCaseLibraryTabProps) {
  const testTypeDict = useTestTypeDictionary();
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const [activeSuiteId, setActiveSuiteId] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [moveDialogOpen, setMoveDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [batchOpBusy, setBatchOpBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  // Case detail drawer + execution history
  const [detailCase, setDetailCase] = useState<TestCaseRecord | null>(null);
  const [historyItems, setHistoryItems] = useState<TestCaseHistoryRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Create / Edit case drawer
  const [editingCase, setEditingCase] = useState<TestCaseRecord | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formProjectId, setFormProjectId] = useState('');
  const [formSuiteId, setFormSuiteId] = useState<string>('');
  const [formPriority, setFormPriority] = useState<TestPriority>('P0');
  const [formCaseType, setFormCaseType] = useState<TestCaseTypeCode>('functional');
  const [formReqCodes, setFormReqCodes] = useState<string[]>([]);
  const [formPrecondition, setFormPrecondition] = useState('');
  const [formSteps, setFormSteps] = useState<TestCaseStep[]>([
    { no: 1, action: '', expected: '' },
  ]);
  const [caseBusy, setCaseBusy] = useState(false);
  const [caseError, setCaseError] = useState<string | null>(null);

  // Add-to-plan picker drawer
  const [addToPlanCaseIds, setAddToPlanCaseIds] = useState<Array<number | string> | null>(null);
  const [pickedPlanId, setPickedPlanId] = useState<string>('');
  const [addBusy, setAddBusy] = useState(false);

  // Create suite drawer
  const [suiteDrawerOpen, setSuiteDrawerOpen] = useState(false);
  const [suiteName, setSuiteName] = useState('');
  const [suiteProductLine, setSuiteProductLine] = useState('');
  const [suiteDesc, setSuiteDesc] = useState('');
  const [suiteBusy, setSuiteBusy] = useState(false);
  const [suiteError, setSuiteError] = useState<string | null>(null);

  // Sync prefillReqCode when opened from RTM "去补用例"
  useEffect(() => {
    if (createOpen && !editingCase) {
      setFormTitle('');
      setFormProjectId('');
      setFormSuiteId(activeSuiteId !== 'ALL' ? activeSuiteId : suites[0] ? String(suites[0].id) : '');
      setFormPriority('P0');
      setFormCaseType('functional');
      setFormReqCodes(prefillReqCode ? [prefillReqCode] : []);
      setFormPrecondition('');
      setFormSteps([{ no: 1, action: '', expected: '' }]);
      setCaseError(null);
    }
  }, [createOpen, editingCase, prefillReqCode, activeSuiteId, suites]);

  // Load execution history when opening a case detail drawer
  useEffect(() => {
    if (!detailCase) {
      setHistoryItems([]);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    void api
      .getCaseHistory(detailCase.id)
      .then((res) => {
        if (!cancelled) setHistoryItems(res.items);
      })
      .catch(() => {
        if (!cancelled) setHistoryItems([]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, detailCase]);

  const suiteNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suites) map.set(String(s.id), s.name);
    return map;
  }, [suites]);

  const suiteTreeEntries = useMemo(() => {
    const countBySuite = new Map<string, number>();
    for (const c of cases) {
      const sid = c.suiteId !== null && c.suiteId !== undefined && String(c.suiteId) !== ''
        ? String(c.suiteId)
        : `name:${c.suiteName}`;
      countBySuite.set(sid, (countBySuite.get(sid) ?? 0) + 1);
    }
    const entries: Array<{ id: string; name: string; count: number }> = [
      { id: 'ALL', name: '全部用例', count: cases.length },
    ];
    for (const s of suites) {
      const sid = String(s.id);
      const count = countBySuite.get(sid) ?? countBySuite.get(`name:${s.name}`) ?? s.caseCount;
      entries.push({ id: sid, name: s.name, count });
    }
    // Include ad-hoc suite names from cases not matched to an explicit suite
    const knownNames = new Set(suites.map((s) => s.name));
    for (const c of cases) {
      if ((c.suiteId === null || c.suiteId === undefined || String(c.suiteId) === '') && c.suiteName && !knownNames.has(c.suiteName)) {
        knownNames.add(c.suiteName);
        entries.push({
          id: `name:${c.suiteName}`,
          name: c.suiteName,
          count: countBySuite.get(`name:${c.suiteName}`) ?? 0,
        });
      }
    }
    return entries;
  }, [suites, cases]);

  const typeOptions = useMemo(() => {
    const known = new Map<string, string>();
    for (const opt of testTypeDict.choices()) {
      known.set(opt.value, opt.label);
    }
    for (const c of cases) {
      if (c.caseType && !known.has(c.caseType)) {
        known.set(c.caseType, c.caseTypeLabel || testTypeDict.labelOf(c.caseType));
      }
    }
    return Array.from(known.entries()).map(([value, label]) => ({
      value,
      label,
      count: cases.filter((c) => c.caseType === value).length,
    }));
  }, [cases, testTypeDict]);

  const filteredCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (activeSuiteId !== 'ALL') {
        if (activeSuiteId.startsWith('name:')) {
          if (c.suiteName !== activeSuiteId.slice(5)) return false;
        } else {
          const targetName = suiteNameMap.get(activeSuiteId);
          const matchById = c.suiteId !== null && c.suiteId !== undefined && String(c.suiteId) === activeSuiteId;
          const matchByName = targetName && c.suiteName === targetName;
          if (!matchById && !matchByName) return false;
        }
      }
      if (priorityFilter.length && !priorityFilter.includes(c.priority)) return false;
      if (typeFilter.length && !typeFilter.includes(c.caseType)) return false;
      if (q) {
        const hay = `${c.caseCode} ${c.title} ${c.suiteName} ${c.linkedReqCodes.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cases, activeSuiteId, suiteNameMap, priorityFilter, typeFilter, search]);

  const filterKey = JSON.stringify({ activeSuiteId, search, priorityFilter, typeFilter });
  const { rows: pagedCases, offset, pagination } = useListPage(filteredCases, '用例库分页', filterKey, 20);
  const hasFilters = Boolean(search.trim() || priorityFilter.length || typeFilter.length);

  const toggleSelect = useCallback((targets: TestCaseRecord[], checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const c of targets) {
        const key = String(c.id);
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  const caseById = useMemo(() => new Map(pagedCases.map((c) => [String(c.id), c])), [pagedCases]);

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .ag-selection-checkbox, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = caseById.get(rowId);
      if (matched) setDetailCase(matched);
    },
    [caseById],
  );

  const collectionFilters = useMemo<CollectionFilterDef<TestCaseRecord>[]>(() => {
    const defs: CollectionFilterDef<TestCaseRecord>[] = [
      {
        key: 'priority',
        label: '优先级',
        pinned: true,
        options: PRIORITIES.map((p) => ({
          value: p,
          label: p,
          count: cases.filter((c) => c.priority === p).length,
        })),
      },
    ];
    if (typeOptions.length > 0) {
      defs.push({
        key: 'caseType',
        label: '类型',
        pinned: true,
        options: typeOptions,
      });
    }
    return defs;
  }, [cases, typeOptions]);

  const collectionFilterValues: CollectionFilterValues = {
    ...(priorityFilter.length ? { priority: priorityFilter } : {}),
    ...(typeFilter.length ? { caseType: typeFilter } : {}),
  };

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    setPriorityFilter([...(next.priority ?? [])]);
    setTypeFilter([...(next.caseType ?? [])]);
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<TestCaseRecord>[]>(
    () => [
      {
        key: 'select',
        label: '选择',
        align: 'center',
        width: 48,
        minWidth: 44,
        maxWidth: 52,
        locked: true,
        pinned: 'left',
        render: (c) => {
          const isChecked = selectedIds.has(String(c.id));
          return (
            <span onClick={(e) => e.stopPropagation()}>
              <Checkbox
                aria-label={`选择 ${c.title}`}
                checked={isChecked}
                onCheckedChange={(checked) => toggleSelect([c], checked === true)}
              />
            </span>
          );
        },
      },
      {
        key: 'caseCode',
        label: '用例编号',
        width: 112,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (c) => c.caseCode,
        render: (c) => (
          <span className="rd-tm-mono" data-test-case-row={String(c.id)}>
            {c.caseCode}
          </span>
        ),
      },
      {
        key: 'title',
        label: '用例名称',
        primary: true,
        locked: true,
        pinned: 'left',
        minWidth: 220,
        filter: 'text',
        filterValueGetter: (c) => c.title,
        render: (c) => (
          <div>
            <div className="rd-tm-cell-title">{c.title}</div>
            {c.updatedAt && <div className="rd-tm-cell-sub">最近更新 {c.updatedAt}</div>}
          </div>
        ),
      },
      {
        key: 'suite',
        label: '所属目录',
        width: 150,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (c) =>
          (c.suiteId !== null && c.suiteId !== undefined && suiteNameMap.get(String(c.suiteId))) ||
          c.suiteName ||
          '未分组',
        render: (c) =>
          (c.suiteId !== null && c.suiteId !== undefined && suiteNameMap.get(String(c.suiteId))) ||
          c.suiteName ||
          '未分组',
      },
      {
        key: 'priority',
        label: '优先级',
        width: 80,
        minWidth: 72,
        filter: 'text',
        filterValueGetter: (c) => c.priority,
        render: (c) => <StatusPill tone={PRIORITY_TONE[c.priority]}>{c.priority}</StatusPill>,
      },
      {
        key: 'caseType',
        label: '类型',
        width: 112,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (c) => testTypeDict.labelOf(c.caseType),
        render: (c) => <StatusPill tone="neutral">{testTypeDict.labelOf(c.caseType)}</StatusPill>,
      },
      {
        key: 'source',
        label: '来源',
        width: 96,
        minWidth: 86,
        filter: 'text',
        filterValueGetter: (c) => formatTestCaseSource(c.source).label,
        render: (c) => {
          const meta = formatTestCaseSource(c.source);
          return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
        },
      },
      {
        key: 'linkedReqCodes',
        label: '关联需求',
        width: 132,
        minWidth: 112,
        filter: 'text',
        filterValueGetter: (c) => c.linkedReqCodes.join(', '),
        render: (c) => (
          <span className="rd-tm-mono">
            {c.linkedReqCodes.length ? c.linkedReqCodes.join(', ') : '—'}
          </span>
        ),
      },
    ],
    [selectedIds, suiteNameMap, testTypeDict, toggleSelect],
  );

  const openEditCaseDrawer = (c: TestCaseRecord) => {
    setDetailCase(null);
    setEditingCase(c);
    setFormTitle(c.title);
    setFormProjectId(c.projectId ?? '');
    setFormSuiteId(c.suiteId !== null && c.suiteId !== undefined ? String(c.suiteId) : '');
    setFormPriority(c.priority);
    setFormCaseType(c.caseType || 'functional');
    setFormReqCodes(c.linkedReqCodes);
    setFormPrecondition(c.precondition);
    setFormSteps(c.steps.length > 0 ? c.steps : [{ no: 1, action: '', expected: '' }]);
    setCaseError(null);
  };

  const closeCaseFormDrawer = () => {
    setEditingCase(null);
    setCaseError(null);
    onCloseCreate();
  };

  const handleSaveCase = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    const title = formTitle.trim();
    if (!title) {
      setCaseError('请填写用例名称');
      return;
    }
    setCaseBusy(true);
    setCaseError(null);
    try {
      const reqList = formReqCodes.map((s) => s.trim()).filter(Boolean);
      const cleanedSteps = formSteps
        .map((s, idx) => ({
          no: idx + 1,
          action: s.action.trim(),
          expected: s.expected.trim(),
          ...(s.minValue !== undefined ? { minValue: s.minValue } : {}),
          ...(s.maxValue !== undefined ? { maxValue: s.maxValue } : {}),
          ...(s.unit ? { unit: s.unit } : {}),
        }))
        .filter((s) => s.action || s.expected);
      const suiteObj = suites.find((s) => String(s.id) === formSuiteId);
      const resolvedSuiteId = suiteObj ? suiteObj.id : formSuiteId || null;

      if (editingCase) {
        await api.updateCase({
          id: editingCase.id,
          projectId: formProjectId || null,
          suiteId: resolvedSuiteId,
          title,
          priority: formPriority,
          caseType: formCaseType,
          precondition: formPrecondition.trim(),
          steps: cleanedSteps,
          linkedReqCodes: reqList,
          expectedLockVersion: editingCase.lockVersion,
        });
        onToast?.(`已更新测试用例 ${editingCase.caseCode}`);
      } else {
        const created = await api.createCase({
          projectId: formProjectId || null,
          suiteId: resolvedSuiteId,
          suiteName: suiteObj?.name,
          title,
          priority: formPriority,
          caseType: formCaseType,
          precondition: formPrecondition.trim(),
          steps: cleanedSteps,
          linkedReqCodes: reqList,
        });
        onToast?.(
          reqList.length
            ? `已创建用例 ${created.caseCode} 并关联需求 ${reqList.join(', ')}`
            : `已创建用例 ${created.caseCode}`,
        );
      }
      closeCaseFormDrawer();
      await onRefresh();
    } catch (err) {
      setCaseError(errorText(err, '保存测试用例失败'));
    } finally {
      setCaseBusy(false);
    }
  };

  const openAddToPlanPicker = (ids: Array<number | string>) => {
    if (!canWrite || ids.length === 0) return;
    setAddToPlanCaseIds(ids);
    const defaultPlan = plans.find((p) => p.status !== 'completed') ?? plans[0];
    setPickedPlanId(defaultPlan ? String(defaultPlan.id) : '');
  };

  const handleConfirmAddToPlan = async () => {
    if (!canWrite || !addToPlanCaseIds || !pickedPlanId) return;
    const targetPlan = plans.find((p) => String(p.id) === pickedPlanId);
    setAddBusy(true);
    try {
      await api.addCasesToPlan({
        planId: targetPlan ? targetPlan.id : pickedPlanId,
        caseIds: addToPlanCaseIds,
      });
      const count = addToPlanCaseIds.length;
      setAddToPlanCaseIds(null);
      setSelectedIds(new Set());
      setDetailCase(null);
      await onRefresh();
      onToast?.(`已将 ${count} 条用例加入「${targetPlan?.name ?? pickedPlanId}」`);
    } catch (err) {
      onToast?.(errorText(err, '加入测试计划失败'));
    } finally {
      setAddBusy(false);
    }
  };

  const handleCreateSuite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canWrite) return;
    const name = suiteName.trim();
    if (!name) {
      setSuiteError('请填写目录名称');
      return;
    }
    setSuiteBusy(true);
    setSuiteError(null);
    try {
      await api.createSuite({
        name,
        productLine: suiteProductLine.trim() || undefined,
        description: suiteDesc.trim() || undefined,
      });
      setSuiteName('');
      setSuiteProductLine('');
      setSuiteDesc('');
      setSuiteDrawerOpen(false);
      await onRefresh();
      onToast?.(`已新建测试目录「${name}」`);
    } catch (err) {
      setSuiteError(errorText(err, '新建目录失败'));
    } finally {
      setSuiteBusy(false);
    }
  };

  const selectedCaseIds = useMemo(
    () => cases.filter((c) => selectedIds.has(String(c.id))).map((c) => c.id),
    [cases, selectedIds],
  );

  const handleConfirmBatchMove = async (targetSuiteId: number | string | null) => {
    if (!canWrite || selectedCaseIds.length === 0) return;
    setBatchOpBusy(true);
    try {
      const res = await api.batchMoveTestCases({ caseIds: selectedCaseIds, targetSuiteId });
      setMoveDialogOpen(false);
      setSelectedIds(new Set());
      await onRefresh();
      const targetName = targetSuiteId ? suiteNameMap.get(String(targetSuiteId)) ?? '目标目录' : '未分组';
      onToast?.(`已将 ${res.movedCount} 条用例移动至「${targetName}」`);
    } catch (err) {
      onToast?.(errorText(err, '批量移动目录失败'));
    } finally {
      setBatchOpBusy(false);
    }
  };

  const handleConfirmBatchDelete = async () => {
    if (!canWrite || selectedCaseIds.length === 0) return;
    setBatchOpBusy(true);
    try {
      const res = await api.batchDeleteTestCases({ caseIds: selectedCaseIds });
      setDeleteDialogOpen(false);
      setSelectedIds(new Set());
      setDetailCase(null);
      await onRefresh();
      onToast?.(`已删除 ${res.deletedCount} 条测试用例`);
    } catch (err) {
      onToast?.(errorText(err, '批量删除用例失败'));
    } finally {
      setBatchOpBusy(false);
    }
  };

  const handleExportSelectedExcel = async () => {
    if (selectedCaseIds.length === 0) return;
    setExportBusy(true);
    try {
      await api.exportTestCasesExcel({ caseIds: selectedCaseIds });
      onToast?.(`已导出所选 ${selectedCaseIds.length} 条测试用例（Excel）`);
    } catch (err) {
      onToast?.(errorText(err, '导出测试用例失败'));
    } finally {
      setExportBusy(false);
    }
  };

  const handleExportSuiteExcel = async () => {
    setExportBusy(true);
    try {
      if (activeSuiteId !== 'ALL' && !activeSuiteId.startsWith('name:')) {
        const suiteName = suiteNameMap.get(activeSuiteId) ?? 'suite';
        await api.exportTestCasesExcel({
          suiteId: activeSuiteId,
          filename: `test-cases-${suiteName}.xlsx`,
        });
        onToast?.(`已导出目录「${suiteName}」测试用例（Excel）`);
      } else if (filteredCases.length > 0) {
        await api.exportTestCasesExcel({ caseIds: filteredCases.map((c) => c.id) });
        onToast?.(`已导出当前 ${filteredCases.length} 条测试用例（Excel）`);
      }
    } catch (err) {
      onToast?.(errorText(err, '导出目录用例失败'));
    } finally {
      setExportBusy(false);
    }
  };

  const rangeStart = filteredCases.length === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(filteredCases.length, offset + pagedCases.length);
  const caseFormOpen = (createOpen || Boolean(editingCase)) && canWrite;

  return (
    <>
      <div className="rd-tm-split" data-test-cases-panel="true">
        <div className="rd-tm-card rd-tm-tree-card" data-collapsed={treeCollapsed ? 'true' : undefined}>
          <div className="rd-tm-tree-head">
            {!treeCollapsed && <span>产品线与标准目录</span>}
            <div className="rd-tm-tree-head-actions">
              {!treeCollapsed && canWrite && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="新建目录"
                  title="新建目录"
                  data-create-suite-btn="true"
                  onClick={() => setSuiteDrawerOpen(true)}
                >
                  <FolderPlus size={14} aria-hidden="true" />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={treeCollapsed ? '展开用例目录树' : '折叠用例目录树'}
                onClick={() => setTreeCollapsed((v) => !v)}
              >
                {treeCollapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronLeft size={14} aria-hidden="true" />}
              </Button>
            </div>
          </div>
          {!treeCollapsed &&
            suiteTreeEntries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className="rd-tm-tree-item"
                data-active={activeSuiteId === entry.id ? 'true' : undefined}
                data-suite-node={entry.id}
                onClick={() => setActiveSuiteId(entry.id)}
              >
                <span>{entry.name}</span>
                <span className="rd-tm-tree-cnt">{entry.count}</span>
              </button>
            ))}
          {!treeCollapsed && (
            <div className="rd-tm-tree-export">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={exportBusy || (activeSuiteId === 'ALL' && filteredCases.length === 0)}
                data-export-suite-excel="true"
                onClick={() => void handleExportSuiteExcel()}
                style={{ width: '100%' }}
              >
                <Download size={13} aria-hidden="true" />
                {exportBusy ? '导出中…' : '导出当前目录 Excel'}
              </Button>
            </div>
          )}
        </div>

        <div className="rd-tm-split-main" onClick={handleDelegatedRowClick}>
          <CollectionView<TestCaseRecord>
            label="测试用例库列表"
            manual
            items={pagedCases}
            getItemId={(c) => String(c.id)}
            totalCount={filteredCases.length}
            columns={columns}
            modes={['list']}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '测试用例库.csv' }}
            searchable
            searchPlaceholder="搜索用例编号、名称或需求号…"
            search={search}
            onSearchChange={setSearch}
            filters={collectionFilters}
            filterValues={collectionFilterValues}
            onFilterValuesChange={handleFilterValuesChange}
            onClearAllFilters={() => {
              setSearch('');
              setPriorityFilter([]);
              setTypeFilter([]);
            }}
            contextBar={
              selectedIds.size > 0 ? (
                <div className="rd-tm-batch-bar" role="toolbar" aria-label="测试用例批量操作">
                  <span>
                    已选 <strong>{selectedIds.size}</strong> 条
                  </span>
                  {canWrite && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-bulk-add-to-plan="true"
                        onClick={() => openAddToPlanPicker(selectedCaseIds)}
                      >
                        加入测试计划
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={batchOpBusy}
                        data-bulk-move-cases="true"
                        onClick={() => setMoveDialogOpen(true)}
                      >
                        批量移动目录
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={batchOpBusy}
                        data-bulk-delete-cases="true"
                        onClick={() => setDeleteDialogOpen(true)}
                      >
                        批量删除
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={exportBusy}
                    data-bulk-export-cases="true"
                    onClick={() => void handleExportSelectedExcel()}
                  >
                    导出所选 Excel
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                    取消选择
                  </Button>
                </div>
              ) : undefined
            }
            activeId={detailCase ? String(detailCase.id) : null}
            loading={loading && cases.length === 0}
            loadingMessage="正在加载测试用例库…"
            emptyTitle={
              hasFilters || activeSuiteId !== 'ALL'
                ? '当前筛选条件下暂无测试用例'
                : canWrite
                  ? '用例库暂无记录，点击右上角「+ 新建用例」沉淀可复用测试资产'
                  : '暂无测试用例'
            }
            footer={
              <div className="rd-tm-footer" data-ledger-footer="true">
                <span>
                  {filteredCases.length === 0
                    ? '共 0 条'
                    : `显示第 ${rangeStart}–${rangeEnd} 条，共 ${filteredCases.length} 条`}
                </span>
                {pagination}
              </div>
            }
          />
        </div>
      </div>

      {/* Case Detail Drawer */}
      <TestDrawer
        open={Boolean(detailCase)}
        title={detailCase?.title ?? '用例详情'}
        subtitle={detailCase ? `用例库 · ${detailCase.suiteName || '未分组'}` : undefined}
        drawerKey="case-detail"
        onClose={() => setDetailCase(null)}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setDetailCase(null)}>
              关闭
            </Button>
            {detailCase && canWrite && (
              <Button
                type="button"
                variant="outline"
                data-edit-case-btn="true"
                onClick={() => openEditCaseDrawer(detailCase)}
              >
                编辑用例
              </Button>
            )}
            {detailCase && canWrite && (
              <Button
                type="button"
                className="cs-btn--primary"
                data-single-add-to-plan="true"
                onClick={() => openAddToPlanPicker([detailCase.id])}
              >
                加入测试计划
              </Button>
            )}
            </>
        }
      >
        {detailCase && (
          <>
            <div className="rd-tm-meta-grid">
              <div>
                <div className="rd-tm-meta-label">用例编号</div>
                <div className="rd-tm-meta-val rd-tm-mono">{detailCase.caseCode}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">所属目录</div>
                <div className="rd-tm-meta-val">{detailCase.suiteName || '未分组'}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">优先级</div>
                <div className="rd-tm-meta-val">
                  <StatusPill tone={PRIORITY_TONE[detailCase.priority]}>{detailCase.priority}</StatusPill>
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">测试类型</div>
                <div className="rd-tm-meta-val">{detailCase.caseTypeLabel}</div>
              </div>
              <div>
                <div className="rd-tm-meta-label">关联需求</div>
                <div className="rd-tm-meta-val rd-tm-mono">
                  {detailCase.linkedReqCodes.length ? detailCase.linkedReqCodes.join(', ') : '—'}
                </div>
              </div>
              <div>
                <div className="rd-tm-meta-label">最近更新</div>
                <div className="rd-tm-meta-val">{detailCase.updatedAt || '—'}</div>
              </div>
            </div>

            <div>
              <div className="rd-tm-section-title">前置条件</div>
              <div className="rd-tm-readonly-box">{detailCase.precondition || '无前置条件'}</div>
            </div>

            <div>
              <div className="rd-tm-section-title">结构化步骤与预期结果</div>
              <div className="rd-tm-step-table-wrap">
                <Table className="rd-tm-table" aria-label="用例步骤明细">
                  <TableHeader>
                    <TableRow>
                      <TableHead style={{ width: 54 }}>步骤</TableHead>
                      <TableHead>操作描述</TableHead>
                      <TableHead>预期结果</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailCase.steps.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="rd-tm-empty-cell">
                          暂无结构化步骤
                        </TableCell>
                      </TableRow>
                    ) : (
                      detailCase.steps.map((s) => (
                        <TableRow key={s.no}>
                          <TableCell className="rd-tm-mono">{s.no}</TableCell>
                          <TableCell>{s.action}</TableCell>
                          <TableCell>{s.expected || '—'}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div>
              <div className="rd-tm-section-title">历史执行记录</div>
              {historyLoading ? (
                <div className="rd-tm-readonly-box">正在加载历史执行记录…</div>
              ) : historyItems.length === 0 ? (
                <div className="rd-tm-readonly-box">暂无历史执行记录</div>
              ) : (
                <div className="rd-tm-history-list">
                  {historyItems.map((h) => (
                    <div key={String(h.id)} className="rd-tm-history-row">
                      <div>
                        <div style={{ fontWeight: 500 }}>{h.planName}</div>
                        <div className="rd-tm-cell-sub">
                          {h.executedAt || '—'} · 执行人 {h.executedBy}
                          {h.linkedIssueCode ? ` · 缺陷 ${h.linkedIssueCode}` : ''}
                        </div>
                      </div>
                      <StatusPill tone={RUN_RESULT_LABELS[h.result].tone}>
                        {RUN_RESULT_LABELS[h.result].label}
                      </StatusPill>
                    </div>
                  ))}
                </div>
              )}
            </div>
            </>
        )}
      </TestDrawer>

      {/* Create / Edit Case Drawer */}
      <TestDrawer
        open={caseFormOpen}
        title={
          editingCase
            ? `编辑测试用例 ${editingCase.caseCode}`
            : prefillReqCode
              ? `为 ${prefillReqCode} 补充测试用例`
              : '新建测试用例'
        }
        subtitle="沉淀至可复用测试资产库，并自动关联需求追踪矩阵"
        drawerKey="case-form"
        onClose={closeCaseFormDrawer}
        footer={
          <>
            <Button type="button" variant="outline" onClick={closeCaseFormDrawer}>
              取消
            </Button>
            <Button
              type="submit"
              form="rd-tm-case-form"
              className="cs-btn--primary"
              disabled={caseBusy}
              data-submit-case-form="true"
            >
              {caseBusy ? '保存中…' : '保存用例'}
            </Button>
            </>
        }
      >
        <form
          id="rd-tm-case-form"
          onSubmit={(e) => void handleSaveCase(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          {caseError && <div className="rd-tm-error-box" role="alert">{caseError}</div>}

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-case-title">
              用例名称
            </label>
            <input
              id="tm-case-title"
              className="rd-tm-input"
              type="text"
              required
              placeholder="例如：阵列频响平坦度校验"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
            />
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-case-suite">
                所属目录
              </label>
              {suites.length > 0 ? (
                <RdSelect
                  id="tm-case-suite"
                  aria-label="所属目录"
                  value={formSuiteId}
                  onValueChange={setFormSuiteId}
                  options={[
                    { value: '', label: '未分组' },
                    ...suites.map((s) => ({ value: String(s.id), label: s.name })),
                  ]}
                />
              ) : (
                <div className="rd-tm-readonly-box">未分组</div>
              )}
            </div>

            <div className="rd-tm-field">
              <span className="rd-tm-field-label">优先级</span>
              <div className="rd-tm-choice-group" role="group" aria-label="选择优先级">
                {PRIORITIES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="rd-tm-choice-pill"
                    data-active={formPriority === p ? 'true' : undefined}
                    onClick={() => setFormPriority(p)}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-case-type">
              测试类型
            </label>
            <RdSelect
              id="tm-case-type"
              aria-label="测试类型"
              value={formCaseType}
              onValueChange={(v) => setFormCaseType(v as TestCaseTypeCode)}
              options={testTypeDict.choices(formCaseType)}
            />
          </div>

          <TestCaseReqPicker
            api={api}
            projectOptions={projectOptions}
            projectId={formProjectId}
            onProjectChange={setFormProjectId}
            selectedReqCodes={formReqCodes}
            onReqCodesChange={setFormReqCodes}
            disabled={caseBusy}
          />

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-case-pre">
              前置条件
            </label>
            <textarea
              id="tm-case-pre"
              className="rd-tm-textarea"
              placeholder="描述测试环境、仪器校准与样机状态…"
              value={formPrecondition}
              onChange={(e) => setFormPrecondition(e.target.value)}
            />
          </div>

          <div className="rd-tm-field">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="rd-tm-field-label">结构化测试步骤</span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setFormSteps((prev) => [...prev, { no: prev.length + 1, action: '', expected: '' }])
                }
              >
                <Plus size={13} aria-hidden="true" />
                添加步骤
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {formSteps.map((step, idx) => (
                <div key={idx} className="rd-tm-step-editor-row">
                  <span className="rd-tm-mono" style={{ paddingTop: 8 }}>
                    {idx + 1}.
                  </span>
                  <input
                    className="rd-tm-input"
                    type="text"
                    aria-label={`步骤 ${idx + 1} 操作描述`}
                    placeholder="操作描述"
                    value={step.action}
                    onChange={(e) =>
                      setFormSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, action: e.target.value } : s)),
                      )
                    }
                  />
                  <input
                    className="rd-tm-input"
                    type="text"
                    aria-label={`步骤 ${idx + 1} 预期结果`}
                    placeholder="预期结果"
                    value={step.expected}
                    onChange={(e) =>
                      setFormSteps((prev) =>
                        prev.map((s, i) => (i === idx ? { ...s, expected: e.target.value } : s)),
                      )
                    }
                  />
                  {formSteps.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`删除步骤 ${idx + 1}`}
                      onClick={() => setFormSteps((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </form>
      </TestDrawer>

      {/* Bulk / Single Add to Plan Drawer */}
      <TestDrawer
        open={Boolean(addToPlanCaseIds) && canWrite}
        title="加入测试计划"
        subtitle={addToPlanCaseIds ? `选择目标计划，将所选 ${addToPlanCaseIds.length} 条用例生成执行实例` : undefined}
        drawerKey="add-to-plan"
        onClose={() => setAddToPlanCaseIds(null)}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setAddToPlanCaseIds(null)}>
              取消
            </Button>
            <Button
              type="button"
              className="cs-btn--primary"
              disabled={addBusy || !pickedPlanId}
              data-confirm-add-to-plan="true"
              onClick={() => void handleConfirmAddToPlan()}
            >
              {addBusy ? '加入中…' : '确认加入'}
            </Button>
            </>
        }
      >
        {plans.length === 0 ? (
          <div className="rd-tm-readonly-box">暂无可用测试计划，请先在「测试计划」标签页创建计划。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {plans.map((p) => (
              <button
                key={String(p.id)}
                type="button"
                className="rd-tm-plan-picker-item"
                data-active={pickedPlanId === String(p.id) ? 'true' : undefined}
                data-pick-plan={String(p.id)}
                onClick={() => setPickedPlanId(String(p.id))}
              >
                <div>
                  <div className="rd-tm-cell-title">{p.name}</div>
                  <div className="rd-tm-cell-sub">
                    {p.planCode} · {formatProjectDisplayName(p.projectId, p.projectName)} · {p.stage}
                  </div>
                </div>
                <StatusPill tone="neutral">{p.stats.total} 条用例</StatusPill>
              </button>
            ))}
          </div>
        )}
      </TestDrawer>

      {/* Create Suite Drawer */}
      <TestDrawer
        open={suiteDrawerOpen && canWrite}
        title="新建用例目录"
        subtitle="按产品线或测试标准组织可复用测试用例库"
        drawerKey="create-suite"
        onClose={() => {
          setSuiteError(null);
          setSuiteDrawerOpen(false);
        }}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setSuiteDrawerOpen(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form="rd-tm-create-suite-form"
              className="cs-btn--primary"
              disabled={suiteBusy}
              data-submit-create-suite="true"
            >
              {suiteBusy ? '创建中…' : '创建目录'}
            </Button>
            </>
        }
      >
        <form
          id="rd-tm-create-suite-form"
          onSubmit={(e) => void handleCreateSuite(e)}
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          {suiteError && <div className="rd-tm-error-box" role="alert">{suiteError}</div>}

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-suite-name">
              目录名称
            </label>
            <input
              id="tm-suite-name"
              className="rd-tm-input"
              type="text"
              required
              placeholder="例如：防爆与型式试验标准"
              value={suiteName}
              onChange={(e) => setSuiteName(e.target.value)}
            />
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-suite-line">
              归属产品线 / 分类
            </label>
            <input
              id="tm-suite-line"
              className="rd-tm-input"
              type="text"
              placeholder="例如：通用标准 / 便携仪产品线"
              value={suiteProductLine}
              onChange={(e) => setSuiteProductLine(e.target.value)}
            />
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-suite-desc">
              目录说明
            </label>
            <textarea
              id="tm-suite-desc"
              className="rd-tm-textarea"
              placeholder="适用测试标准或范围说明…"
              value={suiteDesc}
              onChange={(e) => setSuiteDesc(e.target.value)}
            />
          </div>
        </form>
      </TestDrawer>

      <TestCaseBatchMoveDialog
        open={moveDialogOpen && canWrite}
        count={selectedCaseIds.length}
        suites={suites}
        busy={batchOpBusy}
        onOpenChange={setMoveDialogOpen}
        onConfirm={handleConfirmBatchMove}
      />

      <TestCaseBatchDeleteDialog
        open={deleteDialogOpen && canWrite}
        count={selectedCaseIds.length}
        busy={batchOpBusy}
        onOpenChange={setDeleteDialogOpen}
        onConfirm={handleConfirmBatchDelete}
      />

      <TestCaseImportModal
        open={importOpen && canWrite}
        api={api}
        suites={suites}
        projectOptions={projectOptions}
        onOpenChange={(next) => { if (!next) onCloseImport?.(); }}
        onImported={onRefresh}
        onToast={onToast}
      />

      <TestCaseAiReviewDrawer
        open={aiReviewOpen}
        api={api}
        suites={suites}
        projectOptions={projectOptions}
        canWrite={canWrite}
        onClose={() => onCloseAiReview?.()}
        onAdopted={onRefresh}
        onToast={onToast}
      />
    </>
  );
}
