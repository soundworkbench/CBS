import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataTableToolbar,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { TestDrawer } from './TestDrawer';
import {
  PRIORITY_TONE,
  type TestCaseRecord,
  type TestMgmtApiClient,
  type TestSuiteRecord,
} from './testMgmtApi';

export interface TestPlanAddCasesDrawerProps {
  open: boolean;
  api: TestMgmtApiClient;
  planId: number | string;
  planName: string;
  roundNo: number;
  existingCaseIds: ReadonlySet<string>;
  onClose: () => void;
  onAdded: (addedCount: number) => Promise<void> | void;
  onToast?: (msg: string) => void;
}

export function TestPlanAddCasesDrawer({
  open,
  api,
  planId,
  planName,
  roundNo,
  existingCaseIds,
  onClose,
  onAdded,
  onToast,
}: TestPlanAddCasesDrawerProps) {
  const [suites, setSuites] = useState<TestSuiteRecord[]>([]);
  const [cases, setCases] = useState<TestCaseRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [suiteFilter, setSuiteFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPickedIds(new Set());
    setSuiteFilter('ALL');
    setSearch('');
    void Promise.all([api.listSuites(), api.listCases({ page: 1, pageSize: 200 })])
      .then(([suiteRes, caseRes]) => {
        if (!cancelled) {
          setSuites(suiteRes.items);
          setCases(caseRes.items);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err, '加载用例库失败'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, api]);

  const availableCases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (existingCaseIds.has(String(c.id))) return false;
      if (suiteFilter !== 'ALL' && String(c.suiteId ?? '') !== suiteFilter) return false;
      if (q) {
        const hay = `${c.caseCode} ${c.title} ${c.suiteName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cases, existingCaseIds, suiteFilter, search]);

  const skippedCount = useMemo(
    () => cases.filter((c) => existingCaseIds.has(String(c.id))).length,
    [cases, existingCaseIds],
  );

  const toggleOne = (id: string, checked: boolean) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const allVisiblePicked =
    availableCases.length > 0 && availableCases.every((c) => pickedIds.has(String(c.id)));

  const toggleAllVisible = (checked: boolean) => {
    setPickedIds((prev) => {
      const next = new Set(prev);
      for (const c of availableCases) {
        const key = String(c.id);
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const handleConfirm = async () => {
    const ids = Array.from(pickedIds)
      .map((id) => cases.find((c) => String(c.id) === id)?.id ?? id)
      .filter((id) => !existingCaseIds.has(String(id)));
    if (ids.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.addCasesToPlan({ planId, caseIds: ids, roundNo });
      onToast?.(`已向第 ${roundNo} 轮新增 ${res.addedCount} 条用例`);
      onClose();
      await onAdded(res.addedCount);
    } catch (err) {
      setError(errorText(err, '批量添加用例失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <TestDrawer
      open={open}
      title="批量添加用例"
      subtitle={`${planName} · 第 ${roundNo} 轮（已自动过滤本轮已存在的 ${skippedCount} 条用例）`}
      drawerKey="plan-add-cases"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            className="cs-btn--primary"
            disabled={submitting || pickedIds.size === 0}
            data-confirm-plan-add-cases="true"
            onClick={() => void handleConfirm()}
          >
            {submitting ? '添加中…' : `确认添加（${pickedIds.size}）`}
          </Button>
        </>
      }
    >
      {error && <div className="rd-tm-error-box" role="alert">{error}</div>}

      <WorkbenchDataTableToolbar
        search={{
          'aria-label': '搜索可添加用例',
          placeholder: '输入编号或标题…',
          value: search,
          onChange: (e) => setSearch(e.target.value),
        }}
        filters={
          <div style={{ minWidth: 160 }}>
            <RdSelect
              id="tm-add-cases-suite"
              aria-label="按目录筛选"
              value={suiteFilter}
              onValueChange={setSuiteFilter}
              options={[
                { value: 'ALL', label: '全部目录' },
                ...suites.map((s) => ({ value: String(s.id), label: s.name })),
              ]}
            />
          </div>
        }
        hasActiveFilters={Boolean(search.trim() || suiteFilter !== 'ALL')}
        onReset={() => {
          setSearch('');
          setSuiteFilter('ALL');
        }}
      />

      <div className="rd-tm-step-table-wrap">
        <Table className="rd-tm-table" aria-label="可添加用例列表">
          <TableHeader>
            <TableRow>
              <TableHead style={{ width: 42 }}>
                <Checkbox
                  aria-label="全选可添加用例"
                  checked={allVisiblePicked}
                  onCheckedChange={(checked) => toggleAllVisible(checked === true)}
                />
              </TableHead>
              <TableHead>编号</TableHead>
              <TableHead>用例名称</TableHead>
              <TableHead>目录</TableHead>
              <TableHead>优先级</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} className="rd-tm-empty-cell">
                  正在加载用例库…
                </TableCell>
              </TableRow>
            ) : availableCases.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="rd-tm-empty-cell">
                  当前条件下没有可新增的用例
                </TableCell>
              </TableRow>
            ) : (
              availableCases.map((c) => {
                const key = String(c.id);
                const checked = pickedIds.has(key);
                return (
                  <TableRow key={key} data-addable-case-row={key}>
                    <TableCell>
                      <Checkbox
                        aria-label={`勾选新增 ${c.caseCode}`}
                        checked={checked}
                        onCheckedChange={(val) => toggleOne(key, val === true)}
                      />
                    </TableCell>
                    <TableCell className="rd-tm-mono">{c.caseCode}</TableCell>
                    <TableCell>{c.title}</TableCell>
                    <TableCell className="rd-tm-cell-sub">{c.suiteName || '未分组'}</TableCell>
                    <TableCell>
                      <StatusPill tone={PRIORITY_TONE[c.priority]}>{c.priority}</StatusPill>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </TestDrawer>
  );
}
