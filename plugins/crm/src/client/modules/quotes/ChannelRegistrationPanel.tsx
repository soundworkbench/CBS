import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  DetailDrawer,
  Input,
  Label,
  Select,
  StatusPill,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import {
  approveChannelRegistration,
  checkChannelRegistration,
  describeQuoteError,
  getChannelRegistration,
  isConflictCode,
  isForbiddenError,
  isUnauthorizedError,
  isValidationError,
  listChannelRegistrations,
  rejectChannelRegistration,
  submitChannelRegistration,
} from './api';
import {
  CHANNEL_STATUS_META,
  CHINA_PROVINCE_OPTIONS,
  cityOptionsForProvince,
  COUNTRY_OPTIONS,
  defaultExpiryDate,
  formatIsoDate,
  hasAction,
  toEndOfDayIso,
  type ChannelRegistrationRecord,
  type ConflictLevel,
  type QuoteProduct,
} from './types';

export interface ChannelRegistrationPanelProps {
  products: readonly QuoteProduct[];
  readOnly: boolean;
  onUnauthorized: () => void;
  onForbidden: () => void;
}

export function ChannelRegistrationPanel({
  products,
  readOnly,
  onUnauthorized,
  onForbidden,
}: ChannelRegistrationPanelProps) {
  const mountedRef = useRef(true);
  const checkSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      checkSeqRef.current += 1;
      detailSeqRef.current += 1;
    };
  }, []);

  const [rows, setRows] = useState<ChannelRegistrationRecord[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [listAllowedActions, setListAllowedActions] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState<string>('');
  const [countryCode, setCountryCode] = useState<string>('CN');
  const [province, setProvince] = useState<string>('');
  const [city, setCity] = useState<string>('');
  const [productCode, setProductCode] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState<string>(defaultExpiryDate);

  const [conflict, setConflict] = useState<ConflictLevel | null>(null);
  const [checking, setChecking] = useState<boolean>(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formNotice, setFormNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeRecord, setActiveRecord] = useState<ChannelRegistrationRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectReasonError, setRejectReasonError] = useState<string | null>(null);
  const [decisionBusy, setDecisionBusy] = useState<boolean>(false);
  const [drawerNotice, setDrawerNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null);

  const handleApiError = useCallback(
    (error: unknown): boolean => {
      if (isUnauthorizedError(error)) {
        onUnauthorized();
        return true;
      }
      if (isForbiddenError(error)) {
        setRows([]);
        setTotal(0);
        setActiveId(null);
        setActiveRecord(null);
        onForbidden();
        return true;
      }
      return false;
    },
    [onForbidden, onUnauthorized],
  );

  const loadList = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      const res = await listChannelRegistrations({ page: 1, pageSize: 50 });
      if (!mountedRef.current) return;
      setRows(Array.isArray(res.rows) ? res.rows : []);
      setTotal(typeof res.total === 'number' ? res.total : 0);
      setListAllowedActions(Array.isArray(res.allowedActions) ? res.allowedActions : []);
    } catch (error) {
      if (!mountedRef.current) return;
      if (handleApiError(error)) return;
      setListError(describeQuoteError(error));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const canCreate = !readOnly && hasAction(listAllowedActions, 'submit');

  const productOptions = useMemo(
    () =>
      products.map(p => ({
        value: p.productCode,
        label: p.model ? `${p.model} · ${p.name}` : `${p.productCode} · ${p.name}`,
      })),
    [products],
  );

  const cityOptions = useMemo(() => cityOptionsForProvince(province), [province]);

  const runCheck = useCallback(
    async (draft: {
      customerName: string;
      countryCode: string;
      province: string;
      city: string;
      productCode: string;
      amount: string;
      expiresAt: string;
    }) => {
      const trimmedCustomer = draft.customerName.trim();
      const numericAmount = Number(draft.amount);
      if (
        !trimmedCustomer ||
        !draft.countryCode ||
        !draft.province ||
        !draft.city ||
        !draft.productCode ||
        !draft.amount.trim() ||
        !Number.isFinite(numericAmount) ||
        numericAmount <= 0 ||
        !draft.expiresAt
      ) {
        return;
      }
      const seq = ++checkSeqRef.current;
      setChecking(true);
      setCheckError(null);
      try {
        const res = await checkChannelRegistration({
          customerName: trimmedCustomer,
          countryCode: draft.countryCode,
          province: draft.province,
          city: draft.city,
          productCode: draft.productCode,
          amount: draft.amount.trim(),
          expiresAt: toEndOfDayIso(draft.expiresAt),
        });
        if (!mountedRef.current || checkSeqRef.current !== seq) return;
        setConflict(res.conflict);
        setFieldErrors(prev => {
          if (!prev.location) return prev;
          const next = { ...prev };
          delete next.location;
          return next;
        });
      } catch (error) {
        if (!mountedRef.current || checkSeqRef.current !== seq) return;
        if (handleApiError(error)) return;
        if (isValidationError(error)) {
          setFieldErrors(prev => ({
            ...prev,
            location: '省市或产品信息存在歧义，请重新选择后再试',
          }));
        }
        setCheckError(describeQuoteError(error));
      } finally {
        if (mountedRef.current && checkSeqRef.current === seq) {
          setChecking(false);
        }
      }
    },
    [handleApiError],
  );

  const updateDimension = (patch: {
    customerName?: string;
    countryCode?: string;
    province?: string;
    city?: string;
    productCode?: string;
    amount?: string;
    expiresAt?: string;
  }) => {
    const nextCustomer = patch.customerName ?? customerName;
    const nextCountry = patch.countryCode ?? countryCode;
    const nextProvince = patch.province ?? province;
    const nextCity = patch.city !== undefined ? patch.city : patch.province !== undefined ? '' : city;
    const nextProduct = patch.productCode ?? productCode;
    const nextAmount = patch.amount ?? amount;
    const nextExpiresAt = patch.expiresAt ?? expiresAt;

    const dimensionChanged =
      patch.customerName !== undefined ||
      patch.countryCode !== undefined ||
      patch.province !== undefined ||
      patch.city !== undefined ||
      patch.productCode !== undefined;

    if (patch.customerName !== undefined) setCustomerName(nextCustomer);
    if (patch.countryCode !== undefined) setCountryCode(nextCountry);
    if (patch.province !== undefined) {
      setProvince(nextProvince);
      setCity(nextCity);
    } else if (patch.city !== undefined) {
      setCity(nextCity);
    }
    if (patch.productCode !== undefined) setProductCode(nextProduct);
    if (patch.amount !== undefined) setAmount(nextAmount);
    if (patch.expiresAt !== undefined) setExpiresAt(nextExpiresAt);

    setFormNotice(null);
    if (dimensionChanged) {
      checkSeqRef.current += 1;
      setConflict(null);
      setCheckError(null);
      setChecking(false);
    }
    void runCheck({
      customerName: nextCustomer,
      countryCode: nextCountry,
      province: nextProvince,
      city: nextCity,
      productCode: nextProduct,
      amount: nextAmount,
      expiresAt: nextExpiresAt,
    });
  };

  const handleSubmitRegistration = async () => {
    if (!canCreate || submitting || conflict === 'hard') return;
    const errors: Record<string, string> = {};
    if (!customerName.trim()) errors.customerName = '请填写客户全称';
    if (!province) errors.province = '请选择省份';
    if (!city) errors.city = '请选择城市';
    if (!productCode) errors.productCode = '请选择产品/型号';
    const numericAmount = Number(amount);
    if (!amount.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      errors.amount = '请填写有效的预计金额';
    }
    if (!expiresAt) errors.expiresAt = '请选择有效期';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    setFormNotice(null);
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
      setRows(prev => [created, ...prev.filter(item => item.id !== created.id)]);
      setTotal(prev => prev + 1);
      setCustomerName('');
      setProvince('');
      setCity('');
      setProductCode('');
      setAmount('');
      setExpiresAt(defaultExpiryDate());
      setConflict(null);
      setCheckError(null);
      setFieldErrors({});
      setFormNotice({ tone: 'info', message: '渠道报备已提交，等待渠道主管审批' });
    } catch (error) {
      if (!mountedRef.current) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'DUPLICATE')) {
        setConflict('hard');
        setFormNotice({ tone: 'error', message: '已存在重复报备冲突，已保留当前填写，请修改后重新查重' });
        return;
      }
      if (isValidationError(error)) {
        setFieldErrors(prev => ({
          ...prev,
          location: '部分字段存在歧义或格式有误，请检查省市与产品后重选',
        }));
      }
      setFormNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const openDetail = useCallback(
    async (record: ChannelRegistrationRecord) => {
      const seq = ++detailSeqRef.current;
      setActiveId(record.id);
      setActiveRecord(record);
      setRejectReason('');
      setRejectReasonError(null);
      setDrawerNotice(null);
      setDetailLoading(true);
      try {
        const fresh = await getChannelRegistration(record.id);
        if (!mountedRef.current || detailSeqRef.current !== seq) return;
        setActiveRecord(fresh);
      } catch (error) {
        if (!mountedRef.current || detailSeqRef.current !== seq) return;
        if (handleApiError(error)) return;
        setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
      } finally {
        if (mountedRef.current && detailSeqRef.current === seq) setDetailLoading(false);
      }
    },
    [handleApiError],
  );

  const handleApprove = async () => {
    if (!activeRecord || decisionBusy) return;
    setDecisionBusy(true);
    setDrawerNotice(null);
    try {
      const updated = await approveChannelRegistration(activeRecord.id);
      if (!mountedRef.current) return;
      setActiveRecord(updated);
      setRows(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setDrawerNotice({ tone: 'info', message: '已批准该渠道报备，保护期已生效' });
    } catch (error) {
      if (!mountedRef.current) return;
      if (handleApiError(error)) return;
      if (isConflictCode(error, 'DUPLICATE')) {
        setDrawerNotice({ tone: 'error', message: '存在四维重合的有效报备冲突，无法批准，请核对后重新查重' });
        return;
      }
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDecisionBusy(false);
    }
  };

  const handleReject = async () => {
    if (!activeRecord || decisionBusy) return;
    const reason = rejectReason.trim();
    if (!reason) {
      setRejectReasonError('请填写驳回原因');
      return;
    }
    setDecisionBusy(true);
    setRejectReasonError(null);
    setDrawerNotice(null);
    try {
      const updated = await rejectChannelRegistration({ id: activeRecord.id, reason });
      if (!mountedRef.current) return;
      setActiveRecord(updated);
      setRows(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setRejectReason('');
      setDrawerNotice({ tone: 'info', message: '已驳回该渠道报备' });
    } catch (error) {
      if (!mountedRef.current) return;
      if (handleApiError(error)) return;
      setDrawerNotice({ tone: 'error', message: describeQuoteError(error) });
    } finally {
      if (mountedRef.current) setDecisionBusy(false);
    }
  };

  const handleResubmitFromRejected = (record: ChannelRegistrationRecord) => {
    const nextProvince = record.province ?? '';
    const nextCity = record.city ?? '';
    const nextCustomer = record.customerName ?? '';
    const nextCountry = record.countryCode ?? 'CN';
    const nextProduct = record.productCode ?? '';
    const nextAmount = record.amount ?? '';
    const nextExpires = formatIsoDate(record.expiresAt) || defaultExpiryDate();
    setCustomerName(nextCustomer);
    setCountryCode(nextCountry);
    setProvince(nextProvince);
    setCity(nextCity);
    setProductCode(nextProduct);
    setAmount(nextAmount);
    setExpiresAt(nextExpires);
    setConflict(null);
    setCheckError(null);
    setFormNotice({ tone: 'info', message: '已带入被驳回报备内容，请修改并查重后重新提交' });
    setActiveId(null);
    void runCheck({
      customerName: nextCustomer,
      countryCode: nextCountry,
      province: nextProvince,
      city: nextCity,
      productCode: nextProduct,
      amount: nextAmount,
      expiresAt: nextExpires,
    });
  };

  const columns: CollectionColumnOption<ChannelRegistrationRecord>[] = useMemo(
    () => [
      {
        key: 'customerName',
        label: '客户全称',
        primary: true,
        render: item => (item.customerName ? <CellText>{item.customerName}</CellText> : <CellCode className="sw-crm-quotes-mono">{`#${item.id}`}</CellCode>),
      },
      {
        key: 'location',
        label: '省 / 市',
        render: item =>
          item.province || item.city ? (
            <CellText>{[item.province, item.city].filter(Boolean).join(' / ')}</CellText>
          ) : (
            <CellEmpty />
          ),
      },
      {
        key: 'productCode',
        label: '产品 / 型号',
        render: item =>
          item.productCode ? <CellCode className="sw-crm-quotes-mono">{item.productCode}</CellCode> : <CellEmpty />,
      },
      {
        key: 'amount',
        label: '预计金额',
        align: 'right',
        render: item =>
          item.amount ? <span className="sw-crm-quotes-num">{item.amount}</span> : <CellEmpty />,
      },
      {
        key: 'status',
        label: '状态',
        render: item => {
          const meta = CHANNEL_STATUS_META[item.status] ?? { label: item.status, tone: 'neutral' as const };
          return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
        },
      },
      {
        key: 'protection',
        label: '保护期',
        render: item => {
          if (item.status === 'approved' && item.startsAt && item.expiresAt) {
            return (
              <span className="sw-crm-quotes-num">
                {formatIsoDate(item.startsAt)} ~ {formatIsoDate(item.expiresAt)}
              </span>
            );
          }
          return item.expiresAt ? (
            <span className="sw-crm-quotes-num">{formatIsoDate(item.expiresAt)}</span>
          ) : (
            <CellEmpty />
          );
        },
      },
    ],
    [],
  );

  const filters: CollectionFilterDef<ChannelRegistrationRecord>[] = useMemo(
    () => [
      {
        key: 'status',
        label: '状态',
        options: [
          { value: 'pending', label: '待审' },
          { value: 'approved', label: '已批准' },
          { value: 'rejected', label: '已驳回' },
          { value: 'expired', label: '已到期' },
        ],
      },
    ],
    [],
  );

  return (
    <section className="sw-crm-quotes-root" aria-label="国内渠道报备">
      {canCreate && (
        <div className="sw-crm-quotes-card" data-testid="channel-registration-form">
          <div className="sw-crm-quotes-form-grid">
            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-customer-name">客户全称</Label>
              <Input
                id="channel-customer-name"
                value={customerName}
                placeholder="请输入客户全称"
                disabled={submitting}
                onChange={event => updateDimension({ customerName: event.currentTarget.value })}
              />
              {fieldErrors.customerName && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.customerName}</span>
              )}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-country">国家</Label>
              <Select
                id="channel-country"
                label="选择国家"
                value={countryCode}
                options={COUNTRY_OPTIONS}
                disabled={submitting}
                onValueChange={val => updateDimension({ countryCode: val })}
              />
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-province">省份</Label>
              <Select
                id="channel-province"
                label="选择省份"
                value={province}
                options={CHINA_PROVINCE_OPTIONS}
                disabled={submitting}
                onValueChange={val => updateDimension({ province: val, city: '' })}
              />
              {fieldErrors.province && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.province}</span>
              )}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-city">城市</Label>
              <Select
                id="channel-city"
                label="选择城市"
                value={city}
                options={cityOptions}
                disabled={submitting || !province}
                onValueChange={val => updateDimension({ city: val })}
              />
              {fieldErrors.city && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.city}</span>
              )}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-product">产品 / 型号</Label>
              <Select
                id="channel-product"
                label="选择产品型号"
                value={productCode}
                options={productOptions}
                disabled={submitting}
                onValueChange={val => updateDimension({ productCode: val })}
              />
              {fieldErrors.productCode && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.productCode}</span>
              )}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-amount">预计金额</Label>
              <Input
                id="channel-amount"
                type="number"
                step="any"
                value={amount}
                placeholder="请输入预计金额"
                disabled={submitting}
                onChange={event => updateDimension({ amount: event.currentTarget.value })}
              />
              {fieldErrors.amount && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.amount}</span>
              )}
            </div>

            <div className="sw-crm-quotes-field">
              <Label htmlFor="channel-expiry">有效期</Label>
              <Input
                id="channel-expiry"
                type="date"
                value={expiresAt}
                disabled={submitting}
                onChange={event => updateDimension({ expiresAt: event.currentTarget.value })}
              />
              {fieldErrors.expiresAt && (
                <span className="sw-crm-quotes-field-error">{fieldErrors.expiresAt}</span>
              )}
            </div>
          </div>

          {fieldErrors.location && (
            <div className="sw-crm-quotes-field-error" role="alert">
              {fieldErrors.location}
            </div>
          )}

          {checking && (
            <div role="status" data-testid="channel-conflict-status">
              正在执行四维报备查重…
            </div>
          )}

          {!checking && conflict === 'none' && (
            <div role="status" data-testid="channel-conflict-status">
              <StatusPill tone="ok">无冲突</StatusPill> 未发现报备冲突，可提交
            </div>
          )}

          {!checking && conflict === 'soft' && (
            <Alert variant="default" role="status" data-testid="channel-conflict-status">
              <StatusPill tone="warn">软预警</StatusPill> 存在相近客户或同城同产品报备，可继续提交
            </Alert>
          )}

          {!checking && conflict === 'hard' && (
            <Alert variant="destructive" role="alert" data-testid="channel-conflict-status">
              <StatusPill tone="danger">硬冲突</StatusPill> 四维信息完全重合，禁止提交
            </Alert>
          )}

          {checkError && (
            <Alert variant="destructive" role="alert">
              {checkError}
            </Alert>
          )}

          {formNotice && (
            <Alert variant={formNotice.tone === 'error' ? 'destructive' : 'default'} role={formNotice.tone === 'error' ? 'alert' : 'status'}>
              {formNotice.message}
            </Alert>
          )}

          <div className="sw-crm-quotes-actions-row">
            <Button
              variant="outline"
              size="sm"
              disabled={checking || submitting}
              onClick={() =>
                void runCheck({
                  customerName,
                  countryCode,
                  province,
                  city,
                  productCode,
                  amount,
                  expiresAt,
                })
              }
            >
              重新查重
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={submitting || checking || conflict === 'hard'}
              onClick={() => void handleSubmitRegistration()}
            >
              {submitting ? '提交中…' : '提交报备'}
            </Button>
          </div>
        </div>
      )}

      <CollectionView
        label="国内渠道报备列表"
        items={rows}
        totalCount={total}
        getItemId={item => item.id}
        columns={columns}
        filters={filters}
        searchable
        searchPlaceholder="按客户名称、城市或产品搜索…"
        loading={loading}
        loadingMessage="正在加载渠道报备…"
        error={listError}
        onRetry={() => void loadList()}
        emptyTitle="暂无渠道报备记录"
        emptyDescription="提交国内渠道报备后将在此展示审批状态与保护期。"
        exportable={false}
        activeId={activeId}
        onActiveIdChange={id => {
          if (!id) {
            setActiveId(null);
            setActiveRecord(null);
            return;
          }
          const matched = rows.find(item => item.id === id);
          if (matched) void openDetail(matched);
        }}
      />

      <DetailDrawer
        open={Boolean(activeId && activeRecord)}
        onOpenChange={open => {
          if (!open) {
            setActiveId(null);
            setActiveRecord(null);
          }
        }}
        title={activeRecord?.customerName || (activeRecord ? `渠道报备 #${activeRecord.id}` : '渠道报备详情')}
        code={activeRecord ? `#${activeRecord.id}` : undefined}
        status={
          activeRecord ? (
            <StatusPill tone={CHANNEL_STATUS_META[activeRecord.status]?.tone ?? 'neutral'}>
              {CHANNEL_STATUS_META[activeRecord.status]?.label ?? activeRecord.status}
            </StatusPill>
          ) : undefined
        }
        size="md"
        recordKey={activeRecord?.id}
      >
        {activeRecord && (
          <div className="sw-crm-quotes-root" data-testid="channel-detail-drawer">
            {detailLoading && <div role="status">正在同步最新报备状态…</div>}
            {drawerNotice && (
              <Alert variant={drawerNotice.tone === 'error' ? 'destructive' : 'default'}>
                {drawerNotice.message}
              </Alert>
            )}

            <div className="sw-crm-quotes-detail-grid">
              {activeRecord.customerName && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">客户全称</span>
                  <span className="sw-crm-quotes-kv-value">{activeRecord.customerName}</span>
                </div>
              )}
              {(activeRecord.province || activeRecord.city) && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">省 / 市</span>
                  <span className="sw-crm-quotes-kv-value">
                    {[activeRecord.province, activeRecord.city].filter(Boolean).join(' / ')}
                  </span>
                </div>
              )}
              {activeRecord.productCode && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">产品 / 型号</span>
                  <span className="sw-crm-quotes-kv-value sw-crm-quotes-mono">{activeRecord.productCode}</span>
                </div>
              )}
              {activeRecord.amount && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">预计金额</span>
                  <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">{activeRecord.amount}</span>
                </div>
              )}
              {activeRecord.status === 'approved' && activeRecord.startsAt && activeRecord.expiresAt && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">保护期</span>
                  <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">
                    {formatIsoDate(activeRecord.startsAt)} ~ {formatIsoDate(activeRecord.expiresAt)}
                  </span>
                </div>
              )}
              {activeRecord.status !== 'approved' && activeRecord.expiresAt && (
                <div className="sw-crm-quotes-kv">
                  <span className="sw-crm-quotes-kv-label">有效期</span>
                  <span className="sw-crm-quotes-kv-value sw-crm-quotes-num">
                    {formatIsoDate(activeRecord.expiresAt)}
                  </span>
                </div>
              )}
            </div>

            {activeRecord.reason && (
              <Alert variant="destructive" role="status">
                驳回原因：{activeRecord.reason}
              </Alert>
            )}

            {!readOnly && activeRecord.status === 'rejected' && hasAction(listAllowedActions, 'submit') && (
              <div className="sw-crm-quotes-actions-row">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleResubmitFromRejected(activeRecord)}
                >
                  修改重报
                </Button>
              </div>
            )}

            {!readOnly &&
              (hasAction(activeRecord.allowedActions, 'approve') ||
                hasAction(activeRecord.allowedActions, 'reject')) && (
                <div className="sw-crm-quotes-card">
                  <div className="sw-crm-quotes-actions-row">
                    {hasAction(activeRecord.allowedActions, 'approve') && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={decisionBusy}
                        onClick={() => void handleApprove()}
                      >
                        批准报备
                      </Button>
                    )}
                  </div>
                  {hasAction(activeRecord.allowedActions, 'reject') && (
                    <div className="sw-crm-quotes-field">
                      <Label htmlFor="channel-reject-reason">驳回原因（必填）</Label>
                      <Textarea
                        id="channel-reject-reason"
                        value={rejectReason}
                        placeholder="请输入驳回原因"
                        disabled={decisionBusy}
                        onChange={event => {
                          setRejectReason(event.currentTarget.value);
                          setRejectReasonError(null);
                        }}
                      />
                      {rejectReasonError && (
                        <span className="sw-crm-quotes-field-error">{rejectReasonError}</span>
                      )}
                      <div className="sw-crm-quotes-actions-row">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={decisionBusy}
                          onClick={() => void handleReject()}
                        >
                          确认驳回
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
          </div>
        )}
      </DetailDrawer>
    </section>
  );
}
