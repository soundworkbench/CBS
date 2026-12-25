import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CellEmpty,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  WorkbenchError,
  WorkbenchForbidden,
  toast,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  CHANNEL_STATUS_LABELS,
  CHANNEL_STATUS_TONES,
  COUNTRY_OPTIONS,
  PROVINCE_CITIES,
  PROVINCE_OPTIONS,
  approveChannelRegistration,
  checkChannelRegistration,
  defaultExpiryDate,
  fetchChannelList,
  fetchQuoteProducts,
  formatMoney,
  formatSafeError,
  isAbortError,
  isQuotesConflict,
  isQuotesForbidden,
  isQuotesValidation,
  rejectChannelRegistration,
  submitChannelRegistration,
  toDateInputValue,
  type ChannelCheckInput,
  type ChannelConflict,
  type ChannelRegistration,
  type QuoteProduct,
} from './api';

export interface ChannelPanelProps {
  createSignal: number;
  onAllowedActionsChange?: (actions: string[]) => void;
}

function emptyChannelForm(): ChannelCheckInput {
  return {
    customerName: '',
    countryCode: 'CN',
    province: '浙江',
    city: '杭州',
    productCode: '',
    amount: '',
    expiresAt: defaultExpiryDate(),
  };
}

export function ChannelPanel({ createSignal, onAllowedActionsChange }: ChannelPanelProps) {
  const [rows, setRows] = useState<ChannelRegistration[]>([]);
  const [total, setTotal] = useState(0);
  const [allowedActions, setAllowedActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<ChannelCheckInput>(() => emptyChannelForm());
  const [checkState, setCheckState] = useState<'idle' | 'pending' | 'ready' | 'error'>('idle');
  const [conflict, setConflict] = useState<ChannelConflict | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [approveNotice, setApproveNotice] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ChannelRegistration | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const checkSeqRef = useRef(0);
  const checkAbortRef = useRef<AbortController | null>(null);
  const lastCreateSignalRef = useRef(createSignal);

  const loadList = useCallback((targetPage = page) => {
    setLoading(true);
    setError(null);
    void fetchChannelList({ page: targetPage, pageSize }).then(
      res => {
        setForbidden(false);
        setRows(res.rows ?? []);
        setTotal(res.total ?? 0);
        const actions = res.allowedActions ?? [];
        setAllowedActions(actions);
        onAllowedActionsChange?.(actions);
        setLoading(false);
      },
      err => {
        if (isQuotesForbidden(err)) {
          setRows([]);
          setTotal(0);
          setAllowedActions([]);
          onAllowedActionsChange?.([]);
          setForbidden(true);
          setError(formatSafeError(err));
          setLoading(false);
          return;
        }
        setError(formatSafeError(err));
        setLoading(false);
      },
    );
  }, [onAllowedActionsChange, page]);

  useEffect(() => {
    loadList(page);
  }, [loadList, page]);

  useEffect(() => {
    if (createSignal > lastCreateSignalRef.current) {
      lastCreateSignalRef.current = createSignal;
      setForm(emptyChannelForm());
      setConflict(null);
      setCheckState('idle');
      setFormError(null);
      setDuplicateNotice(null);
      setDrawerOpen(true);
    }
  }, [createSignal]);

  useEffect(() => {
    if (!drawerOpen || products.length > 0) return;
    void fetchQuoteProducts().then(
      res => setProducts(res.rows ?? []),
      () => {},
    );
  }, [drawerOpen, products.length]);

  useEffect(() => {
    return () => {
      checkAbortRef.current?.abort();
    };
  }, []);

  const runCheck = useCallback((nextForm: ChannelCheckInput) => {
    checkAbortRef.current?.abort();
    const ready =
      nextForm.customerName.trim().length > 0 &&
      nextForm.countryCode.trim().length > 0 &&
      nextForm.province.trim().length > 0 &&
      nextForm.city.trim().length > 0 &&
      nextForm.productCode.trim().length > 0 &&
      Number(nextForm.amount) > 0 &&
      nextForm.expiresAt.trim().length > 0;

    if (!ready) {
      checkSeqRef.current += 1;
      setCheckState('idle');
      setConflict(null);
      return;
    }
    const controller = new AbortController();
    checkAbortRef.current = controller;
    const seq = ++checkSeqRef.current;
    setCheckState('pending');
    setFormError(null);

    void checkChannelRegistration(nextForm, controller.signal).then(
      res => {
        if (seq !== checkSeqRef.current) return;
        setConflict(res.conflict);
        setCheckState('ready');
      },
      err => {
        if (seq !== checkSeqRef.current || isAbortError(err)) return;
        if (isQuotesForbidden(err)) {
          setDrawerOpen(false);
          setRows([]);
          setForbidden(true);
          setError(formatSafeError(err));
          return;
        }
        setCheckState('error');
        setConflict(null);
        setFormError(formatSafeError(err));
      },
    );
  }, []);

  const updateFormField = useCallback(<K extends keyof ChannelCheckInput>(key: K, value: ChannelCheckInput[K]) => {
    setFormError(null);
    setDuplicateNotice(null);
    setForm(prev => {
      const next: ChannelCheckInput = { ...prev, [key]: value };
      if (key === 'province') {
        const cities = PROVINCE_CITIES[String(value)] ?? [];
        next.city = cities[0] ?? '';
      }
      if (key === 'customerName' || key === 'countryCode' || key === 'province' || key === 'city' || key === 'productCode') {
        setConflict(null);
      }
      runCheck(next);
      return next;
    });
  }, [runCheck]);

  const handleSubmitForm = useCallback(async () => {
    if (submitting || conflict === 'hard' || checkState === 'pending') return;
    if (!form.customerName.trim() || !form.productCode || !form.province || !form.city || Number(form.amount) <= 0 || !form.expiresAt) {
      setFormError('请完整填写客户全称、地区、产品型号、预计金额与有效期');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    setDuplicateNotice(null);
    try {
      await submitChannelRegistration(form);
      toast.success('渠道报备已提交，等待审核');
      setDrawerOpen(false);
      setForm(emptyChannelForm());
      setConflict(null);
      setCheckState('idle');
      loadList(1);
    } catch (err) {
      if (isQuotesForbidden(err)) {
        setDrawerOpen(false);
        setRows([]);
        setForbidden(true);
        setError(formatSafeError(err));
      } else if (isQuotesConflict(err, 'DUPLICATE')) {
        // Keep user input intact and prompt re-check without blind retry.
        setConflict('hard');
        setDuplicateNotice('提交时检测到四维重合报备，已保留当前表单，请核对后重新查重。');
      } else if (isQuotesValidation(err)) {
        setFormError(formatSafeError(err));
      } else {
        setFormError(formatSafeError(err));
      }
    } finally {
      setSubmitting(false);
    }
  }, [checkState, conflict, form, loadList, submitting]);

  const handleApprove = useCallback(async (row: ChannelRegistration) => {
    if (busyRowId) return;
    setBusyRowId(row.id);
    setApproveNotice(null);
    try {
      await approveChannelRegistration(row.id);
      toast.success('渠道报备已批准');
      loadList(page);
    } catch (err) {
      if (isQuotesForbidden(err)) {
        setRows([]);
        setForbidden(true);
        setError(formatSafeError(err));
      } else if (isQuotesConflict(err, 'DUPLICATE')) {
        setApproveNotice('批准时检测到重复占坑冲突，请重新核验查重结果后再处理。');
        loadList(page);
      } else {
        toast.error(formatSafeError(err));
      }
    } finally {
      setBusyRowId(null);
    }
  }, [busyRowId, loadList, page]);

  const handleConfirmReject = useCallback(async () => {
    if (!rejectTarget || !rejectReason.trim() || busyRowId) return;
    setBusyRowId(rejectTarget.id);
    try {
      await rejectChannelRegistration(rejectTarget.id, rejectReason);
      toast.success('渠道报备已驳回');
      setRejectTarget(null);
      setRejectReason('');
      loadList(page);
    } catch (err) {
      if (isQuotesForbidden(err)) {
        setRejectTarget(null);
        setRows([]);
        setForbidden(true);
        setError(formatSafeError(err));
      } else {
        toast.error(formatSafeError(err));
      }
    } finally {
      setBusyRowId(null);
    }
  }, [busyRowId, loadList, page, rejectReason, rejectTarget]);

  const openResubmit = useCallback((row: ChannelRegistration) => {
    const province = (row.province ?? '浙江').replace(/(?:省|市|(?:壮族|回族|维吾尔)?自治区|特别行政区)$/, '');
    const cities = PROVINCE_CITIES[province] ?? PROVINCE_CITIES['浙江'];
    const rawCity = (row.city ?? '').replace(/市$/, '');
    const city = cities.includes(rawCity) ? rawCity : cities[0] ?? '';
    const next: ChannelCheckInput = {
      customerName: row.customerName ?? '',
      countryCode: row.countryCode ?? 'CN',
      province: PROVINCE_CITIES[province] ? province : '浙江',
      city,
      productCode: row.productCode ?? '',
      amount: row.amount ?? '',
      expiresAt: toDateInputValue(row.expiresAt) || defaultExpiryDate(),
    };
    setForm(next);
    setConflict(null);
    setFormError(null);
    setDuplicateNotice(null);
    setDrawerOpen(true);
    runCheck(next);
  }, [runCheck]);

  const cityOptions = useMemo(() => {
    const list = PROVINCE_CITIES[form.province] ?? [];
    return list.map(city => ({ value: city, label: city }));
  }, [form.province]);

  const productOptions = useMemo(() => {
    const list = products.map(p => ({
      value: p.productCode,
      label: p.model ? `${p.name} · ${p.model} (${p.productCode})` : `${p.name} (${p.productCode})`,
    }));
    if (form.productCode && !list.some(item => item.value === form.productCode)) {
      list.unshift({ value: form.productCode, label: form.productCode });
    }
    return list;
  }, [form.productCode, products]);

  const canCreate = allowedActions.includes('submit');

  const columns = useMemo<CollectionColumnOption<ChannelRegistration>[]>(() => [
    {
      key: 'customerName',
      label: '报备客户',
      primary: true,
      render: item => item.customerName ? (
        <span className="font-medium">{item.customerName}</span>
      ) : (
        <span className="font-mono text-xs tabular-nums">#{item.id}</span>
      ),
    },
    {
      key: 'region',
      label: '国家 / 省市',
      render: item => item.province || item.city ? (
        <span>{[item.countryCode, item.province, item.city].filter(Boolean).join(' / ')}</span>
      ) : <CellEmpty />,
    },
    {
      key: 'productCode',
      label: '产品 / 型号',
      render: item => item.productCode ? <span className="font-mono text-xs">{item.productCode}</span> : <CellEmpty />,
    },
    {
      key: 'amount',
      label: '预计金额',
      align: 'right',
      render: item => item.amount ? <span className="tabular-nums">{formatMoney(item.amount)}</span> : <CellEmpty />,
    },
    {
      key: 'status',
      label: '状态',
      render: item => (
        <StatusPill tone={CHANNEL_STATUS_TONES[item.status]}>{CHANNEL_STATUS_LABELS[item.status]}</StatusPill>
      ),
    },
    {
      key: 'protection',
      label: '保护期 / 备注',
      render: item => {
        if (item.status === 'approved' && item.startsAt && item.expiresAt) {
          return <span className="tabular-nums text-xs">{toDateInputValue(item.startsAt)} 至 {toDateInputValue(item.expiresAt)}</span>;
        }
        if (item.status === 'rejected' && item.reason) {
          return <span className="text-xs text-[var(--sw-muted-text)]">驳回：{item.reason}</span>;
        }
        return item.expiresAt ? <span className="tabular-nums text-xs">至 {toDateInputValue(item.expiresAt)}</span> : <CellEmpty />;
      },
    },
    {
      key: 'actions',
      label: '操作',
      align: 'right',
      render: item => {
        const canApprove = item.status === 'pending' && item.allowedActions.includes('approve');
        const canReject = item.status === 'pending' && item.allowedActions.includes('reject');
        const canResubmit = item.status === 'rejected' && canCreate && Boolean(item.customerName);
        if (!canApprove && !canReject && !canResubmit) return <CellEmpty />;
        return (
          <div className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
            {canApprove && (
              <Button variant="outline" size="sm" disabled={busyRowId === item.id} onClick={() => void handleApprove(item)}>
                批准
              </Button>
            )}
            {canReject && (
              <Button variant="outline" size="sm" disabled={busyRowId === item.id} onClick={() => { setRejectTarget(item); setRejectReason(''); }}>
                驳回
              </Button>
            )}
            {canResubmit && (
              <Button variant="outline" size="sm" onClick={() => openResubmit(item)}>
                修改重报
              </Button>
            )}
          </div>
        );
      },
    },
  ], [busyRowId, canCreate, handleApprove, openResubmit]);

  if (forbidden) {
    return <WorkbenchForbidden message={error ?? '当前账号暂无访问国内渠道报备的权限'} />;
  }

  return (
    <div className="flex flex-col gap-3" data-testid="channel-panel">
      {approveNotice && (
        <Alert variant="destructive" data-testid="channel-approve-duplicate">
          <AlertTriangle size={16} aria-hidden />
          <AlertDescription>{approveNotice}</AlertDescription>
        </Alert>
      )}

      {error && !loading ? (
        <WorkbenchError message={error} retryLabel="重试" onRetry={() => loadList(page)} />
      ) : (
        <CollectionView
          label="国内渠道报备列表"
          items={rows}
          getItemId={item => item.id}
          columns={columns}
          manual
          totalCount={total}
          pageSize={pageSize}
          offset={(page - 1) * pageSize}
          onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
          loading={loading}
          loadingMessage="正在加载渠道报备…"
          emptyTitle="暂无渠道报备记录"
          emptyDescription={canCreate ? '点击右上角「新建报备」录入客户与产品四维信息。' : '当前范围内没有可查看的渠道报备记录。'}
        />
      )}

      <DetailDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title="国内渠道报备"
        description="填写四维信息后自动查重，仅显示冲突级别。"
        size="md"
        footer={(
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>取消</Button>
            <Button
              variant="default"
              disabled={submitting || conflict === 'hard' || checkState === 'pending'}
              onClick={() => void handleSubmitForm()}
            >
              {submitting ? '提交中…' : '提交报备'}
            </Button>
          </div>
        )}
      >
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="channel-customer-name">客户全称</Label>
            <Input
              id="channel-customer-name"
              value={form.customerName}
              placeholder="请输入客户全称"
              onChange={event => updateFormField('customerName', event.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="channel-country">国家</Label>
              <Select
                id="channel-country"
                label="选择国家"
                value={form.countryCode}
                options={COUNTRY_OPTIONS}
                onValueChange={value => updateFormField('countryCode', value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="channel-province">省份</Label>
              <Select
                id="channel-province"
                label="选择省份"
                value={form.province}
                options={PROVINCE_OPTIONS}
                onValueChange={value => updateFormField('province', value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="channel-city">城市</Label>
              <Select
                id="channel-city"
                label="选择城市"
                value={form.city}
                options={cityOptions}
                onValueChange={value => updateFormField('city', value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="channel-product">产品 / 型号</Label>
            <Select
              id="channel-product"
              label="选择产品型号"
              value={form.productCode}
              options={productOptions}
              onValueChange={value => updateFormField('productCode', value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="channel-amount">预计金额</Label>
              <Input
                id="channel-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={form.amount}
                placeholder="请输入预计金额"
                onChange={event => updateFormField('amount', event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="channel-expires">有效期至</Label>
              <Input
                id="channel-expires"
                type="date"
                value={form.expiresAt}
                onChange={event => updateFormField('expiresAt', event.target.value)}
              />
            </div>
          </div>

          {checkState === 'pending' && (
            <div className="text-xs text-[var(--sw-muted-text)]" data-testid="channel-check-pending">
              正在执行四维查重…
            </div>
          )}

          {conflict === 'none' && (
            <Alert data-testid="channel-conflict-none">
              <CheckCircle2 size={16} aria-hidden />
              <AlertTitle>无冲突</AlertTitle>
              <AlertDescription>当前四维信息未发现有效占坑记录，可提交报备。</AlertDescription>
            </Alert>
          )}

          {conflict === 'soft' && (
            <Alert data-testid="channel-conflict-soft">
              <AlertTriangle size={16} aria-hidden />
              <AlertTitle>软预警</AlertTitle>
              <AlertDescription>检测到相似客户或同城同产品报备，可核实后继续提交。</AlertDescription>
            </Alert>
          )}

          {conflict === 'hard' && (
            <Alert variant="destructive" data-testid="channel-conflict-hard">
              <ShieldAlert size={16} aria-hidden />
              <AlertTitle>硬冲突</AlertTitle>
              <AlertDescription>四维信息完全重合，当前禁止提交报备。</AlertDescription>
            </Alert>
          )}

          {duplicateNotice && (
            <Alert variant="destructive" data-testid="channel-duplicate-notice">
              <AlertDescription>{duplicateNotice}</AlertDescription>
              <Button variant="outline" size="sm" onClick={() => runCheck(form)}>
                <RefreshCw size={14} aria-hidden />
                重新查重
              </Button>
            </Alert>
          )}

          {formError && (
            <Alert variant="destructive" data-testid="channel-form-error">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </div>
      </DetailDrawer>

      <AlertDialog open={Boolean(rejectTarget)} onOpenChange={open => { if (!open) { setRejectTarget(null); setRejectReason(''); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>驳回渠道报备</AlertDialogTitle>
            <AlertDialogDescription>请填写驳回原因，驳回后渠道方可根据原因修改重报。</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1 py-2">
            <Label htmlFor="channel-reject-reason">驳回原因</Label>
            <Input
              id="channel-reject-reason"
              value={rejectReason}
              placeholder="请输入驳回原因（必填）"
              onChange={event => setRejectReason(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { setRejectTarget(null); setRejectReason(''); }}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={!rejectReason.trim() || Boolean(busyRowId)}
              onClick={event => {
                event.preventDefault();
                void handleConfirmReject();
              }}
            >
              确认驳回
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
