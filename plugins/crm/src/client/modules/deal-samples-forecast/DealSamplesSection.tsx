import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AttachmentList, type AttachmentItem } from '@soundworkbench/workbench-kit';
import {
  Alert,
  Badge,
  Button,
  Input,
  Select,
  StatusPill,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight, Download, Package, Plus, RotateCcw, Upload } from 'lucide-react';
import { isAuthError } from '../../api';
import type { PillTone } from '../../lead-helpers';
import {
  bindDealSampleReport,
  createDealSample,
  demonstrateDealSample,
  downloadDealSampleReport,
  fetchDealSamples,
  listDealSampleReports,
  rescheduleDealSample,
  returnDealSample,
  uploadDealSampleReport,
  type DealSampleRecord,
  type SampleAttachmentRecord,
  type SampleKind,
  type SampleStatus,
} from './api';
import { dealSamplesForecastStyles } from './styles';

export interface DealSamplesSectionProps {
  dealId: string;
  defaultAssigneeId?: string;
  readOnly: boolean;
  canWrite: boolean;
  onDirtyChange?(dirty: boolean): void;
  onSampleMutated?(): void;
}

interface SampleDraft {
  kind: SampleKind;
  model: string;
  quantity: string;
  assigneeId: string;
  loanDate: string;
  expectedReturnDate: string;
  demoDate: string;
  uploadedReport: SampleAttachmentRecord | null;
}

interface InlineActionState {
  sampleId: string;
  mode: 'demonstrate' | 'reschedule';
  dateValue: string;
}

const DEFAULT_KINDS: Record<SampleKind, string> = {
  loan: '借测',
  demo: '客户演示',
};

const DEFAULT_STATUSES: Record<SampleStatus, string> = {
  loaned: '借出中',
  demonstrated: '演示完成',
  overdue: '超期未还',
  returned: '已归还',
};

const STATUS_TONES: Record<SampleStatus, PillTone> = {
  loaned: 'warn',
  demonstrated: 'info',
  overdue: 'danger',
  returned: 'ok',
};

function makeEmptyDraft(defaultAssigneeId = ''): SampleDraft {
  return {
    kind: 'loan',
    model: '',
    quantity: '1',
    assigneeId: defaultAssigneeId,
    loanDate: '',
    expectedReturnDate: '',
    demoDate: '',
    uploadedReport: null,
  };
}

function toAttachmentItem(record: SampleAttachmentRecord): AttachmentItem {
  return {
    id: record.id,
    name: record.filename,
    size: record.sizeBytes,
    type: record.mimeType,
    status: 'ready',
  };
}

