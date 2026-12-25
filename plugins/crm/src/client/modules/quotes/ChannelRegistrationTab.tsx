import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CellCode,
  CellEmpty,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  Textarea,
  WorkbenchError,
} from '@soundworkbench/workbench-kit/patterns';
import { Check, Plus, RefreshCw, X } from 'lucide-react';
import {
  approveChannelRegistration,
  checkChannelRegistration,
  fetchChannelDetail,
  isQuotesConflict,
  isQuotesForbidden,
  isQuotesUnauthorized,
  isQuotesValidationError,
  rejectChannelRegistration,
  submitChannelRegistration,
} from './api';
import {
  COUNTRY_OPTIONS,
  getCityOptions,
  normalizeCityValue,
  normalizeProvinceValue,
  PROVINCE_OPTIONS,
} from './geography-options';
import {
  CHANNEL_STATUS_LABELS,
  CHANNEL_STATUS_TONES,
  defaultExpiryDate,
  formatShortDate,
  toIsoExpiry,
} from './helpers';
import type {
  ChannelRegistrationInput,
  ChannelRegistrationRecord,
  ConflictLevel,
  QuoteProduct,
} from './types';

export interface ChannelRegistrationTabProps {
  rows: readonly ChannelRegistrationRecord[];
  total: number;
  loading: boolean;
  error: string | null;
  listAllowedActions: readonly string[];
  products: readonly QuoteProduct[];
  readOnly: boolean;
  onRetry(): void;
  onRefresh(): void;
  onUnauthorized(): void;
  onForbidden(message: string): void;
}

