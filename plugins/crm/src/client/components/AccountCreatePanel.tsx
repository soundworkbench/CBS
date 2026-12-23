import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Select,
} from '@soundworkbench/workbench-kit/patterns';
import { OWNERSHIP_TYPES, type OwnershipType } from '../../shared/account-domain';
import {
  checkAccountDedup,
  createAccount,
  CrmApiError,
  type AccountDedupResponse,
  type AccountRecord,
} from '../api';
import { DEDUP_FIELD_LABELS, OWNERSHIP_LABELS } from '../account-helpers';
import { formatProductLineLabel } from '../lead-helpers';

const OWNERSHIP_OPTIONS = OWNERSHIP_TYPES.map(type => ({
  value: type,
  label: OWNERSHIP_LABELS[type],
}));

export interface AccountCreatePanelProps {
  productLines: readonly string[];
  defaultRegion: string;
  groupOptions: ReadonlyArray<{ value: string; label: string }>;
  readOnly: boolean;
  onCancel(): void;
  onCreated(account: AccountRecord): void;
}

export function AccountCreatePanel({
  productLines,
  defaultRegion,
  groupOptions,
  readOnly,
  onCancel,
  onCreated,
}: AccountCreatePanelProps) {
  const [name, setName] = useState('');
  const [legalEntityName, setLegalEntityName] = useState('');
  const [ownershipType, setOwnershipType] = useState<OwnershipType>('independent');
  const [productLine, setProductLine] = useState(productLines[0] ?? '');
  const [creditCode, setCreditCode] = useState('');
  const [erpBpCode, setErpBpCode] = useState('');
  const [parentGroupId, setParentGroupId] = useState('');
  const [bgName, setBgName] = useState('');
  const [buName, setBuName] = useState('');
  const [entityIsolated, setEntityIsolated] = useState(false);

  const [dedupResult, setDedupResult] = useState<AccountDedupResponse | null>(null);
  const [dedupChecking, setDedupChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dedupSeqRef = useRef(0);

  // 300ms debounced duplicate check
  useEffect(() => {
    const trimmedName = name.trim();
    const trimmedCredit = creditCode.trim();
    const trimmedErp = erpBpCode.trim();
    if (readOnly || (!trimmedName && !trimmedCredit && !trimmedErp)) {
      setDedupResult(null);
      setDedupChecking(false);
      return;
    }

    const seq = ++dedupSeqRef.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setDedupChecking(true);
      checkAccountDedup(
        {
          ...(trimmedName ? { name: trimmedName } : {}),
          ...(trimmedCredit.length === 18 ? { creditCode: trimmedCredit } : {}),
          ...(trimmedErp ? { erpBpCode: trimmedErp } : {}),
        },
        controller.signal,
      )
        .then(result => {
          if (seq !== dedupSeqRef.current || controller.signal.aborted) return;
          setDedupResult(result);
          setDedupChecking(false);
        })
        .catch(() => {
          if (seq !== dedupSeqRef.current || controller.signal.aborted) return;
          setDedupChecking(false);
        });
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [name, creditCode, erpBpCode, readOnly]);

  const productLineOptions = productLines.map(line => ({
    value: line,
    label: formatProductLineLabel(line),
  }));

  const parentOptions = [{ value: '', label: '无上级集团（独立主体或集团根）' }, ...groupOptions];

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (readOnly || submitting) return;
    if (!name.trim()) {
      setError('请填写客户名称');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await createAccount({
        name: name.trim(),
        legalEntityName: (legalEntityName.trim() || name.trim()),
        ownershipType,
        ...(productLine ? { productLine } : {}),
        ...(defaultRegion ? { region: defaultRegion } : {}),
        ...(creditCode.trim() ? { creditCode: creditCode.trim() } : {}),
        ...(erpBpCode.trim() ? { erpBpCode: erpBpCode.trim() } : {}),
        ...(parentGroupId ? { parentGroupId } : {}),
        ...(bgName.trim() ? { bgName: bgName.trim() } : {}),
        ...(buName.trim() ? { buName: buName.trim() } : {}),
        entityIsolated: entityIsolated || ownershipType === 'joint_venture' || ownershipType === 'university_research',
      });
      onCreated(result.account);
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '新建客户失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  }

  const matchedChecks = dedupResult?.checks.filter(item => item.matched) ?? [];

  return (
    <form
      className="sw-crm-surface sw-crm-inline-create"
      data-slot="account-create-panel"
      onSubmit={handleSubmit}
    >
      <div className="sw-crm-create-head">
        <h3 className="sw-crm-create-title">新建客户档案</h3>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          收起
        </Button>
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}

      <div className="sw-crm-create-grid">
        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-name">
            客户名称 *
          </label>
          <Input
            id="account-create-name"
            placeholder="输入客户简称或全称"
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </div>

        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-legal">
            签约法人主体
          </label>
          <Input
            id="account-create-legal"
            placeholder="留空默认与客户名称一致"
            value={legalEntityName}
            onChange={e => setLegalEntityName(e.target.value)}
          />
        </div>

        <div className="sw-crm-field">
          <span className="sw-crm-field-label">股权与实体类型</span>
          <Select
            label="股权与实体类型"
            value={ownershipType}
            onValueChange={val => setOwnershipType(val as OwnershipType)}
            options={OWNERSHIP_OPTIONS}
          />
        </div>

        <div className="sw-crm-field">
          <span className="sw-crm-field-label">所属产线</span>
          <Select
            label="所属产线"
            value={productLine}
            onValueChange={setProductLine}
            options={productLineOptions.length ? productLineOptions : [{ value: '', label: '默认产线' }]}
          />
        </div>

        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-credit">
            统一社会信用代码
          </label>
          <Input
            id="account-create-credit"
            placeholder="18 位统一社会信用代码"
            value={creditCode}
            onChange={e => setCreditCode(e.target.value)}
          />
        </div>

        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-erp">
            ERP 伙伴编码
          </label>
          <Input
            id="account-create-erp"
            placeholder="可选，绑定后不可直接替换"
            value={erpBpCode}
            onChange={e => setErpBpCode(e.target.value)}
          />
        </div>

        <div className="sw-crm-field">
          <span className="sw-crm-field-label">上级集团</span>
          <Select
            label="上级集团"
            value={parentGroupId}
            onValueChange={setParentGroupId}
            options={parentOptions}
          />
        </div>

        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-bg">
            BG 事业群
          </label>
          <Input
            id="account-create-bg"
            placeholder="如：智能制造事业群"
            value={bgName}
            onChange={e => setBgName(e.target.value)}
          />
        </div>

        <div className="sw-crm-field">
          <label className="sw-crm-field-label" htmlFor="account-create-bu">
            BU 业务单元
          </label>
          <Input
            id="account-create-bu"
            placeholder="如：精密检测 BU"
            value={buName}
            onChange={e => setBuName(e.target.value)}
          />
        </div>
      </div>

      {dedupChecking && (
        <div className="sw-crm-dedup-hint" data-slot="account-dedup-status">
          正在执行全库查重校验…
        </div>
      )}

      {!dedupChecking && matchedChecks.length > 0 && (
        <div className="sw-crm-dedup-hint" data-tone="warn" data-slot="account-dedup-warning">
          检测到疑似重复客户：
          {matchedChecks
            .map(check => {
              const label = DEDUP_FIELD_LABELS[check.field] ?? check.field;
              if (check.references.length) {
                return `${label}命中 ${check.references.map(ref => `${ref.name}（${ref.accountCode}）`).join('、')}`;
              }
              return `${label}命中权限范围外已有档案（已脱敏）`;
            })
            .join('；')}
        </div>
      )}

      <div className="sw-crm-toolbar-row">
        <label className="sw-crm-checkbox-inline">
          <Checkbox
            checked={
              entityIsolated || ownershipType === 'joint_venture' || ownershipType === 'university_research'
            }
            disabled={ownershipType === 'joint_venture' || ownershipType === 'university_research'}
            onCheckedChange={checked => setEntityIsolated(checked === true)}
          />
          <span>独立实体隔离（合资与高校科研主体自动隔离）</span>
        </label>

        <div className="sw-crm-create-footer">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button type="submit" variant="outline" size="sm" disabled={readOnly || submitting}>
            {submitting ? '提交中…' : '确认建档'}
          </Button>
        </div>
      </div>
    </form>
  );
}
