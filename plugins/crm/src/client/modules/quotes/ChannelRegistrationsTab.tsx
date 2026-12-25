import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FilterBar,
  RecordCollectionView,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  Combobox,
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
  Textarea,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  approveChannelRegistration,
  checkChannelConflict,
  isQuoteForbiddenError,
  listChannelRegistrations,
  listQuoteProducts,
  QuoteApiError,
  rejectChannelRegistration,
  submitChannelRegistration,
  type ChannelRegistration,
  type ChannelStatus,
  type ConflictLevel,
  type QuoteProduct,
} from './api';
import { cityOptionsFor, COUNTRY_OPTIONS, PROVINCE_OPTIONS } from './geography';

export const CHANNEL_STATUS_LABELS: Record<ChannelStatus, string> = {
  pending: '待审',
  approved: '已批准',
  rejected: '已驳回',
  expired: '已到期',
};

export const CHANNEL_STATUS_TONES: Record<ChannelStatus, 'info' | 'ok' | 'danger' | 'warn'> = {
  pending: 'info',
  approved: 'ok',
  rejected: 'danger',
  expired: 'warn',
};

interface ChannelFormState {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

function emptyForm(): ChannelFormState {
  return {
    customerName: '',
    countryCode: 'CN',
    province: '',
    city: '',
    productCode: '',
    amount: '',
    expiresAt: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10),
  };
}

function toIsoDate(dateStr: string): string {
  return dateStr.includes('T') ? dateStr : `${dateStr}T23:59:59.000Z`;
}

