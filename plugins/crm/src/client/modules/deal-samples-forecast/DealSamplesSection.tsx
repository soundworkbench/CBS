import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Download, Package, Plus, Upload } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Input,
  Select,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import {
  bindDealSampleReport,
  createDealSample,
  DEFAULT_SAMPLE_KINDS,
  DEFAULT_SAMPLE_STATUSES,
  demonstrateDealSample,
  downloadSampleReportAttachment,
  fetchDealSamples,
  isSamplesForecastAuthError,
  rescheduleDealSample,
  returnDealSample,
  uploadSampleReportAttachment,
  type DealSampleKind,
  type DealSampleRecord,
  type DealSampleStatus,
} from './api';
import { dealSamplesForecastStyles } from './styles';

export interface DealSamplesSectionProps {
  dealId: string;
  defaultAssigneeId?: string | null;
  readOnly: boolean;
  canWrite: boolean;
  onDirtyChange?(dirty: boolean): void;
  onMutated?(): void;
}

const STATUS_TONES: Record<DealSampleStatus, 'ok' | 'danger' | 'info' | 'warn'> = {
  loaned: 'warn',
  demonstrated: 'info',
  overdue: 'danger',
  returned: 'ok',
};

interface SampleDraft {
  kind: DealSampleKind;
  model: string;
  quantity: string;
  assigneeId: string;
  loanDate: string;
  expectedReturnDate: string;
  demoDate: string;
}

function emptyDraft(defaultAssigneeId?: string | null): SampleDraft {
  return {
    kind: 'loan',
    model: '',
    quantity: '1',
    assigneeId: defaultAssigneeId ? String(defaultAssigneeId) : '',
    loanDate: '',
    expectedReturnDate: '',
    demoDate: '',
  };
}