export function DealSamplesSection({
  dealId,
  defaultAssigneeId = '',
  readOnly,
  canWrite,
  onDirtyChange,
  onSampleMutated,
}: DealSamplesSectionProps) {
  const allowWrite = canWrite && !readOnly;

  const [items, setItems] = useState<DealSampleRecord[]>([]);
  const [kinds, setKinds] = useState<Record<SampleKind, string>>(DEFAULT_KINDS);
  const [statuses, setStatuses] = useState<Record<SampleStatus, string>>(DEFAULT_STATUSES);
  const [reports, setReports] = useState<Record<string, SampleAttachmentRecord>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [expanded, setExpanded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<SampleDraft>(() => makeEmptyDraft(defaultAssigneeId));
  const [submitting, setSubmitting] = useState(false);
  const [uploadingCreate, setUploadingCreate] = useState(false);

  const [inlineAction, setInlineAction] = useState<InlineActionState | null>(null);
  const [busySampleId, setBusySampleId] = useState<string | null>(null);
  const [pendingBindSample, setPendingBindSample] = useState<DealSampleRecord | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const seqRef = useRef(0);
  const createFileRef = useRef<HTMLInputElement>(null);
  const bindFileRef = useRef<HTMLInputElement>(null);

  // Clear all stale state immediately when switching deals
  useEffect(() => {
    setItems([]);
    setReports({});
    setLoadError(null);
    setActionError(null);
    setActionNotice(null);
    setExpanded(false);
    setFormOpen(false);
    setDraft(makeEmptyDraft(defaultAssigneeId));
    setInlineAction(null);
    setPendingBindSample(null);
  }, [dealId, defaultAssigneeId]);

  useEffect(() => {
    if (!dealId) return;
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    const reportsPromise = readOnly
      ? Promise.resolve({ items: [] as SampleAttachmentRecord[], hasMore: false })
      : listDealSampleReports(dealId, controller.signal).catch(() => ({
          items: [] as SampleAttachmentRecord[],
          hasMore: false,
        }));

    Promise.all([fetchDealSamples(dealId, controller.signal), reportsPromise])
      .then(([samplesRes, reportsRes]) => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setItems(Array.isArray(samplesRes?.items) ? samplesRes.items : []);
        setKinds(samplesRes?.kinds ?? DEFAULT_KINDS);
        setStatuses(samplesRes?.statuses ?? DEFAULT_STATUSES);
        const map: Record<string, SampleAttachmentRecord> = {};
        const reportList = Array.isArray(reportsRes?.items) ? reportsRes.items : [];
        for (const rep of reportList) {
          map[rep.id] = rep;
        }
        setReports(map);
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setItems([]);
        setReports({});
        if (isAuthError(err)) {
          setLoadError(err.message);
        } else {
          setLoadError(err instanceof Error ? err.message : '加载样机与演示记录失败');
        }
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [dealId, readOnly, reloadTick]);

  const isDirty = useMemo(() => {
    if (!allowWrite) return false;
    const draftDirty =
      formOpen &&
      (draft.model.trim().length > 0 ||
        draft.quantity !== '1' ||
        draft.loanDate.length > 0 ||
        draft.expectedReturnDate.length > 0 ||
        draft.demoDate.length > 0 ||
        draft.uploadedReport !== null);
    return draftDirty || inlineAction !== null;
  }, [allowWrite, formOpen, draft, inlineAction]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const nearestReturnDate = useMemo(() => {
    const activeDue = items
      .filter(item => item.kind === 'loan' && item.status !== 'returned' && item.expectedReturnDate)
      .map(item => item.expectedReturnDate as string)
      .sort();
    return activeDue[0] ?? null;
  }, [items]);

  const kindOptions = useMemo(
    () => [
      { value: 'loan' as SampleKind, label: kinds.loan || '借测' },
      { value: 'demo' as SampleKind, label: kinds.demo || '客户演示' },
    ],
    [kinds],
  );

  async function handleCreateUpload(file: File | undefined) {
    if (!file || !allowWrite) return;
    setUploadingCreate(true);
    setActionError(null);
    try {
      const uploaded = await uploadDealSampleReport(dealId, file);
      setDraft(prev => ({ ...prev, uploadedReport: uploaded }));
      setReports(prev => ({ ...prev, [uploaded.id]: uploaded }));
      setActionNotice(`已上传演示评估报告「${uploaded.filename}」`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '上传演示评估报告失败');
    } finally {
      setUploadingCreate(false);
    }
  }

  async function handleBindUpload(file: File | undefined) {
    const target = pendingBindSample;
    setPendingBindSample(null);
    if (!file || !target || !allowWrite) return;
    setBusySampleId(target.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const uploaded = await uploadDealSampleReport(dealId, file);
      const res = await bindDealSampleReport({
        dealId,
        sampleId: target.id,
        version: target.version,
        reportId: uploaded.id,
      });
      setReports(prev => ({ ...prev, [uploaded.id]: uploaded }));
      setItems(prev => prev.map(item => (item.id === target.id ? res.sample : item)));
      setActionNotice(`已绑定演示评估报告「${uploaded.filename}」`);
      onSampleMutated?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '绑定评估报告失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!allowWrite || submitting) return;

    const model = draft.model.trim();
    const quantity = Number(draft.quantity);
    const assigneeId = draft.assigneeId.trim();

    if (!model) {
      setActionError('请填写样机型号');
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      setActionError('样机数量必须为正整数');
      return;
    }
    if (!assigneeId) {
      setActionError('请填写承接人编号');
      return;
    }
    if (draft.kind === 'loan') {
      if (!draft.loanDate || !draft.expectedReturnDate) {
        setActionError('借测登记必须填写借出日期与预计归还日期');
        return;
      }
      if (draft.expectedReturnDate < draft.loanDate) {
        setActionError('预计归还日期不得早于借出日期');
        return;
      }
      if (draft.demoDate && draft.demoDate < draft.loanDate) {
        setActionError('演示日期不得早于借出日期');
        return;
      }
    } else if (!draft.demoDate) {
      setActionError('客户演示登记必须填写演示日期');
      return;
    }

    setSubmitting(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await createDealSample({
        dealId,
        kind: draft.kind,
        model,
        quantity,
        assigneeId,
        ...(draft.kind === 'loan'
          ? {
              loanDate: draft.loanDate,
              expectedReturnDate: draft.expectedReturnDate,
              ...(draft.demoDate ? { demoDate: draft.demoDate } : {}),
            }
          : {
              demoDate: draft.demoDate,
            }),
        ...(draft.uploadedReport ? { reportId: draft.uploadedReport.id } : {}),
      });
      setItems(prev => [res.sample, ...prev]);
      setDraft(makeEmptyDraft(defaultAssigneeId));
      setFormOpen(false);
      setActionNotice(`已登记${kinds[draft.kind] || '样机'}记录「${res.sample.model}」`);
      onSampleMutated?.();
    } catch (err) {
      // Preserve draft inputs on failure so user can correct and resubmit
      setActionError(err instanceof Error ? err.message : '登记样机或演示失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReturn(sample: DealSampleRecord) {
    if (!allowWrite || busySampleId) return;
    setBusySampleId(sample.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await returnDealSample({
        dealId,
        sampleId: sample.id,
        version: sample.version,
      });
      setItems(prev => prev.map(item => (item.id === sample.id ? res.sample : item)));
      setActionNotice(`已确认归还「${sample.model}」，同步写入统一时间轴`);
      onSampleMutated?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '确认归还失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleInlineActionSubmit(sample: DealSampleRecord) {
    if (!allowWrite || !inlineAction || busySampleId) return;
    if (!inlineAction.dateValue) {
      setActionError(inlineAction.mode === 'demonstrate' ? '请选择演示日期' : '请选择新的预计归还日期');
      return;
    }
    if (sample.loanDate && inlineAction.dateValue < sample.loanDate) {
      setActionError(
        inlineAction.mode === 'demonstrate'
          ? '演示日期不得早于借出日期'
          : '预计归还日期不得早于借出日期',
      );
      return;
    }

    setBusySampleId(sample.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res =
        inlineAction.mode === 'demonstrate'
          ? await demonstrateDealSample({
              dealId,
              sampleId: sample.id,
              version: sample.version,
              demoDate: inlineAction.dateValue,
            })
          : await rescheduleDealSample({
              dealId,
              sampleId: sample.id,
              version: sample.version,
              expectedReturnDate: inlineAction.dateValue,
            });
      setItems(prev => prev.map(item => (item.id === sample.id ? res.sample : item)));
      setInlineAction(null);
      setActionNotice(
        inlineAction.mode === 'demonstrate' ? '已登记演示完成日期' : '已调整预计归还日期',
      );
      onSampleMutated?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '更新样机记录失败');
    } finally {
      setBusySampleId(null);
    }
  }

  async function handleDownloadReport(reportId: string) {
    if (readOnly) return;
    setActionError(null);
    try {
      const meta = reports[reportId];
      await downloadDealSampleReport(reportId, meta?.filename || 'demo-report');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '下载演示评估报告失败');
    }
  }

  return (
    <section
      className="sw-crm-dsf-section"
      aria-label="样机与演示"
      data-testid="deal-samples-section"
    >
      <style>{dealSamplesForecastStyles}</style>

      {/* Hidden file inputs placed outside button rows; use workbench-kit Input */}
      {allowWrite && (
        <Input
          ref={createFileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
          aria-label="选择演示评估报告文件"
          className="sw-crm-dsf-hidden-file"
          tabIndex={-1}
          disabled={uploadingCreate || submitting}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void handleCreateUpload(file);
          }}
        />
      )}
      {allowWrite && (
        <Input
          ref={bindFileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
          aria-label="选择待绑定的演示评估报告"
          className="sw-crm-dsf-hidden-file"
          tabIndex={-1}
          disabled={Boolean(busySampleId)}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void handleBindUpload(file);
          }}
        />
      )}

      <div className="sw-crm-dsf-head">
        <div className="sw-crm-dsf-title-group">
          <Package size={15} aria-hidden />
          <h4 className="sw-crm-dsf-title">样机与演示</h4>
          <Badge variant="secondary" className="sw-crm-dsf-num">
            {items.length}
          </Badge>
        </div>
        <div className="sw-crm-dsf-actions">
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
          {allowWrite && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setExpanded(true);
                setFormOpen(prev => !prev);
                setActionError(null);
              }}
            >
              <Plus size={14} aria-hidden />
              <span>{formOpen ? '收起登记' : '登记借测/演示'}</span>
            </Button>
          )}
        </div>
      </div>

      {nearestReturnDate && (
        <div className="sw-crm-dsf-summary-bar sw-crm-dsf-num">
          <span>最近归还日：{nearestReturnDate}</span>
        </div>
      )}

      {actionError && (
        <Alert variant="destructive" role="alert">
          {actionError}
        </Alert>
      )}
      {actionNotice && <Alert role="status">{actionNotice}</Alert>}

      {loading && items.length === 0 ? (
        <WorkbenchLoading message="正在加载样机与演示记录…" />
      ) : loadError ? (
        <WorkbenchError
          message={loadError}
          retryLabel="重试"
          onRetry={() => setReloadTick(t => t + 1)}
        />
      ) : items.length === 0 ? (
        <span className="sw-crm-dsf-muted">暂无样机借测或演示记录</span>
      ) : (
        <ul className="sw-crm-dsf-list">
          {items.map(sample => {
            const reportMeta = !readOnly && sample.reportId ? reports[sample.reportId] : undefined;
            const isBusy = busySampleId === sample.id;
            const isEditingAction = inlineAction?.sampleId === sample.id;
            return (
              <li key={sample.id} className="sw-crm-dsf-item" data-testid={`deal-sample-${sample.id}`}>
                <div className="sw-crm-dsf-item-top">
                  <div className="sw-crm-dsf-title-group">
                    <strong>{sample.model}</strong>
                    <span className="sw-crm-dsf-muted sw-crm-dsf-num">×{sample.quantity}</span>
                    <Badge variant="outline">{kinds[sample.kind] ?? sample.kind}</Badge>
                  </div>
                  <StatusPill tone={STATUS_TONES[sample.status] ?? 'neutral'}>
                    {statuses[sample.status] ?? sample.status}
                  </StatusPill>
                </div>

                <div className="sw-crm-dsf-item-meta sw-crm-dsf-num">
                  {sample.loanDate && <span>借出：{sample.loanDate}</span>}
                  {sample.expectedReturnDate && <span>预计归还：{sample.expectedReturnDate}</span>}
                  {sample.demoDate && <span>演示：{sample.demoDate}</span>}
                  {sample.returnedAt && <span>已归还：{sample.returnedAt.slice(0, 10)}</span>}
                </div>

                {expanded && !readOnly && sample.reportId && (
                  <div className="sw-crm-dsf-actions">
                    {reportMeta && <AttachmentList items={[toAttachmentItem(reportMeta)]} />}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleDownloadReport(sample.reportId!)}
                    >
                      <Download size={14} aria-hidden />
                      <span>查看评估报告</span>
                    </Button>
                  </div>
                )}

                {expanded && allowWrite && sample.status !== 'returned' && (
                  <div className="sw-crm-dsf-actions">
                    {sample.kind === 'loan' && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => void handleConfirmReturn(sample)}
                        >
                          <RotateCcw size={14} aria-hidden />
                          <span>{isBusy ? '处理中…' : '确认归还'}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() =>
                            setInlineAction({
                              sampleId: sample.id,
                              mode: 'demonstrate',
                              dateValue: sample.demoDate ?? '',
                            })
                          }
                        >
                          登记演示
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() =>
                            setInlineAction({
                              sampleId: sample.id,
                              mode: 'reschedule',
                              dateValue: sample.expectedReturnDate ?? '',
                            })
                          }
                        >
                          调整归还日
                        </Button>
                      </>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => {
                        setPendingBindSample(sample);
                        bindFileRef.current?.click();
                      }}
                    >
                      <Upload size={14} aria-hidden />
                      <span>{sample.reportId ? '更换报告' : '上传评估报告'}</span>
                    </Button>
                  </div>
                )}

                {expanded && allowWrite && isEditingAction && inlineAction && (
                  <div className="sw-crm-dsf-inline-action">
                    <Input
                      type="date"
                      aria-label={inlineAction.mode === 'demonstrate' ? '补登记演示日期' : '新的预计归还日期'}
                      value={inlineAction.dateValue}
                      disabled={isBusy}
                      onChange={event =>
                        setInlineAction(prev =>
                          prev ? { ...prev, dateValue: event.target.value } : prev,
                        )
                      }
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onClick={() => void handleInlineActionSubmit(sample)}
                    >
                      保存
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isBusy}
                      onClick={() => setInlineAction(null)}
                    >
                      取消
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {expanded && formOpen && allowWrite && (
        <form className="sw-crm-dsf-form" onSubmit={handleCreateSubmit} data-testid="deal-sample-form">
          <div className="sw-crm-dsf-grid">
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">登记类型</span>
              <Select
                label="样机登记类型"
                value={draft.kind}
                options={kindOptions}
                disabled={submitting}
                onValueChange={val =>
                  setDraft(prev => ({
                    ...prev,
                    kind: val as SampleKind,
                    ...(val === 'demo' ? { loanDate: '', expectedReturnDate: '' } : {}),
                  }))
                }
              />
            </label>
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">样机型号</span>
              <Input
                aria-label="样机型号"
                value={draft.model}
                placeholder="如 AC-900Pro"
                disabled={submitting}
                onChange={event => setDraft(prev => ({ ...prev, model: event.target.value }))}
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
                onChange={event => setDraft(prev => ({ ...prev, quantity: event.target.value }))}
              />
            </label>
            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">承接人编号</span>
              <Input
                aria-label="样机承接人"
                value={draft.assigneeId}
                placeholder="输入在职承接人编号"
                disabled={submitting}
                onChange={event => setDraft(prev => ({ ...prev, assigneeId: event.target.value }))}
              />
            </label>

            {draft.kind === 'loan' && (
              <>
                <label className="sw-crm-dsf-field">
                  <span className="sw-crm-dsf-label">借出日期</span>
                  <Input
                    aria-label="借出日期"
                    type="date"
                    value={draft.loanDate}
                    disabled={submitting}
                    onChange={event => setDraft(prev => ({ ...prev, loanDate: event.target.value }))}
                  />
                </label>
                <label className="sw-crm-dsf-field">
                  <span className="sw-crm-dsf-label">预计归还日</span>
                  <Input
                    aria-label="预计归还日"
                    type="date"
                    value={draft.expectedReturnDate}
                    disabled={submitting}
                    onChange={event =>
                      setDraft(prev => ({ ...prev, expectedReturnDate: event.target.value }))
                    }
                  />
                </label>
              </>
            )}

            <label className="sw-crm-dsf-field">
              <span className="sw-crm-dsf-label">
                {draft.kind === 'demo' ? '演示日期' : '演示日期（选填）'}
              </span>
              <Input
                aria-label="演示日期"
                type="date"
                value={draft.demoDate}
                disabled={submitting}
                onChange={event => setDraft(prev => ({ ...prev, demoDate: event.target.value }))}
              />
            </label>
          </div>

          <div className="sw-crm-dsf-actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploadingCreate || submitting}
              onClick={() => createFileRef.current?.click()}
            >
              <Upload size={14} aria-hidden />
              <span>{uploadingCreate ? '上传中…' : '挂载演示评估报告'}</span>
            </Button>
          </div>

          {draft.uploadedReport && (
            <AttachmentList
              items={[toAttachmentItem(draft.uploadedReport)]}
              onRemove={() => setDraft(prev => ({ ...prev, uploadedReport: null }))}
            />
          )}

          <div className="sw-crm-dsf-actions">
            <Button type="submit" size="sm" disabled={submitting || uploadingCreate}>
              {submitting ? '提交中…' : '提交登记'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={submitting}
              onClick={() => {
                setFormOpen(false);
                setDraft(makeEmptyDraft(defaultAssigneeId));
                setActionError(null);
              }}
            >
              取消
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