interface ChannelFormState {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

function createInitialForm(products: readonly QuoteProduct[]): ChannelFormState {
  return {
    customerName: '',
    countryCode: 'CN',
    province: '浙江',
    city: '杭州',
    productCode: products[0]?.productCode ?? '',
    amount: '',
    expiresAt: defaultExpiryDate(90),
  };
}

export function ChannelRegistrationTab({
  rows,
  total,
  loading,
  error,
  listAllowedActions,
  products,
  readOnly,
  onRetry,
  onRefresh,
  onUnauthorized,
  onForbidden,
}: ChannelRegistrationTabProps) {
  const canCreate = !readOnly && listAllowedActions.includes('submit');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'create' | 'detail'>('detail');
  const [selectedRecord, setSelectedRecord] = useState<ChannelRegistrationRecord | null>(null);
  const [form, setForm] = useState<ChannelFormState>(() => createInitialForm(products));
  const [dirty, setDirty] = useState(false);

  const [conflict, setConflict] = useState<ConflictLevel | null>(null);
  const [checkStatus, setCheckStatus] = useState<'idle' | 'checking' | 'done' | 'error'>('idle');
  const [checkError, setCheckError] = useState<string | null>(null);
  const checkSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [duplicatePrompt, setDuplicatePrompt] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<ChannelRegistrationRecord | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const cancelPendingDetail = useCallback(() => {
    detailSeqRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
  }, []);

  useEffect(() => () => cancelPendingDetail(), [cancelPendingDetail]);

  const cityOptions = useMemo(() => getCityOptions(form.province), [form.province]);
  const productOptions = useMemo(
    () =>
      products.map(item => ({
        value: item.productCode,
        label: `${item.name}（${item.model ?? item.productCode}）`,
      })),
    [products],
  );

  useEffect(() => {
    if (!form.productCode && products.length > 0) {
      setForm(prev =>
        prev.productCode ? prev : { ...prev, productCode: products[0].productCode },
      );
    }
  }, [form.productCode, products]);

  const isFourDimensionsComplete = Boolean(
    form.customerName.trim() &&
      form.countryCode.trim() &&
      form.province.trim() &&
      form.city.trim() &&
      form.productCode.trim(),
  );

  const buildInput = useCallback((): ChannelRegistrationInput | null => {
    if (!isFourDimensionsComplete) return null;
    if (!form.amount.trim() || !form.expiresAt.trim()) return null;
    return {
      customerName: form.customerName.trim(),
      countryCode: form.countryCode.trim(),
      province: form.province.trim(),
      city: form.city.trim(),
      productCode: form.productCode.trim(),
      amount: form.amount.trim(),
      expiresAt: toIsoExpiry(form.expiresAt),
    };
  }, [isFourDimensionsComplete, form]);

  const runDedupCheck = useCallback(
    (input: ChannelRegistrationInput) => {
      const seq = ++checkSeqRef.current;
      const controller = new AbortController();
      setCheckStatus('checking');
      setCheckError(null);

      checkChannelRegistration(input, controller.signal)
        .then(res => {
          if (seq !== checkSeqRef.current || controller.signal.aborted) return;
          setConflict(res.conflict);
          setCheckStatus('done');
          setDuplicatePrompt(false);
        })
        .catch(err => {
          if (seq !== checkSeqRef.current || controller.signal.aborted) return;
          if ((err as { name?: string })?.name === 'AbortError') return;
          if (isQuotesUnauthorized(err)) {
            onUnauthorized();
            return;
          }
          if (isQuotesForbidden(err)) {
            onForbidden(err.message);
            return;
          }
          setConflict(null);
          setCheckStatus('error');
          if (isQuotesValidationError(err)) {
            setFieldErrors(err.fields ?? { city: '请核对省市选择或字段格式后重试' });
            setCheckError('地理信息或录入字段存在歧义，请重新选择省市并核对');
          } else {
            setCheckError(err instanceof Error ? err.message : '查重服务暂不可用，请稍后重试');
          }
        });

      return () => controller.abort();
    },
    [onUnauthorized, onForbidden],
  );

  // Auto-run dedup check whenever all 4 dimensions + valid amount/expiry are filled in create mode.
  useEffect(() => {
    if (!drawerOpen || drawerMode !== 'create') return;
    const input = buildInput();
    if (!input) {
      checkSeqRef.current += 1;
      setConflict(null);
      setCheckStatus('idle');
      setCheckError(null);
      return;
    }
    return runDedupCheck(input);
  }, [
    drawerOpen,
    drawerMode,
    form.customerName,
    form.countryCode,
    form.province,
    form.city,
    form.productCode,
    form.amount,
    form.expiresAt,
    buildInput,
    runDedupCheck,
  ]);

  const updateDimension = useCallback((patch: Partial<ChannelFormState>) => {
    // Any change to the 4 dimensions immediately clears stale conflict hints.
    checkSeqRef.current += 1;
    setConflict(null);
    setCheckStatus('idle');
    setCheckError(null);
    setDuplicatePrompt(false);
    setActionError(null);
    setActionNotice(null);
    setFieldErrors({});
    setDirty(true);
    setForm(prev => ({ ...prev, ...patch }));
  }, []);

  const openCreate = useCallback(
    (seed?: ChannelRegistrationRecord) => {
      if (!canCreate) return;
      cancelPendingDetail();
      checkSeqRef.current += 1;
      setConflict(null);
      setCheckStatus('idle');
      setCheckError(null);
      setActionError(null);
      setActionNotice(null);
      setFieldErrors({});
      setDuplicatePrompt(false);
      setDirty(false);
      setDrawerMode('create');
      if (seed) {
        const prov = normalizeProvinceValue(seed.province ?? '浙江');
        const city = normalizeCityValue(prov, seed.city ?? getCityOptions(prov)[0]?.value ?? '');
        setForm({
          customerName: seed.customerName ?? '',
          countryCode: seed.countryCode ?? 'CN',
          province: prov,
          city,
          productCode: seed.productCode ?? products[0]?.productCode ?? '',
          amount: seed.amount ?? '',
          expiresAt: seed.expiresAt ? formatShortDate(seed.expiresAt) : defaultExpiryDate(90),
        });
      } else {
        setForm(createInitialForm(products));
      }
      setSelectedRecord(seed ?? null);
      setDrawerOpen(true);
    },
    [canCreate, cancelPendingDetail, products],
  );

  const openDetail = useCallback(
    async (record: ChannelRegistrationRecord) => {
      cancelPendingDetail();
      const seq = detailSeqRef.current;
      const controller = new AbortController();
      detailAbortRef.current = controller;
      setDrawerMode('detail');
      setSelectedRecord(record);
      setActionError(null);
      setActionNotice(null);
      setDuplicatePrompt(false);
      setDirty(false);
      setDrawerOpen(true);
      try {
        const fresh = await fetchChannelDetail(record.id, controller.signal);
        if (seq !== detailSeqRef.current || controller.signal.aborted) return;
        setSelectedRecord(fresh);
      } catch (err) {
        if (seq !== detailSeqRef.current || controller.signal.aborted) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (isQuotesUnauthorized(err)) onUnauthorized();
        else if (isQuotesForbidden(err)) onForbidden(err.message);
      }
    },
    [cancelPendingDetail, onUnauthorized, onForbidden],
  );

  const handleSubmit = useCallback(async () => {
    const input = buildInput();
    if (!input) {
      setActionError('请完整填写客户全称、国家、省市、产品型号、预计金额与有效期');
      return;
    }
    if (conflict === 'hard') {
      setActionError('四维重合存在硬冲突，禁止提交报备');
      return;
    }
    setBusyAction('submit');
    setActionError(null);
    setActionNotice(null);
    setFieldErrors({});
    try {
      const created = await submitChannelRegistration(input);
      setSelectedRecord(created);
      setDrawerMode('detail');
      setDirty(false);
      setDuplicatePrompt(false);
      setActionNotice('渠道报备已提交，等待渠道主管审批');
      onRefresh();
    } catch (err) {
      if (isQuotesUnauthorized(err)) {
        onUnauthorized();
        return;
      }
      if (isQuotesForbidden(err)) {
        onForbidden(err.message);
        return;
      }
      if (isQuotesConflict(err, 'DUPLICATE')) {
        // Preserve form and prompt user to re-check; never blindly retry.
        setDuplicatePrompt(true);
        setConflict('hard');
        setActionError('提交时检测到重复报备冲突，已保留当前表单，请重新查重后再操作');
        return;
      }
      if (isQuotesValidationError(err)) {
        setFieldErrors(err.fields ?? { city: '请核对省市选择或字段格式后重新提交' });
        setActionError(err.message);
        return;
      }
      setActionError(err instanceof Error ? err.message : '报备提交失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  }, [buildInput, conflict, onRefresh, onUnauthorized, onForbidden]);

  const handleApprove = useCallback(async () => {
    if (!selectedRecord) return;
    const targetId = selectedRecord.id;
    cancelPendingDetail();
    setBusyAction('approve');
    setActionError(null);
    setActionNotice(null);
    try {
      const approved = await approveChannelRegistration({ id: targetId });
      setSelectedRecord(prev => (prev && prev.id === approved.id ? approved : prev));
      setDuplicatePrompt(false);
      setActionNotice(
        `已批准报备，保护期：${formatShortDate(approved.startsAt)} 至 ${formatShortDate(approved.expiresAt)}`,
      );
      onRefresh();
    } catch (err) {
      if (isQuotesUnauthorized(err)) {
        onUnauthorized();
        return;
      }
      if (isQuotesForbidden(err)) {
        onForbidden(err.message);
        return;
      }
      if (isQuotesConflict(err, 'DUPLICATE')) {
        setDuplicatePrompt(true);
        setActionError('批准时存在重复报备冲突，请重新查重核对后再决定');
        return;
      }
      setActionError(err instanceof Error ? err.message : '批准操作失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  }, [selectedRecord, cancelPendingDetail, onRefresh, onUnauthorized, onForbidden]);

  const handleConfirmReject = useCallback(async () => {
    if (!rejectTarget) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('驳回原因不能为空');
      return;
    }
    const targetId = rejectTarget.id;
    cancelPendingDetail();
    setBusyAction('reject');
    setRejectError(null);
    setActionError(null);
    try {
      const rejected = await rejectChannelRegistration({
        id: targetId,
        reason: trimmed,
      });
      setSelectedRecord(prev => (prev && prev.id === rejected.id ? rejected : prev));
      setRejectTarget(null);
      setRejectReason('');
      setActionNotice(`已驳回报备：${rejected.reason ?? trimmed}`);
      onRefresh();
    } catch (err) {
      if (isQuotesUnauthorized(err)) {
        onUnauthorized();
        return;
      }
      if (isQuotesForbidden(err)) {
        onForbidden(err.message);
        return;
      }
      setActionError(err instanceof Error ? err.message : '驳回操作失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  }, [rejectTarget, rejectReason, cancelPendingDetail, onRefresh, onUnauthorized, onForbidden]);

  const columns = useMemo<CollectionColumnOption<ChannelRegistrationRecord>[]>(() => {
    const base: CollectionColumnOption<ChannelRegistrationRecord>[] = [
      {
        key: 'id',
        label: '报备编号',
        primary: true,
        render: item => <CellCode className="sw-crm-quotes-code">{`CH-${item.id}`}</CellCode>,
      },
    ];
    if (!readOnly) {
      base.push(
        {
          key: 'customerName',
          label: '客户全称',
          render: item => (item.customerName ? <span>{item.customerName}</span> : <CellEmpty />),
        },
        {
          key: 'region',
          label: '省 / 市',
          render: item =>
            item.province || item.city ? (
              <span>{[item.province, item.city].filter(Boolean).join(' / ')}</span>
            ) : (
              <CellEmpty />
            ),
        },
        {
          key: 'productCode',
          label: '产品 / 型号',
          render: item =>
            item.productCode ? (
              <CellCode className="sw-crm-quotes-code">{item.productCode}</CellCode>
            ) : (
              <CellEmpty />
            ),
        },
        {
          key: 'amount',
          label: '预计金额',
          align: 'right',
          render: item =>
            item.amount ? <span className="sw-crm-quotes-num">{item.amount}</span> : <CellEmpty />,
        },
      );
    }
    base.push(
      {
        key: 'status',
        label: '报备状态',
        render: item => (
          <StatusPill tone={CHANNEL_STATUS_TONES[item.status]}>
            {CHANNEL_STATUS_LABELS[item.status]}
          </StatusPill>
        ),
      },
      {
        key: 'period',
        label: '保护期 / 有效期',
        render: item => {
          if (item.status === 'approved' && item.startsAt && item.expiresAt) {
            return (
              <span className="sw-crm-quotes-num">
                {formatShortDate(item.startsAt)} ~ {formatShortDate(item.expiresAt)}
              </span>
            );
          }
          if (item.expiresAt) {
            return <span className="sw-crm-quotes-num">{formatShortDate(item.expiresAt)}</span>;
          }
          return <CellEmpty />;
        },
      },
    );
    return base;
  }, [readOnly]);

  const canApproveSelected =
    !readOnly &&
    selectedRecord?.status === 'pending' &&
    selectedRecord.allowedActions.includes('approve');
  const canRejectSelected =
    !readOnly &&
    selectedRecord?.status === 'pending' &&
    selectedRecord.allowedActions.includes('reject');
  const canResubmitSelected =
    !readOnly && selectedRecord?.status === 'rejected' && canCreate;

  if (error) {
    return <WorkbenchError message={error} retryLabel="重试" onRetry={onRetry} />;
  }

  return (
    <div className="sw-crm-quotes-table-wrap" data-testid="channel-registration-tab">
      <CollectionView
        key={readOnly ? 'channel-ro' : 'channel-rw'}
        label="国内渠道报备列表"
        items={rows}
        getItemId={item => item.id}
        totalCount={total}
        loading={loading}
        loadingMessage="正在加载渠道报备…"
        columns={columns}
        searchable
        searchPlaceholder="搜索客户、省市或产品型号"
        exportable={false}
        activeId={drawerOpen && drawerMode === 'detail' ? selectedRecord?.id ?? null : null}
        onActiveIdChange={id => {
          if (!id) {
            cancelPendingDetail();
            setDrawerOpen(false);
            return;
          }
          const found = rows.find(item => item.id === id);
          if (found) void openDetail(found);
        }}
        emptyTitle="暂无渠道报备记录"
        emptyDescription={
          canCreate ? '点击新建渠道报备，填齐四维信息后将自动查重。' : '当前权限范围内暂无报备记录。'
        }
        actions={
          canCreate ? (
            <Button variant="default" size="sm" onClick={() => openCreate()}>
              <Plus size={14} aria-hidden />
              新建渠道报备
            </Button>
          ) : undefined
        }
      />

      <DetailDrawer
        open={drawerOpen}
        onOpenChange={open => {
          if (!open) cancelPendingDetail();
          setDrawerOpen(open);
        }}
        size="lg"
        dirty={drawerMode === 'create' && dirty}
        title={drawerMode === 'create' ? '新建国内渠道报备' : '渠道报备详情'}
        code={
          drawerMode === 'detail' && selectedRecord ? `CH-${selectedRecord.id}` : undefined
        }
        status={
          drawerMode === 'detail' && selectedRecord ? (
            <StatusPill tone={CHANNEL_STATUS_TONES[selectedRecord.status]}>
              {CHANNEL_STATUS_LABELS[selectedRecord.status]}
            </StatusPill>
          ) : undefined
        }
      >
        <div className="sw-crm-quotes-channel-form">
          {actionError && (
            <Alert variant="destructive">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          )}
          {actionNotice && (
            <Alert>
              <AlertDescription>{actionNotice}</AlertDescription>
            </Alert>
          )}

          {drawerMode === 'create' ? (
            <>
              {conflict === 'hard' && (
                <Alert variant="destructive" data-testid="channel-conflict-banner">
                  <AlertTitle>硬冲突（禁止提交）</AlertTitle>
                  <AlertDescription>
                    客户名称、国家、城市与产品型号四维完全重合，无法提交重复报备。
                  </AlertDescription>
                </Alert>
              )}
              {conflict === 'soft' && (
                <Alert data-testid="channel-conflict-banner">
                  <AlertTitle>软预警（可继续提交）</AlertTitle>
                  <AlertDescription>
                    存在高度相似客户名或同城同产品报备记录，确认无误后仍可继续提交。
                  </AlertDescription>
                </Alert>
              )}
              {conflict === 'none' && checkStatus === 'done' && (
                <Alert data-testid="channel-conflict-banner">
                  <AlertDescription>四维查重通过，未发现冲突。</AlertDescription>
                </Alert>
              )}
              {checkStatus === 'checking' && (
                <span className="sw-crm-quotes-muted">正在执行四维查重…</span>
              )}
              {checkError && (
                <Alert variant="destructive">
                  <AlertDescription>{checkError}</AlertDescription>
                </Alert>
              )}
              {duplicatePrompt && (
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const input = buildInput();
                      if (input) runDedupCheck(input);
                    }}
                  >
                    <RefreshCw size={14} aria-hidden />
                    重新查重
                  </Button>
                </div>
              )}

              <div className="sw-crm-quotes-form-grid">
                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-customer-input">客户全称</Label>
                  <Input
                    id="channel-customer-input"
                    aria-label="客户全称"
                    value={form.customerName}
                    onChange={event => updateDimension({ customerName: event.target.value })}
                  />
                  {fieldErrors.customerName && (
                    <span className="sw-crm-quotes-field-error">{fieldErrors.customerName}</span>
                  )}
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-country-select">国家</Label>
                  <Select
                    id="channel-country-select"
                    label="国家"
                    value={form.countryCode}
                    options={COUNTRY_OPTIONS}
                    onValueChange={val => updateDimension({ countryCode: val })}
                  />
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-province-select">省份</Label>
                  <Select
                    id="channel-province-select"
                    label="省份"
                    value={form.province}
                    options={PROVINCE_OPTIONS}
                    onValueChange={val => {
                      const nextCities = getCityOptions(val);
                      updateDimension({
                        province: val,
                        city: nextCities[0]?.value ?? '',
                      });
                    }}
                  />
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-city-select">城市</Label>
                  <Select
                    id="channel-city-select"
                    label="城市"
                    value={form.city}
                    options={cityOptions}
                    onValueChange={val => updateDimension({ city: val })}
                  />
                  {fieldErrors.city && (
                    <span className="sw-crm-quotes-field-error">{fieldErrors.city}</span>
                  )}
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-product-select">产品 / 型号</Label>
                  <Select
                    id="channel-product-select"
                    label="产品 / 型号"
                    value={form.productCode}
                    options={productOptions}
                    onValueChange={val => updateDimension({ productCode: val })}
                  />
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-amount-input">预计金额</Label>
                  <Input
                    id="channel-amount-input"
                    aria-label="预计金额"
                    className="sw-crm-quotes-num"
                    value={form.amount}
                    onChange={event => {
                      setDirty(true);
                      setActionError(null);
                      setForm(prev => ({ ...prev, amount: event.target.value }));
                    }}
                  />
                  {fieldErrors.amount && (
                    <span className="sw-crm-quotes-field-error">{fieldErrors.amount}</span>
                  )}
                </div>

                <div className="sw-crm-quotes-field">
                  <Label htmlFor="channel-expiry-input">有效期</Label>
                  <Input
                    id="channel-expiry-input"
                    aria-label="报备有效期"
                    type="date"
                    value={form.expiresAt}
                    onChange={event => {
                      setDirty(true);
                      setActionError(null);
                      setForm(prev => ({ ...prev, expiresAt: event.target.value }));
                    }}
                  />
                </div>
              </div>

              <div className="sw-crm-quotes-channel-actions">
                <Button
                  variant="default"
                  disabled={
                    busyAction === 'submit' ||
                    checkStatus === 'checking' ||
                    conflict === 'hard' ||
                    !buildInput()
                  }
                  onClick={handleSubmit}
                >
                  提交报备
                </Button>
                <Button variant="outline" onClick={() => setDrawerOpen(false)}>
                  取消
                </Button>
              </div>
            </>
          ) : selectedRecord ? (
            <>
              {selectedRecord.status === 'rejected' && selectedRecord.reason && (
                <Alert variant="destructive" data-testid="channel-reject-reason">
                  <AlertTitle>报备已驳回</AlertTitle>
                  <AlertDescription>驳回原因：{selectedRecord.reason}</AlertDescription>
                </Alert>
              )}

              {selectedRecord.status === 'approved' &&
                selectedRecord.startsAt &&
                selectedRecord.expiresAt && (
                  <Alert data-testid="channel-protection-period">
                    <AlertTitle>报备保护期生效中</AlertTitle>
                    <AlertDescription>
                      保护期：{formatShortDate(selectedRecord.startsAt)} 至{' '}
                      {formatShortDate(selectedRecord.expiresAt)}
                    </AlertDescription>
                  </Alert>
                )}

              <div className="sw-crm-quotes-form-grid">
                {selectedRecord.customerName && (
                  <div className="sw-crm-quotes-field">
                    <span className="sw-crm-quotes-muted">客户全称</span>
                    <span>{selectedRecord.customerName}</span>
                  </div>
                )}
                {(selectedRecord.province || selectedRecord.city) && (
                  <div className="sw-crm-quotes-field">
                    <span className="sw-crm-quotes-muted">国家 / 省市</span>
                    <span>
                      {[selectedRecord.countryCode, selectedRecord.province, selectedRecord.city]
                        .filter(Boolean)
                        .join(' / ')}
                    </span>
                  </div>
                )}
                {selectedRecord.productCode && (
                  <div className="sw-crm-quotes-field">
                    <span className="sw-crm-quotes-muted">产品 / 型号</span>
                    <CellCode className="sw-crm-quotes-code">{selectedRecord.productCode}</CellCode>
                  </div>
                )}
                {selectedRecord.amount && (
                  <div className="sw-crm-quotes-field">
                    <span className="sw-crm-quotes-muted">预计金额</span>
                    <span className="sw-crm-quotes-num">{selectedRecord.amount}</span>
                  </div>
                )}
                {selectedRecord.expiresAt && (
                  <div className="sw-crm-quotes-field">
                    <span className="sw-crm-quotes-muted">有效期</span>
                    <span className="sw-crm-quotes-num">
                      {formatShortDate(selectedRecord.expiresAt)}
                    </span>
                  </div>
                )}
              </div>

              <div className="sw-crm-quotes-channel-actions">
                {canApproveSelected && (
                  <Button
                    variant="default"
                    disabled={busyAction !== null}
                    onClick={handleApprove}
                  >
                    <Check size={14} aria-hidden />
                    批准报备
                  </Button>
                )}
                {canRejectSelected && (
                  <Button
                    variant="outline"
                    disabled={busyAction !== null}
                    onClick={() => {
                      if (!selectedRecord) return;
                      setRejectTarget(selectedRecord);
                      setRejectReason('');
                      setRejectError(null);
                    }}
                  >
                    <X size={14} aria-hidden />
                    驳回报备
                  </Button>
                )}
                {canResubmitSelected && (
                  <Button variant="default" onClick={() => openCreate(selectedRecord)}>
                    修改并重新报备
                  </Button>
                )}
              </div>
            </>
          ) : null}
        </div>
      </DetailDrawer>

      <Dialog
        open={rejectTarget !== null}
        onOpenChange={open => {
          if (!open) setRejectTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>驳回渠道报备</DialogTitle>
            <DialogDescription>请填写驳回原因，驳回后提交人可修改并重新报备。</DialogDescription>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="channel-reject-reason-input">驳回原因</Label>
            <Textarea
              id="channel-reject-reason-input"
              aria-label="驳回原因"
              value={rejectReason}
              onChange={event => {
                setRejectReason(event.target.value);
                setRejectError(null);
              }}
            />
            {rejectError && <span className="sw-crm-quotes-field-error">{rejectError}</span>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={busyAction === 'reject' || !rejectReason.trim()}
              onClick={handleConfirmReject}
            >
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