export function DealSamplesSection({
  dealId,
  defaultAssigneeId,
  readOnly,
  canWrite,
  onDirtyChange,
  onMutated,
}: DealSamplesSectionProps) {
  const [items, setItems] = useState<DealSampleRecord[]>([]);
  const [kinds, setKinds] = useState<Record<DealSampleKind, string>>(DEFAULT_SAMPLE_KINDS);
  const [statuses, setStatuses] = useState<Record<DealSampleStatus, string>>(DEFAULT_SAMPLE_STATUSES);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authDenied, setAuthDenied] = useState(false);

  const [expanded, setExpanded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<SampleDraft>(() => emptyDraft(defaultAssigneeId));
  const [pendingReportFile, setPendingReportFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [actionMode, setActionMode] = useState<{
    sampleId: string;
    kind: 'demonstrate' | 'reschedule';
    date: string;
  } | null>(null);
  const [busySampleId, setBusySampleId] = useState<string | null>(null);
  const [viewingReportId, setViewingReportId] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const seqRef = useRef(0);
  const createFileRef = useRef<HTMLInputElement>(null);
  const bindFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const allowWrite = canWrite && !readOnly;

  // Clear all previous deal state immediately when switching deals.
  useEffect(() => {
    setItems([]);
    setLoadError(null);
    setAuthDenied(false);
    setExpanded(false);
    setFormOpen(false);
    setDraft(emptyDraft(defaultAssigneeId));
    setPendingReportFile(null);
    setActionMode(null);
    setError(null);
    setNotice(null);
    onDirtyChange?.(false);
  }, [dealId, defaultAssigneeId, onDirtyChange]);

  useEffect(() => {
    if (!dealId) return;
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setAuthDenied(false);

    fetchDealSamples(dealId, controller.signal)
      .then(res => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setItems(res.items);
        setKinds(res.kinds);
        setStatuses(res.statuses);
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        if (isSamplesForecastAuthError(err)) {
          setAuthDenied(true);
          setLoadError(err.message);
        } else {
          setLoadError(err instanceof Error ? err.message : '加载样机与演示记录失败');
        }
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [dealId, reloadTick]);

  const dirty = useMemo(() => {
    if (!allowWrite) return false;
    if (actionMode) return true;
    if (!formOpen) return false;
    return Boolean(
      draft.model.trim() ||
        draft.loanDate ||
        draft.expectedReturnDate ||
        draft.demoDate ||
        draft.quantity !== '1' ||
        pendingReportFile,
    );
  }, [allowWrite, actionMode, formOpen, draft, pendingReportFile]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const nearestReturnDate = useMemo(() => {
    const activeDates = items
      .filter(item => item.kind === 'loan' && item.status !== 'returned' && item.expectedReturnDate)
      .map(item => item.expectedReturnDate as string)
      .sort();
    return activeDates[0] ?? null;
  }, [items]);

  const refresh = useCallback(() => {
    setReloadTick(t => t + 1);
  }, []);

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!allowWrite || submitting) return;

    const model = draft.model.trim();
    const quantity = Number(draft.quantity);
    const assigneeId = draft.assigneeId.trim();

    if (!model) {
      setError('请填写样机或演示型号');
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      setError('数量必须为正整数');
      return;
    }
    if (!assigneeId) {
      setError('请填写承接人编号');
      return;
    }
    if (draft.kind === 'loan') {
      if (!draft.loanDate || !draft.expectedReturnDate) {
        setError('借测须填写借出日期与预计归还日');
        return;
      }
      if (draft.expectedReturnDate < draft.loanDate) {
        setError('预计归还日不得早于借出日期');
        return;
      }
    } else if (!draft.demoDate) {
      setError('客户演示须填写演示日期');
      return;
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      let reportId: string | null = null;
      if (pendingReportFile) {
        const uploaded = await uploadSampleReportAttachment(dealId, pendingReportFile);
        reportId = uploaded.id;
      }
      await createDealSample({
        dealId,
        kind: draft.kind,
        model,
        quantity,
        assigneeId,
        ...(draft.kind === 'loan'
          ? { loanDate: draft.loanDate, expectedReturnDate: draft.expectedReturnDate }
          : { demoDate: draft.demoDate }),
        ...(reportId ? { reportId } : {}),
      });
      setDraft(emptyDraft(defaultAssigneeId));
      setPendingReportFile(null);
      setFormOpen(false);
      setNotice(draft.kind === 'loan' ? '已登记样机借测记录' : '已登记客户演示记录');
      refresh();
      onMutated?.();
    } catch (err) {
      // Preserve draft input on failure so the user does not lose their entries.
      setError(err instanceof Error ? err.message : '登记样机或演示失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReturn(sample: DealSampleRecord) {
    if (!allowWrite || busySampleId) return;
    setBusySampleId(sample.id);
    setError(null);
    setNotice(null);
    try {
      await returnDealSample({
        dealId,
        sampleId: sample.id,
        version: sample.version,
      });
      setNotice('已确认样机归还并同步至客户与商机时间轴');
      refresh();
      onMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '确认归还失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleInlineDateSubmit(sample: DealSampleRecord) {
    if (!allowWrite || !actionMode || !actionMode.date || busySampleId) return;
    if (sample.loanDate && actionMode.date < sample.loanDate) {
      setError(
        actionMode.kind === 'reschedule' ? '预计归还日不得早于借出日期' : '演示日期不得早于借出日期',
      );
      return;
    }
    setBusySampleId(sample.id);
    setError(null);
    setNotice(null);
    try {
      if (actionMode.kind === 'demonstrate') {
        await demonstrateDealSample({
          dealId,
          sampleId: sample.id,
          version: sample.version,
          demoDate: actionMode.date,
        });
        setNotice('已补登记客户演示时间');
      } else {
        await rescheduleDealSample({
          dealId,
          sampleId: sample.id,
          version: sample.version,
          expectedReturnDate: actionMode.date,
        });
        setNotice('已更新预计归还日并重算到期提醒');
      }
      setActionMode(null);
      refresh();
      onMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新样机记录失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleBindReport(sample: DealSampleRecord, file: File | undefined) {
    if (!allowWrite || !file || busySampleId) return;
    setBusySampleId(sample.id);
    setError(null);
    setNotice(null);
    try {
      const uploaded = await uploadSampleReportAttachment(dealId, file);
      await bindDealSampleReport({
        dealId,
        sampleId: sample.id,
        version: sample.version,
        reportId: uploaded.id,
      });
      setNotice('已上传并绑定演示评估报告');
      refresh();
      onMutated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '绑定评估报告失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleViewReport(reportId: string) {
    if (readOnly || viewingReportId) return;
    setViewingReportId(reportId);
    setError(null);
    try {
      const { blob, filename } = await downloadSampleReportAttachment(reportId);
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        link.rel = 'noopener noreferrer';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '查看评估报告失败');
    } finally {
      setViewingReportId(null);
    }
  }

  const kindOptions = useMemo(
    () => [
      { value: 'loan', label: kinds.loan || '借测' },
      { value: 'demo', label: kinds.demo || '客户演示' },
    ],
    [kinds],
  );

  return (
    <section
      className="sw-crm-dsf-card"
      aria-label="样机与演示"
      data-testid="deal-samples-section"
      data-deal-id={dealId}
    >
      <style>{dealSamplesForecastStyles}</style>
      <div className="sw-crm-dsf-head">
        <div className="sw-crm-dsf-title">
          <Package size={14} aria-hidden />
          <span>样机与演示</span>
          {items.length > 0 && (
            <Badge variant="secondary">
              <span className="sw-crm-dsf-num">{items.length}</span>
            </Badge>
          )}
          {nearestReturnDate && (
            <span className="sw-crm-dsf-muted sw-crm-dsf-num">
              最近归还 {nearestReturnDate}
            </span>
          )}
        </div>
        <div className="sw-crm-dsf-row-actions">
          {allowWrite && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setExpanded(true);
                setFormOpen(prev => !prev);
                setError(null);
              }}
            >
              <Plus size={13} aria-hidden />
              <span>{formOpen ? '收起登记' : '登记借测/演示'}</span>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded(prev => !prev)}
          >
            {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
            <span>{expanded ? '收起' : '展开'}</span>
          </Button>
        </div>
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}
      {notice && <Alert>{notice}</Alert>}

      {loading && items.length === 0 ? (
        <span className="sw-crm-dsf-muted" role="status">
          正在加载样机与演示…
        </span>
      ) : loadError ? (
        <Alert variant="destructive">
          <span>{loadError}</span>
          {!authDenied && (
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              重试
            </Button>
          )}
        </Alert>
      ) : items.length === 0 ? (
        <span className="sw-crm-dsf-muted">暂无样机借测或客户演示记录</span>
      ) : (
        <ul className="sw-crm-dsf-list">
          {items.map(item => {
            const statusTone = STATUS_TONES[item.status] ?? 'info';
            const statusLabel = statuses[item.status] ?? item.status;
            const kindLabel = kinds[item.kind] ?? item.kind;
            const isBusy = busySampleId === item.id;
            const isEditingDate = actionMode?.sampleId === item.id;

            return (
              <li key={item.id} className="sw-crm-dsf-row" data-testid={`sample-item-${item.id}`}>
                <div className="sw-crm-dsf-row-top">
                  <div className="sw-crm-dsf-row-main">
                    <strong>{item.model}</strong>
                    <span className="sw-crm-dsf-muted sw-crm-dsf-num">× {item.quantity}</span>
                    <StatusPill tone={statusTone}>{statusLabel}</StatusPill>
                  </div>
                  <span className="sw-crm-dsf-muted sw-crm-dsf-num">
                    {item.kind === 'loan' && item.expectedReturnDate
                      ? `归还 ${item.expectedReturnDate}`
                      : item.demoDate
                        ? `演示 ${item.demoDate}`
                        : null}
                  </span>
                </div>

                {expanded && (
                  <>
                    <div className="sw-crm-dsf-muted sw-crm-dsf-num">
                      <span>{kindLabel}</span>
                      {item.loanDate && <span> · 借出 {item.loanDate}</span>}
                      {item.expectedReturnDate && <span> · 预计归还 {item.expectedReturnDate}</span>}
                      {item.demoDate && <span> · 演示 {item.demoDate}</span>}
                      {item.returnedAt && <span> · 已于 {item.returnedAt.slice(0, 10)} 归还</span>}
                    </div>

                    <div className="sw-crm-dsf-row-actions">
                      {!readOnly && item.reportId && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={viewingReportId === item.reportId}
                          onClick={() => void handleViewReport(item.reportId as string)}
                        >
                          <Download size={13} aria-hidden />
                          <span>{viewingReportId === item.reportId ? '下载中…' : '查看评估报告'}</span>
                        </Button>
                      )}

                      {allowWrite && item.status !== 'returned' && (
                        <>
                          {item.kind === 'loan' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  setActionMode({
                                    sampleId: item.id,
                                    kind: 'demonstrate',
                                    date: item.demoDate ?? item.loanDate ?? '',
                                  })
                                }
                              >
                                登记演示
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() =>
                                  setActionMode({
                                    sampleId: item.id,
                                    kind: 'reschedule',
                                    date: item.expectedReturnDate ?? '',
                                  })
                                }
                              >
                                修改归还日
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleReturn(item)}
                              >
                                {isBusy ? '处理中…' : '确认归还'}
                              </Button>
                            </>
                          )}
                          <input
                            ref={el => {
                              bindFileRefs.current[item.id] = el;
                            }}
                            type="file"
                            className="sw-crm-dsf-file-input"
                            aria-label={`上传样机 ${item.model} 评估报告`}
                            onChange={e => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              void handleBindReport(item, file);
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={isBusy}
                            onClick={() => bindFileRefs.current[item.id]?.click()}
                          >
                            <Upload size={13} aria-hidden />
                            <span>上传评估报告</span>
                          </Button>
                        </>
                      )}
                    </div>

                    {allowWrite && isEditingDate && actionMode && (
                      <div className="sw-crm-dsf-inline-edit">
                        <Input
                          type="date"
                          aria-label={
                            actionMode.kind === 'reschedule' ? '新预计归还日' : '客户演示日期'
                          }
                          value={actionMode.date}
                          disabled={isBusy}
                          onChange={e =>
                            setActionMode(prev => (prev ? { ...prev, date: e.target.value } : null))
                          }
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy || !actionMode.date}
                          onClick={() => void handleInlineDateSubmit(item)}
                        >
                          {isBusy ? '保存中…' : '保存日期'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => setActionMode(null)}
                        >
                          取消
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {allowWrite && expanded && formOpen && (
        <form onSubmit={handleCreateSubmit} className="sw-crm-dsf-form" data-testid="deal-sample-form">
          <div className="sw-crm-dsf-grid">
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">登记类型</span>
              <Select
                label="样机登记类型"
                value={draft.kind}
                onValueChange={val =>
                  setDraft(prev => ({
                    ...prev,
                    kind: val === 'demo' ? 'demo' : 'loan',
                  }))
                }
                options={kindOptions}
                disabled={submitting}
              />
            </label>
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">型号</span>
              <Input
                aria-label="样机型号"
                value={draft.model}
                placeholder="例如 SW-9000"
                disabled={submitting}
                onChange={e => setDraft(prev => ({ ...prev, model: e.target.value }))}
              />
            </label>
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">数量</span>
              <Input
                aria-label="样机数量"
                type="number"
                min={1}
                step={1}
                value={draft.quantity}
                disabled={submitting}
                onChange={e => setDraft(prev => ({ ...prev, quantity: e.target.value }))}
              />
            </label>
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">承接人编号</span>
              <Input
                aria-label="承接人编号"
                value={draft.assigneeId}
                placeholder="输入在职承接人编号"
                disabled={submitting}
                onChange={e => setDraft(prev => ({ ...prev, assigneeId: e.target.value }))}
              />
            </label>

            {draft.kind === 'loan' ? (
              <>
                <label className="sw-crm-dsf-field">
                  <span className="sw-crm-dsf-label">借出日期</span>
                  <Input
                    aria-label="借出日期"
                    type="date"
                    value={draft.loanDate}
                    disabled={submitting}
                    onChange={e => setDraft(prev => ({ ...prev, loanDate: e.target.value }))}
                  />
                </label>
                <label className="sw-crm-dsf-field">
                  <span className="sw-crm-dsf-label">预计归还日</span>
                  <Input
                    aria-label="预计归还日"
                    type="date"
                    value={draft.expectedReturnDate}
                    disabled={submitting}
                    onChange={e =>
                      setDraft(prev => ({ ...prev, expectedReturnDate: e.target.value }))
                    }
                  />
                </label>
              </>
            ) : (
              <label className="sw-crm-dsf-field">
                <span className="sw-crm-dsf-label">演示日期</span>
                <Input
                  aria-label="演示日期"
                  type="date"
                  value={draft.demoDate}
                  disabled={submitting}
                  onChange={e => setDraft(prev => ({ ...prev, demoDate: e.target.value }))}
                />
              </label>
            )}
          </div>

          <div className="sw-crm-dsf-row-actions">
            <input
              ref={createFileRef}
              type="file"
              className="sw-crm-dsf-file-input"
              aria-label="选择演示评估报告"
              onChange={e => {
                setPendingReportFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={submitting}
              onClick={() => createFileRef.current?.click()}
            >
              <Upload size={13} aria-hidden />
              <span>{pendingReportFile ? `已选：${pendingReportFile.name}` : '附带评估报告'}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={submitting}
              onClick={() => {
                setFormOpen(false);
                setDraft(emptyDraft(defaultAssigneeId));
                setPendingReportFile(null);
                setError(null);
              }}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? '提交中…' : '提交登记'}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
