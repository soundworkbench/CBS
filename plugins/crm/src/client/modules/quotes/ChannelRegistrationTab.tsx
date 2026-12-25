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
  CellText,
  Combobox,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import { Check, RefreshCw, X } from 'lucide-react';
import {
  approveChannelRegistration,
  checkChannelRegistration,
  isBlockedConflictError,
  isDuplicateConflictError,
  isForbiddenError,
  isUnauthorizedError,
  isValidationError,
  listChannelRegistrations,
  listQuoteProducts,
  rejectChannelRegistration,
  submitChannelRegistration,
  type ChannelConflictLevel,
  type ChannelRegistrationRecord,
  type QuoteProduct,
} from './api';
import { COUNTRY_OPTIONS, getCitiesForProvince, PROVINCE_OPTIONS } from './geography';
import {
  CHANNEL_STATUS_LABELS,
  CHANNEL_STATUS_TONES,
  defaultExpiryDate,
  formatDateShort,
  toEndOfDayIso,
} from './labels';

export interface ChannelRegistrationTabProps {
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onAllowedActionsChange: (actions: string[]) => void;
  onAuthError: (error: unknown) => void;
}

export function ChannelRegistrationTab({
  createOpen,
  onCreateOpenChange,
  onAllowedActionsChange,
  onAuthError,
}: ChannelRegistrationTabProps) {
  const mountedRef = useRef(true);
  const checkSeqRef = useRef(0);

  const [rows, setRows] = useState<ChannelRegistrationRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [allowedActions, setAllowedActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [products, setProducts] = useState<QuoteProduct[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [countryCode, setCountryCode] = useState('CN');
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [productCode, setProductCode] = useState('');
  const [amount, setAmount] = useState('');
  const [expiresAt, setExpiresAt] = useState(() => defaultExpiryDate(90));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const [conflictLevel, setConflictLevel] = useState<ChannelConflictLevel | null>(null);
  const [checkingConflict, setCheckingConflict] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorText(null);
    listChannelRegistrations({ page: 1, pageSize: 50 }, controller.signal)
      .then(res => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setRows(res.rows ?? []);
        setTotal(res.total ?? 0);
        const actions = res.allowedActions ?? [];
        setAllowedActions(actions);
        onAllowedActionsChange(actions);
        setLoading(false);
      })
      .catch(error => {
        if (!mountedRef.current || controller.signal.aborted) return;
        if (isUnauthorizedError(error) || isForbiddenError(error)) {
          setRows([]);
          setTotal(0);
          setAllowedActions([]);
          onAllowedActionsChange([]);
          onAuthError(error);
          return;
        }
        setErrorText(error instanceof Error ? error.message : '渠道报备列表加载失败');
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, onAllowedActionsChange, onAuthError]);

  useEffect(() => {
    if (!createOpen) return;
    const controller = new AbortController();
    listQuoteProducts({}, controller.signal)
      .then(res => {
        if (!mountedRef.current || controller.signal.aborted) return;
        setProducts(res.rows ?? []);
      })
      .catch(() => {
        // Product list remains empty if unavailable.
      });
    return () => controller.abort();
  }, [createOpen]);

  const clearConflictState = useCallback(() => {
    checkSeqRef.current += 1;
    setConflictLevel(null);
    setCheckingConflict(false);
    setFormError(null);
  }, []);

  const runConflictCheck = useCallback(
    (
      nextCustomer: string,
      nextCountry: string,
      nextProvince: string,
      nextCity: string,
      nextProduct: string,
      nextAmount: string,
      nextExpiresAt: string,
    ) => {
      if (!nextCustomer.trim() || !nextCountry || !nextProvince || !nextCity || !nextProduct) {
        return;
      }
      const seq = ++checkSeqRef.current;
      setCheckingConflict(true);
      setConflictLevel(null);
      const validAmount = /^\d+(?:\.\d{1,2})?$/.test(nextAmount.trim()) && Number(nextAmount) > 0
        ? nextAmount.trim()
        : '1';
      checkChannelRegistration({
        customerName: nextCustomer.trim(),
        countryCode: nextCountry,
        province: nextProvince,
        city: nextCity,
        productCode: nextProduct,
        amount: validAmount,
        expiresAt: toEndOfDayIso(nextExpiresAt || defaultExpiryDate(90)),
      })
        .then(res => {
          if (!mountedRef.current || seq !== checkSeqRef.current) return;
          setConflictLevel(res.conflict);
          setCheckingConflict(false);
        })
        .catch(error => {
          if (!mountedRef.current || seq !== checkSeqRef.current) return;
          if (isUnauthorizedError(error) || isForbiddenError(error)) {
            onAuthError(error);
            return;
          }
          setCheckingConflict(false);
          if (isValidationError(error)) {
            setFieldErrors(prev => ({ ...prev, city: '省市或产品字段校验未通过，请重新选择' }));
          }
        });
    },
    [onAuthError],
  );

  useEffect(() => {
    if (!createOpen) return;
    if (customerName.trim() && countryCode && province && city && productCode) {
      runConflictCheck(customerName, countryCode, province, city, productCode, amount, expiresAt);
    }
  }, [createOpen, customerName, countryCode, province, city, productCode, runConflictCheck]);

  const cityOptions = useMemo(() => getCitiesForProvince(province), [province]);
  const productOptions = useMemo(
    () =>
      products.map(p => ({
        value: p.productCode,
        label: p.model ? `${p.name} (${p.model})` : `${p.name} (${p.productCode})`,
      })),
    [products],
  );

  const activeRecord = useMemo(
    () => rows.find(item => item.id === activeId) ?? null,
    [rows, activeId],
  );

  const handleSubmitForm = async () => {
    const errors: Record<string, string> = {};
    if (!customerName.trim()) errors.customerName = '请填写客户全称';
    if (!countryCode) errors.countryCode = '请选择国家';
    if (!province) errors.province = '请选择省份';
    if (!city) errors.city = '请选择城市';
    if (!productCode) errors.productCode = '请选择产品/型号';
    if (!amount.trim() || Number(amount) <= 0) errors.amount = '请填写有效的预计金额';
    if (!expiresAt) errors.expiresAt = '请选择有效截止日期';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    if (conflictLevel === 'hard') return;

    setBusyAction('submit');
    setFormError(null);
    try {
      const created = await submitChannelRegistration({
        customerName: customerName.trim(),
        countryCode,
        province,
        city,
        productCode,
        amount: amount.trim(),
        expiresAt: toEndOfDayIso(expiresAt),
      });
      if (!mountedRef.current) return;
      setNotice(`已提交渠道报备（单号 #${created.id}）`);
      onCreateOpenChange(false);
      setCustomerName('');
      setProvince('');
      setCity('');
      setProductCode('');
      setAmount('');
      clearConflictState();
      setReloadTick(t => t + 1);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isDuplicateConflictError(error)) {
        setConflictLevel('hard');
        setFormError('提交时检测到重复报备冲突，已保留当前表单，请重新查重核实后再提交。');
        return;
      }
      if (isValidationError(error)) {
        setFormError('字段校验未通过（可能存在省市或产品歧义），请核对并重新选择。');
        return;
      }
      setFormError(error instanceof Error ? error.message : '提交报备失败，请稍后重试。');
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleApprove = async (record: ChannelRegistrationRecord) => {
    setBusyAction('approve');
    setDrawerError(null);
    try {
      await approveChannelRegistration(record.id);
      if (!mountedRef.current) return;
      setNotice(`已批准渠道报备 #${record.id}`);
      setReloadTick(t => t + 1);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isDuplicateConflictError(error)) {
        setDrawerError('批准时检测到重复报备冲突，请重新查重核实后再决定。');
      } else if (isBlockedConflictError(error)) {
        setDrawerError('该报备状态已变更，当前不可批准，已刷新列表。');
        setReloadTick(t => t + 1);
      } else {
        setDrawerError(error instanceof Error ? error.message : '批准失败，请稍后重试。');
      }
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!activeRecord) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('请填写驳回原因');
      return;
    }
    setBusyAction('reject');
    setRejectError(null);
    try {
      await rejectChannelRegistration(activeRecord.id, trimmed);
      if (!mountedRef.current) return;
      setRejectDialogOpen(false);
      setRejectReason('');
      setNotice(`已驳回渠道报备 #${activeRecord.id}`);
      setReloadTick(t => t + 1);
    } catch (error) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      setRejectError(error instanceof Error ? error.message : '驳回失败，请稍后重试。');
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleResubmitFromRejected = (record: ChannelRegistrationRecord) => {
    setCustomerName(record.customerName ?? '');
    setCountryCode(record.countryCode ?? 'CN');
    setProvince(record.province ?? '');
    setCity(record.city ?? '');
    setProductCode(record.productCode ?? '');
    setAmount(record.amount ?? '');
    setExpiresAt(defaultExpiryDate(90));
    clearConflictState();
    setActiveId(null);
    onCreateOpenChange(true);
  };

  const columns = useMemo<CollectionColumnOption<ChannelRegistrationRecord>[]>(
    () => [
      {
        key: 'customerName',
        label: '客户全称',
        primary: true,
        render: item => (item.customerName ? <CellText>{item.customerName}</CellText> : <CellCode>#{item.id}</CellCode>),
      },
      {
        key: 'region',
        label: '国家 / 省市',
        render: item =>
          item.province || item.city ? (
            <CellText>{[item.countryCode, item.province, item.city].filter(Boolean).join(' / ')}</CellText>
          ) : (
            <CellEmpty />
          ),
      },
      {
        key: 'productCode',
        label: '产品 / 型号',
        render: item => (item.productCode ? <CellCode>{item.productCode}</CellCode> : <CellEmpty />),
      },
      {
        key: 'amount',
        label: '预计金额',
        align: 'right',
        render: item => (item.amount ? <span className="sw-crm-quotes-num">{item.amount}</span> : <CellEmpty />),
      },
      {
        key: 'status',
        label: '状态',
        render: item => (
          <StatusPill tone={CHANNEL_STATUS_TONES[item.status]}>
            {CHANNEL_STATUS_LABELS[item.status]}
          </StatusPill>
        ),
      },
      {
        key: 'expiresAt',
        label: '保护期',
        render: item =>
          item.startsAt || item.expiresAt ? (
            <span className="sw-crm-quotes-num">
              {item.startsAt ? `${formatDateShort(item.startsAt)} ~ ${formatDateShort(item.expiresAt)}` : formatDateShort(item.expiresAt)}
            </span>
          ) : (
            <CellEmpty />
          ),
      },
    ],
    [],
  );

  const canSubmit = allowedActions.includes('submit');

  return (
    <div className="sw-crm-quotes-shell">
      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {createOpen && canSubmit && (
        <section className="sw-crm-quotes-card" aria-label="国内渠道报备表单">
          <div className="sw-crm-quotes-actions" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <strong>新建国内渠道报备</strong>
            <Button variant="ghost" size="sm" onClick={() => onCreateOpenChange(false)}>
              关闭表单
            </Button>
          </div>

          {formError && (
            <Alert variant="destructive" style={{ marginBottom: 12 }}>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {conflictLevel === 'hard' && (
            <Alert variant="destructive" style={{ marginBottom: 12 }} data-testid="channel-conflict-hard">
              <AlertTitle>硬冲突 · 禁止提交</AlertTitle>
              <AlertDescription>
                当前客户、国家、城市与产品组合已存在有效报备，禁止重复提交。
              </AlertDescription>
            </Alert>
          )}

          {conflictLevel === 'soft' && (
            <Alert style={{ marginBottom: 12 }} data-testid="channel-conflict-soft">
              <AlertTitle>软预警</AlertTitle>
              <AlertDescription>
                检测到相似客户或同城同产品报备，请核实后可继续提交。
              </AlertDescription>
            </Alert>
          )}

          {conflictLevel === 'none' && (
            <Alert style={{ marginBottom: 12 }} data-testid="channel-conflict-none">
              <AlertDescription>四维查重通过，未发现冲突。</AlertDescription>
            </Alert>
          )}

          <div className="sw-crm-quotes-channel-form">
            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-customer-name">客户全称</Label>
              <Input
                id="channel-customer-name"
                value={customerName}
                placeholder="请输入客户完整名称"
                onChange={e => {
                  setCustomerName(e.target.value);
                  setFieldErrors(prev => ({ ...prev, customerName: '' }));
                  clearConflictState();
                }}
              />
              {fieldErrors.customerName && <span className="sw-crm-quotes-field-error">{fieldErrors.customerName}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-country">国家</Label>
              <Select
                id="channel-country"
                label="国家"
                value={countryCode}
                options={COUNTRY_OPTIONS}
                onValueChange={next => {
                  setCountryCode(next);
                  setFieldErrors(prev => ({ ...prev, countryCode: '' }));
                  clearConflictState();
                }}
              />
              {fieldErrors.countryCode && <span className="sw-crm-quotes-field-error">{fieldErrors.countryCode}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-province">省份</Label>
              <Combobox
                id="channel-province"
                label="省份"
                value={province}
                options={PROVINCE_OPTIONS}
                placeholder="请选择省份"
                onValueChange={next => {
                  setProvince(next);
                  setCity('');
                  setFieldErrors(prev => ({ ...prev, province: '', city: '' }));
                  clearConflictState();
                }}
              />
              {fieldErrors.province && <span className="sw-crm-quotes-field-error">{fieldErrors.province}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-city">城市</Label>
              <Combobox
                id="channel-city"
                label="城市"
                value={city}
                options={cityOptions}
                disabled={!province}
                placeholder={province ? '请选择城市' : '请先选择省份'}
                onValueChange={next => {
                  setCity(next);
                  setFieldErrors(prev => ({ ...prev, city: '' }));
                  clearConflictState();
                }}
              />
              {fieldErrors.city && <span className="sw-crm-quotes-field-error">{fieldErrors.city}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-product">产品 / 型号</Label>
              <Combobox
                id="channel-product"
                label="产品型号"
                value={productCode}
                options={productOptions}
                placeholder="请选择产品主档型号"
                onValueChange={next => {
                  setProductCode(next);
                  setFieldErrors(prev => ({ ...prev, productCode: '' }));
                  clearConflictState();
                }}
              />
              {fieldErrors.productCode && <span className="sw-crm-quotes-field-error">{fieldErrors.productCode}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-amount">预计金额</Label>
              <Input
                id="channel-amount"
                type="number"
                value={amount}
                placeholder="请输入预计金额"
                onChange={e => {
                  setAmount(e.target.value);
                  setFieldErrors(prev => ({ ...prev, amount: '' }));
                }}
              />
              {fieldErrors.amount && <span className="sw-crm-quotes-field-error">{fieldErrors.amount}</span>}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-expires">有效期至</Label>
              <Input
                id="channel-expires"
                type="date"
                value={expiresAt}
                onChange={e => {
                  setExpiresAt(e.target.value);
                  setFieldErrors(prev => ({ ...prev, expiresAt: '' }));
                }}
              />
              {fieldErrors.expiresAt && <span className="sw-crm-quotes-field-error">{fieldErrors.expiresAt}</span>}
            </div>
          </div>

          <div className="sw-crm-quotes-actions" style={{ marginTop: 14 }}>
            <Button
              variant="outline"
              size="sm"
              disabled={checkingConflict || !customerName.trim() || !province || !city || !productCode}
              onClick={() => runConflictCheck(customerName, countryCode, province, city, productCode, amount, expiresAt)}
            >
              <RefreshCw size={14} aria-hidden />
              {checkingConflict ? '查重中…' : '重新查重'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busyAction === 'submit' || checkingConflict || conflictLevel === 'hard'}
              onClick={() => void handleSubmitForm()}
            >
              {busyAction === 'submit' ? '提交中…' : '提交报备'}
            </Button>
          </div>
        </section>
      )}

      <div className="sw-crm-quotes-table-wrap">
        <CollectionView
          label="国内渠道报备列表"
          items={rows}
          getItemId={item => item.id}
          columns={columns}
          loading={loading}
          error={errorText}
          onRetry={() => setReloadTick(t => t + 1)}
          totalCount={total}
          exportable={false}
          activeId={activeId}
          onActiveIdChange={id => {
            setDrawerError(null);
            setActiveId(id);
          }}
          emptyTitle="暂无国内渠道报备"
          emptyDescription="提交报备后将在此展示待审、已批准、已驳回及已到期记录。"
        />
      </div>

      <DetailDrawer
        open={Boolean(activeRecord)}
        onOpenChange={open => {
          if (!open) setActiveId(null);
        }}
        size="md"
        title={activeRecord?.customerName ?? (activeRecord ? `渠道报备 #${activeRecord.id}` : '渠道报备详情')}
        status={
          activeRecord ? (
            <StatusPill tone={CHANNEL_STATUS_TONES[activeRecord.status]}>
              {CHANNEL_STATUS_LABELS[activeRecord.status]}
            </StatusPill>
          ) : undefined
        }
        footer={
          activeRecord ? (
            <div className="sw-crm-quotes-actions">
              {activeRecord.allowedActions.includes('approve') && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleApprove(activeRecord)}
                >
                  <Check size={14} aria-hidden />
                  批准报备
                </Button>
              )}
              {activeRecord.allowedActions.includes('reject') && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyAction !== null}
                  onClick={() => {
                    setRejectError(null);
                    setRejectReason('');
                    setRejectDialogOpen(true);
                  }}
                >
                  <X size={14} aria-hidden />
                  驳回报备
                </Button>
              )}
              {activeRecord.status === 'rejected' && canSubmit && (
                <Button variant="outline" size="sm" onClick={() => handleResubmitFromRejected(activeRecord)}>
                  修改重报
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {activeRecord && (
          <div className="sw-crm-quotes-drawer-body">
            {drawerError && (
              <Alert variant="destructive">
                <AlertDescription>{drawerError}</AlertDescription>
              </Alert>
            )}
            {activeRecord.reason && (
              <Alert variant="destructive">
                <AlertDescription>驳回原因：{activeRecord.reason}</AlertDescription>
              </Alert>
            )}
            <div className="sw-crm-quotes-kv-grid">
              {activeRecord.customerName && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">客户全称</span>
                  <CellText>{activeRecord.customerName}</CellText>
                </div>
              )}
              {(activeRecord.province || activeRecord.city) && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">省市</span>
                  <CellText>{[activeRecord.countryCode, activeRecord.province, activeRecord.city].filter(Boolean).join(' / ')}</CellText>
                </div>
              )}
              {activeRecord.productCode && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">产品 / 型号</span>
                  <CellCode>{activeRecord.productCode}</CellCode>
                </div>
              )}
              {activeRecord.amount && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">预计金额</span>
                  <span className="sw-crm-quotes-num">{activeRecord.amount}</span>
                </div>
              )}
              {activeRecord.startsAt && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">保护期起</span>
                  <span className="sw-crm-quotes-num">{formatDateShort(activeRecord.startsAt)}</span>
                </div>
              )}
              {activeRecord.expiresAt && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">保护期止</span>
                  <span className="sw-crm-quotes-num">{formatDateShort(activeRecord.expiresAt)}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </DetailDrawer>

      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>驳回渠道报备</DialogTitle>
            <DialogDescription>请填写驳回原因，渠道方将据此修改重报。</DialogDescription>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="channel-reject-reason">驳回原因</Label>
            <Textarea
              id="channel-reject-reason"
              value={rejectReason}
              placeholder="请输入驳回原因"
              onChange={e => {
                setRejectReason(e.target.value);
                setRejectError(null);
              }}
            />
            {rejectError && <span className="sw-crm-quotes-field-error">{rejectError}</span>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectDialogOpen(false)}>取消</Button>
            <Button variant="destructive" disabled={busyAction === 'reject'} onClick={() => void handleConfirmReject()}>
              确认驳回
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