export function ChannelRegistrationsTab() {
  const [rows, setRows] = useState<ChannelRegistration[]>([]);
  const [allowedActions, setAllowedActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<ChannelFormState>(emptyForm);
  const [products, setProducts] = useState<QuoteProduct[]>([]);

  const [conflict, setConflict] = useState<ConflictLevel | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const checkSeqRef = useRef(0);

  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [fieldError, setFieldError] = useState('');

  const [rejectTarget, setRejectTarget] = useState<ChannelRegistration | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const loadList = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await listChannelRegistrations(1, 50, signal);
      setRows(res.rows);
      setAllowedActions(res.allowedActions);
      setForbidden(false);
    } catch (err) {
      if (signal?.aborted) return;
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setAllowedActions([]);
        setForbidden(true);
      } else {
        setLoadError(err instanceof QuoteApiError ? err.message : '渠道报备列表加载失败');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  const canSubmit = allowedActions.includes('submit');

  useEffect(() => {
    if (!drawerOpen || !canSubmit) return;
    const controller = new AbortController();
    listQuoteProducts({}, controller.signal)
      .then(res => setProducts(res.rows))
      .catch(() => {
        // Catalog optional if already cached.
      });
    return () => controller.abort();
  }, [drawerOpen, canSubmit]);

  const updateDimension = (patch: Partial<ChannelFormState>) => {
    setForm(prev => ({ ...prev, ...patch }));
    setConflict(null);
    setCheckError('');
    setFieldError('');
    setActionError('');
  };

  const fourDimsReady = Boolean(
    form.customerName.trim() &&
      form.countryCode.trim() &&
      form.province.trim() &&
      form.city.trim() &&
      form.productCode.trim() &&
      Number(form.amount) > 0 &&
      form.expiresAt,
  );

  const runConflictCheck = useCallback(
    (current: ChannelFormState) => {
      const seq = ++checkSeqRef.current;
      setChecking(true);
      setCheckError('');
      setFieldError('');
      const controller = new AbortController();
      checkChannelConflict(
        {
          customerName: current.customerName.trim(),
          countryCode: current.countryCode.trim(),
          province: current.province.trim(),
          city: current.city.trim(),
          productCode: current.productCode.trim(),
          amount: current.amount.trim(),
          expiresAt: toIsoDate(current.expiresAt),
        },
        controller.signal,
      )
        .then(res => {
          if (seq !== checkSeqRef.current) return;
          setConflict(res.conflict);
        })
        .catch(err => {
          if (controller.signal.aborted || seq !== checkSeqRef.current) return;
          if (isQuoteForbiddenError(err)) {
            setRows([]);
            setForbidden(true);
            return;
          }
          if (err instanceof QuoteApiError && err.status === 422) {
            setFieldError('所选省市或产品存在歧义，请重新选择');
          } else {
            setCheckError(err instanceof QuoteApiError ? err.message : '查重服务暂不可用');
          }
          setConflict(null);
        })
        .finally(() => {
          if (seq === checkSeqRef.current) setChecking(false);
        });
      return () => controller.abort();
    },
    [],
  );

  useEffect(() => {
    if (!drawerOpen || !canSubmit || !fourDimsReady) return;
    return runConflictCheck(form);
  }, [
    drawerOpen,
    canSubmit,
    fourDimsReady,
    form.customerName,
    form.countryCode,
    form.province,
    form.city,
    form.productCode,
    form.amount,
    form.expiresAt,
    runConflictCheck,
  ]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(row => {
      if (statusFilter && row.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (row.customerName ?? '').toLowerCase().includes(q) ||
        (row.productCode ?? '').toLowerCase().includes(q) ||
        (row.city ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter]);

  const handleSubmitForm = async () => {
    if (!canSubmit || !fourDimsReady || checking || conflict === 'hard' || submitting) return;
    setSubmitting(true);
    setActionError('');
    setFieldError('');
    try {
      await submitChannelRegistration({
        customerName: form.customerName.trim(),
        countryCode: form.countryCode.trim(),
        province: form.province.trim(),
        city: form.city.trim(),
        productCode: form.productCode.trim(),
        amount: form.amount.trim(),
        expiresAt: toIsoDate(form.expiresAt),
      });
      setDrawerOpen(false);
      setForm(emptyForm());
      setConflict(null);
      setNotice('渠道报备已提交，等待审核');
      await loadList();
    } catch (err) {
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setForbidden(true);
        return;
      }
      if (err instanceof QuoteApiError) {
        if (err.status === 409 && err.code === 'DUPLICATE') {
          setActionError('检测到重复报备冲突，当前表单已保留，请重新查重后再提交');
          setConflict(null);
          return;
        }
        if (err.status === 422) {
          setFieldError('字段校验未通过或省市存在歧义，请核对后重选');
          return;
        }
        setActionError(err.message);
        return;
      }
      setActionError('提交失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (row: ChannelRegistration) => {
    setActionError('');
    setNotice('');
    try {
      const updated = await approveChannelRegistration(row.id);
      setNotice(`已批准报备，保护期至 ${(updated.expiresAt ?? '').slice(0, 10)}`);
      await loadList();
    } catch (err) {
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setForbidden(true);
        return;
      }
      if (err instanceof QuoteApiError && err.status === 409 && err.code === 'DUPLICATE') {
        setActionError('批准时检测到重复报备冲突，请重新核验查重状态');
      } else {
        setActionError(err instanceof QuoteApiError ? err.message : '批准操作失败');
      }
    }
  };

  const handleRejectConfirm = async () => {
    if (!rejectTarget || !rejectReason.trim()) return;
    setActionError('');
    try {
      await rejectChannelRegistration(rejectTarget.id, rejectReason.trim());
      setRejectTarget(null);
      setRejectReason('');
      setNotice('已驳回报备申请');
      await loadList();
    } catch (err) {
      if (isQuoteForbiddenError(err)) {
        setRows([]);
        setForbidden(true);
        return;
      }
      setActionError(err instanceof QuoteApiError ? err.message : '驳回操作失败');
    }
  };

  const handleResubmit = (row: ChannelRegistration) => {
    setForm({
      customerName: row.customerName ?? '',
      countryCode: row.countryCode ?? 'CN',
      province: row.province ?? '',
      city: row.city ?? '',
      productCode: row.productCode ?? '',
      amount: row.amount ?? '',
      expiresAt: (row.expiresAt ?? '').slice(0, 10) || emptyForm().expiresAt,
    });
    setConflict(null);
    setActionError('');
    setFieldError('');
    setDrawerOpen(true);
  };

  if (forbidden) {
    return <WorkbenchForbidden message="当前账号无权查看渠道报备数据" />;
  }

  if (loading && rows.length === 0) {
    return <WorkbenchLoading message="正在加载国内渠道报备…" />;
  }

  if (loadError && rows.length === 0) {
    return <WorkbenchError message={loadError} retryLabel="重新加载" onRetry={() => loadList()} />;
  }

  const activeFilters = (search.trim() ? 1 : 0) + (statusFilter ? 1 : 0);

  return (
    <div className="sw-crm-quotes" onContextMenu={e => e.preventDefault()}>
      {notice && (
        <div role="status">
          <Alert>{notice}</Alert>
        </div>
      )}
      {actionError && (
        <div role="alert">
          <Alert>{actionError}</Alert>
        </div>
      )}

      <RecordCollectionView
        items={filteredRows}
        getItemId={item => item.id}
        filters={
          <FilterBar
            search={search}
            onSearchChange={setSearch}
            searchLabel="搜索渠道报备"
            placeholder="搜索客户、城市或产品型号…"
            filters={
              <Select
                label="报备状态"
                value={statusFilter}
                options={[
                  { value: '', label: '全部状态' },
                  { value: 'pending', label: '待审' },
                  { value: 'approved', label: '已批准' },
                  { value: 'rejected', label: '已驳回' },
                  { value: 'expired', label: '已到期' },
                ]}
                onValueChange={setStatusFilter}
              />
            }
            activeCount={activeFilters}
            onReset={() => {
              setSearch('');
              setStatusFilter('');
            }}
          />
        }
        actions={
          canSubmit ? (
            <Button
              variant="default"
              onClick={() => {
                setForm(emptyForm());
                setConflict(null);
                setActionError('');
                setFieldError('');
                setDrawerOpen(true);
              }}
            >
              新建渠道报备
            </Button>
          ) : undefined
        }
        emptyTitle="暂无渠道报备记录"
        emptyDescription="提交国内渠道报备后将在此展示审批状态与保护期。"
        renderList={items => (
          <div className="sw-crm-quotes-card">
            <Table className="sw-crm-quotes-table">
              <TableHeader>
                <TableRow>
                  <TableHead>客户全称</TableHead>
                  <TableHead>地区</TableHead>
                  <TableHead>产品型号</TableHead>
                  <TableHead>预计金额</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>保护期 / 有效期</TableHead>
                  <TableHead>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map(row => {
                  const canApprove = row.allowedActions.includes('approve');
                  const canReject = row.allowedActions.includes('reject');
                  const canReapply = canSubmit && row.status === 'rejected' && Boolean(row.customerName);
                  return (
                    <TableRow key={row.id}>
                      <TableCell>
                        <div>{row.customerName || <CellEmpty />}</div>
                        {row.status === 'rejected' && row.reason && (
                          <div className="text-xs">驳回原因：{row.reason}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.province || row.city ? `${row.province ?? ''} ${row.city ?? ''}`.trim() : <CellEmpty />}
                      </TableCell>
                      <TableCell>
                        {row.productCode ? <CellCode className="sw-crm-quotes-mono">{row.productCode}</CellCode> : <CellEmpty />}
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {row.amount ?? <CellEmpty />}
                      </TableCell>
                      <TableCell>
                        <StatusPill tone={CHANNEL_STATUS_TONES[row.status]}>
                          {CHANNEL_STATUS_LABELS[row.status]}
                        </StatusPill>
                      </TableCell>
                      <TableCell className="sw-crm-quotes-num">
                        {row.status === 'approved' && row.startsAt && row.expiresAt
                          ? `${row.startsAt.slice(0, 10)} 至 ${row.expiresAt.slice(0, 10)}`
                          : row.expiresAt
                            ? row.expiresAt.slice(0, 10)
                            : <CellEmpty />}
                      </TableCell>
                      <TableCell>
                        <div className="sw-crm-quotes-row-actions">
                          {canApprove && (
                            <Button variant="outline" size="sm" onClick={() => handleApprove(row)}>
                              批准
                            </Button>
                          )}
                          {canReject && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setRejectTarget(row);
                                setRejectReason('');
                              }}
                            >
                              驳回
                            </Button>
                          )}
                          {canReapply && (
                            <Button variant="outline" size="sm" onClick={() => handleResubmit(row)}>
                              修改重报
                            </Button>
                          )}
                          {!canApprove && !canReject && !canReapply && <CellEmpty />}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      />

      <DetailDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="国内渠道报备"
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2">
            {fourDimsReady && (
              <Button variant="outline" disabled={checking} onClick={() => runConflictCheck(form)}>
                重新查重
              </Button>
            )}
            <Button
              variant="default"
              disabled={!fourDimsReady || checking || conflict === 'hard' || submitting}
              onClick={handleSubmitForm}
            >
              提交报备
            </Button>
          </div>
        }
      >
        <div className="sw-crm-quotes">
          {actionError && (
            <div role="alert">
              <Alert>{actionError}</Alert>
            </div>
          )}
          {fieldError && (
            <div className="sw-crm-quotes-field-error" role="alert">
              {fieldError}
            </div>
          )}
          {checking && <div role="status">正在校验四维冲突…</div>}
          {checkError && (
            <div className="sw-crm-quotes-field-error" role="alert">
              {checkError}
            </div>
          )}
          {conflict === 'none' && (
            <div role="status">
              <Alert>查重通过：未发现重复报备冲突。</Alert>
            </div>
          )}
          {conflict === 'soft' && (
            <div role="status">
              <Alert>软预警：存在相似客户或同城同产品报备，可继续提交。</Alert>
            </div>
          )}
          {conflict === 'hard' && (
            <div role="alert">
              <Alert>硬冲突：客户、国家、城市与产品四维完全重合，禁止提交。</Alert>
            </div>
          )}

          <div className="sw-crm-quotes-field">
            <Label htmlFor="channel-customer">客户全称</Label>
            <Input
              id="channel-customer"
              placeholder="请输入客户全称"
              value={form.customerName}
              onChange={e => updateDimension({ customerName: e.target.value })}
            />
          </div>

          <div className="sw-crm-quotes-grid">
            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-country">国家</Label>
              <Select
                id="channel-country"
                label="国家"
                value={form.countryCode}
                options={COUNTRY_OPTIONS}
                onValueChange={val => updateDimension({ countryCode: val })}
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-province">省份</Label>
              <Combobox
                id="channel-province"
                label="省份"
                value={form.province}
                options={PROVINCE_OPTIONS}
                onValueChange={val => updateDimension({ province: val, city: '' })}
                placeholder="选择省份"
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-city">城市</Label>
              <Combobox
                id="channel-city"
                label="城市"
                value={form.city}
                options={cityOptionsFor(form.province)}
                disabled={!form.province}
                onValueChange={val => updateDimension({ city: val })}
                placeholder="选择城市"
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-product">产品 / 型号</Label>
              <Combobox
                id="channel-product"
                label="产品型号"
                value={form.productCode}
                options={products.map(p => ({
                  value: p.productCode,
                  label: p.model ? `${p.name} (${p.model})` : `${p.name} (${p.productCode})`,
                }))}
                onValueChange={val => updateDimension({ productCode: val })}
                placeholder="选择只读主档产品"
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-amount">预计金额</Label>
              <Input
                id="channel-amount"
                placeholder="如 120000.00"
                value={form.amount}
                onChange={e => updateDimension({ amount: e.target.value })}
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-expires">有效期</Label>
              <Input
                id="channel-expires"
                type="date"
                value={form.expiresAt}
                onChange={e => updateDimension({ expiresAt: e.target.value })}
              />
            </div>
          </div>
        </div>
      </DetailDrawer>

      <Dialog open={Boolean(rejectTarget)} onOpenChange={open => !open && setRejectTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>驳回渠道报备</DialogTitle>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="channel-reject-reason">驳回原因</Label>
            <Textarea
              id="channel-reject-reason"
              placeholder="请填写驳回原因（必填）"
              value={rejectReason}
              onChange={e => setRejectReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectReason.trim()}
              onClick={handleRejectConfirm}
            >
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
