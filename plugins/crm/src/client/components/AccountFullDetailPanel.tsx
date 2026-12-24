import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RecordDetailLayout,
  RelatedRecordsSection,
  type RecordDetailTab,
  type RelatedRecordItem,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  Input,
  Select,
  StatusPill,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { OWNERSHIP_TYPES, STALE_DAYS, type OwnershipType } from '../../shared/account-domain';
import {
  accountDetailPath,
  CrmApiError,
  fetchAccountDetail,
  fetchContacts,
  updateAccount,
  type AccountDetailResponse,
  type AccountRecord,
  type ContactRecord,
} from '../api';
import {
  ACCOUNT_GRADE_TONES,
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_STATUS_TONES,
  buildAccountTimeline,
  formatAccountIdentity,
  formatAccountOwner,
  formatClosedDeals,
  formatCurrencyAmount,
  formatOpenDeals,
  formatPoolProtection,
  hasOpenDeals,
  ISOLATION_LABELS,
  OWNERSHIP_LABELS,
  PARTNER_KIND_LABELS,
  type AccountTimelineEntry,
} from '../account-helpers';
import { formatProductLineLabel, formatShortDate } from '../lead-helpers';
import { ReturnToPoolDialog } from './ReturnToPoolDialog';
import { AccountContactsSection } from './AccountContactsSection';

const DAY_MS = 86_400_000;
const ACCOUNT_DETAIL_PATH_RE = /(\/crm\/accounts)\/([1-9]\d{0,18})\/?$/;

/** Returns a single concise risk/anomaly hint only when a real business risk exists; otherwise null. */
export function buildAccountRiskInsight(
  account: AccountRecord,
  contacts?: readonly ContactRecord[],
  now: Date = new Date(),
): string | null {
  if (account.status === 'merged') return null;
  if (account.status === 'inactive') {
    return hasOpenDeals(account) ? '客户已停用，但仍有在途商机待核实处理。' : null;
  }
  const days = Math.floor((now.getTime() - Date.parse(account.lastFollowAt ?? account.createdAt)) / DAY_MS);
  if (days >= STALE_DAYS) {
    return account.erpSummary.poolLocks.length
      ? `已 ${days} 天未跟进，建议尽快恢复关键人拜访。`
      : `已 ${days} 天未跟进且无成交保护，存在回流公海风险。`;
  }
  if (contacts && contacts.length > 0 && contacts.every(c => c.isDeparted)) {
    return '已登记联系人均已离职，建议尽快补充新对接人。';
  }
  if (account.isolation) {
    return `当前主体已启用${ISOLATION_LABELS[account.isolation]}，商机与协作需单独管控。`;
  }
  return null;
}

function AccountTimelineList({
  entries,
  label,
}: {
  entries: readonly AccountTimelineEntry[];
  label: string;
}) {
  if (entries.length === 0) {
    return <span className="sw-crm-cell-sub">暂无动态记录</span>;
  }
  return (
    <ol aria-label={label} data-slot="timeline-list" className="sw-rc-timeline">
      {entries.map(entry => (
        <li key={entry.id} data-status={entry.status}>
          <div className="sw-rc-event">
            <strong>{entry.actor}</strong>
            {entry.role != null && <span className="sw-rc-tag">{entry.role}</span>}
            <time dateTime={entry.dateTime}>{entry.time}</time>
          </div>
          <div className="sw-rc-event-detail">
            <CollapsibleTimelineText text={entry.fullText} />
          </div>
        </li>
      ))}
    </ol>
  );
}

const OWNERSHIP_OPTIONS = OWNERSHIP_TYPES.map(type => ({
  value: type,
  label: OWNERSHIP_LABELS[type],
}));

const STATUS_OPTIONS = [
  { value: 'active', label: '合作中' },
  { value: 'inactive', label: '已停用' },
];

interface EditDraft {
  name: string;
  legalEntityName: string;
  bgName: string;
  buName: string;
  ownershipType: OwnershipType;
  status: 'active' | 'inactive';
}

function draftFromAccount(account: AccountRecord): EditDraft {
  return {
    name: account.name,
    legalEntityName: account.legalEntityName,
    bgName: account.bgName ?? '',
    buName: account.buName ?? '',
    ownershipType: account.ownershipType,
    status: account.status === 'inactive' ? 'inactive' : 'active',
  };
}

function CollapsibleTimelineText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const isLong = text.length > 54;
  return (
    <div className="sw-crm-timeline-body">
      <p className={expanded ? 'sw-crm-timeline-text' : 'sw-crm-timeline-text sw-crm-clamp-3'}>
        {text}
      </p>
      {isLong && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setExpanded(prev => !prev)}
        >
          {expanded ? '收起' : '展开全文'}
        </Button>
      )}
    </div>
  );
}

export interface AccountFullDetailPanelProps {
  accountId: string;
  initialAccount: AccountRecord | null;
  readOnly: boolean;
  canEdit: boolean;
  onBack(): void;
  onOpenAccount?(accountId: string): void;
  onMutated(updated?: AccountRecord): void;
  onReturned?(): void;
}

export function AccountFullDetailPanel({
  accountId,
  initialAccount,
  readOnly,
  canEdit,
  onBack,
  onOpenAccount,
  onMutated,
  onReturned,
}: AccountFullDetailPanelProps) {
  const [detail, setDetail] = useState<AccountDetailResponse | null>(null);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [returnId, setReturnId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EditDraft | null>(
    initialAccount ? draftFromAccount(initialAccount) : null,
  );
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState('all');

  const seqRef = useRef(0);

  useEffect(() => {
    setDetail(null);
    setContacts([]);
    setDraft(initialAccount?.id === accountId ? draftFromAccount(initialAccount) : null);
    setEditing(false);
    setEditError(null);
    setEditNotice(null);
    setReturnId(null);
    setActiveTab('all');
  }, [accountId]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    Promise.all([
      fetchAccountDetail(accountId, controller.signal),
      fetchContacts(accountId, controller.signal),
    ])
      .then(([detailResp, contactsResp]) => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setDetail(detailResp);
        setContacts(contactsResp.items);
        setDraft(draftFromAccount(detailResp.account));
        setLoading(false);
      })
      .catch(err => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setLoadError(err instanceof CrmApiError ? err.message : '加载客户全景档案失败');
        setLoading(false);
      });

    return () => controller.abort();
  }, [accountId, reloadTick]);

  const account = detail?.account ?? (initialAccount?.id === accountId ? initialAccount : null);
  const writeDisabled = readOnly || !canEdit || account?.status === 'merged';

  function handleOpenParent(event: React.MouseEvent, parentId: string, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (onOpenAccount) {
      onOpenAccount(parentId);
      return;
    }
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const { pathname, search, hash } = window.location;
      const nextUrl = ACCOUNT_DETAIL_PATH_RE.test(pathname)
        ? pathname.replace(ACCOUNT_DETAIL_PATH_RE, `$1/${parentId}`) + search + hash
        : path;
      window.history.pushState(window.history.state, '', nextUrl);
      window.dispatchEvent(new PopStateEvent('popstate'));
    } else {
      window.location.assign(path);
    }
  }

  async function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!account || !draft || writeDisabled || saving) return;
    if (!draft.name.trim() || !draft.legalEntityName.trim()) {
      setEditError('客户名称与签约法人主体不能为空');
      return;
    }
    setSaving(true);
    setEditError(null);
    setEditNotice(null);
    try {
      const result = await updateAccount({
        accountId: account.id,
        version: account.version,
        name: draft.name.trim(),
        legalEntityName: draft.legalEntityName.trim(),
        bgName: draft.bgName.trim() || null,
        buName: draft.buName.trim() || null,
        ownershipType: draft.ownershipType,
        status: draft.status,
      });
      setDetail(prev => (prev ? { ...prev, account: result.account } : prev));
      setDraft(draftFromAccount(result.account));
      setEditing(false);
      setEditNotice('客户主档已保存。');
      onMutated(result.account);
    } catch (err) {
      if (err instanceof CrmApiError && err.code === 'VERSION_CONFLICT') {
        // Rollback draft to latest server version on optimistic lock conflict
        try {
          const latest = await fetchAccountDetail(account.id);
          setDetail(latest);
          setDraft(draftFromAccount(latest.account));
        } catch {
          setDraft(draftFromAccount(account));
        }
        setEditing(false);
        setEditError('该客户档案已被他人更新，已自动回滚为最新数据，请确认后重新编辑。');
      } else {
        setEditError(err instanceof CrmApiError ? err.message : '保存客户主档失败，请稍后重试');
      }
    } finally {
      setSaving(false);
    }
  }

  const timelineEntries = useMemo(
    () => (account ? buildAccountTimeline(account, detail, contacts) : []),
    [account, detail, contacts],
  );

  if (loading && !account) {
    return <WorkbenchLoading message="正在加载客户三栏全景舱…" />;
  }

  if (loadError && !account) {
    return (
      <WorkbenchError
        message={loadError}
        retryLabel="重试"
        onRetry={() => setReloadTick(n => n + 1)}
      />
    );
  }

  if (!account) return null;

  const followEntries = timelineEntries.filter(e => e.category === 'follow');
  const dealEntries = timelineEntries.filter(e => e.category === 'deal');
  const relationEntries = timelineEntries.filter(e => e.category === 'relation');

  // At most 4 tabs, each <= 5 Chinese chars
  const tabs: RecordDetailTab[] = [
    {
      id: 'all',
      label: '全部动态',
      count: timelineEntries.length,
      content: <AccountTimelineList entries={timelineEntries} label="客户全部动态时间轴" />,
    },
    {
      id: 'follow',
      label: '跟进记录',
      count: followEntries.length,
      content: <AccountTimelineList entries={followEntries} label="客户跟进记录" />,
    },
    {
      id: 'deal',
      label: '商机实账',
      count: dealEntries.length,
      content: <AccountTimelineList entries={dealEntries} label="商机与实账动态" />,
    },
    {
      id: 'relation',
      label: '主档协作',
      count: relationEntries.length,
      content: <AccountTimelineList entries={relationEntries} label="主档与协作变更" />,
    },
  ];

  const partnerItems: RelatedRecordItem[] = (detail?.partners ?? []).map(link => ({
    id: `${link.partnerId}-${link.kind}`,
    title: link.partner.masked ? '受限合作方（已脱敏）' : (link.partner.name?.trim() || '未命名合作方'),
    meta: `${PARTNER_KIND_LABELS[link.kind]}${link.notes ? ` · ${link.notes}` : ''}`,
    status: { label: PARTNER_KIND_LABELS[link.kind], tone: 'info' },
  }));

  const { bpCode, historicalDealAmount, lastDealAt, receivable180d } = account.erpSummary;
  const openDeals = hasOpenDeals(account);
  const erpItems: RelatedRecordItem[] = [
    {
      id: `erp-history-${account.id}`,
      ...(bpCode ? { code: bpCode } : {}),
      title: historicalDealAmount > 0 ? `历史累计成交 ${formatClosedDeals(account)}` : formatClosedDeals(account),
      ...(lastDealAt ? { meta: `最近成交：${formatShortDate(lastDealAt)}` } : {}),
      status: { label: '只读', tone: 'neutral' },
    },
    {
      id: `erp-active-${account.id}`,
      title: openDeals ? `${formatOpenDeals(account)}商机` : formatOpenDeals(account),
      meta: `公海状态：${formatPoolProtection(account)}`,
      status: { label: openDeals ? '推进中' : '暂无在途', tone: openDeals ? 'ok' : 'quiet' },
    },
    ...(receivable180d === undefined
      ? []
      : [
          {
            id: `erp-receivable-${account.id}`,
            title: `近 180 天应收 ${formatCurrencyAmount(receivable180d)}`,
            status: { label: 'ERP 只读', tone: 'info' as const },
          },
        ]),
  ];

  const parentRef = detail?.parent ?? null;
  const parentName = parentRef && !parentRef.masked ? parentRef.name?.trim() ?? '' : '';
  const parentHref = parentRef && parentName ? accountDetailPath(parentRef.id) : null;
  const orgLabel = [account.bgName, account.buName].filter(Boolean).join(' / ');
  const equityAndLine = [OWNERSHIP_LABELS[account.ownershipType], formatProductLineLabel(account.productLine)]
    .filter(Boolean)
    .join(' · ');
  const legalEntityName = account.legalEntityName?.trim() ?? '';
  const showLegalEntity = Boolean(legalEntityName && legalEntityName !== account.name.trim());

  const facts: Array<{ label: string; value: React.ReactNode; numeric?: boolean }> = [];
  if (parentRef) {
    if (parentRef.masked) {
      facts.push({ label: '上级集团', value: '跨区集团（已脱敏）' });
    } else if (parentHref) {
      facts.push({
        label: '上级集团',
        value: (
          <a
            href={parentHref}
            className="sw-crm-name-link"
            style={{ textDecoration: 'none', color: 'var(--sw-accent, var(--primary))' }}
            onClick={event => handleOpenParent(event, parentRef.id, parentHref)}
          >
            {parentName} →
          </a>
        ),
      });
    }
  }
  if (orgLabel) {
    facts.push({ label: '所属组织', value: orgLabel });
  }
  if (equityAndLine) {
    facts.push({ label: '股权与产线', value: equityAndLine });
  }
  facts.push({ label: '负责人', value: formatAccountOwner(account) });
  if (account.lastFollowAt) {
    facts.push({ label: '末次跟进', value: formatShortDate(account.lastFollowAt), numeric: true });
  }
  if (showLegalEntity) {
    facts.push({ label: '签约法人', value: legalEntityName });
  }

  const riskInsight = buildAccountRiskInsight(account, loading ? undefined : contacts);

  const leftProperties = [
    ...(riskInsight
      ? [
          {
            id: 'risk-insight',
            title: '风险提示',
            content: (
              <p className="sw-crm-summary-text" data-slot="full-detail-risk-insight">
                {riskInsight}
              </p>
            ),
          },
        ]
      : []),
    {
      id: 'master-profile',
      title: '基本信息',
      content: (
        <div className="sw-crm-stack" data-slot="full-detail-master-profile">
          {editError && <Alert variant="destructive" role="alert">{editError}</Alert>}
          {editNotice && <Alert role="status">{editNotice}</Alert>}

          {editing && draft ? (
            <form className="sw-crm-stack" onSubmit={handleSaveProfile} data-slot="account-inline-edit-form">
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-name">
                  客户名称
                </label>
                <Input
                  id="full-edit-name"
                  value={draft.name}
                  onChange={e => setDraft(prev => (prev ? { ...prev, name: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-legal">
                  签约法人主体
                </label>
                <Input
                  id="full-edit-legal"
                  value={draft.legalEntityName}
                  onChange={e =>
                    setDraft(prev => (prev ? { ...prev, legalEntityName: e.target.value } : prev))
                  }
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bg">
                  BG 事业群
                </label>
                <Input
                  id="full-edit-bg"
                  value={draft.bgName}
                  onChange={e => setDraft(prev => (prev ? { ...prev, bgName: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <label className="sw-crm-field-label" htmlFor="full-edit-bu">
                  BU 业务单元
                </label>
                <Input
                  id="full-edit-bu"
                  value={draft.buName}
                  onChange={e => setDraft(prev => (prev ? { ...prev, buName: e.target.value } : prev))}
                />
              </div>
              <div className="sw-crm-field">
                <span className="sw-crm-field-label">股权类型</span>
                <Select
                  label="编辑股权类型"
                  value={draft.ownershipType}
                  onValueChange={val =>
                    setDraft(prev => (prev ? { ...prev, ownershipType: val as OwnershipType } : prev))
                  }
                  options={OWNERSHIP_OPTIONS}
                />
              </div>
              <div className="sw-crm-field">
                <span className="sw-crm-field-label">客户状态</span>
                <Select
                  label="编辑客户状态"
                  value={draft.status}
                  onValueChange={val =>
                    setDraft(prev => (prev ? { ...prev, status: val as 'active' | 'inactive' } : prev))
                  }
                  options={STATUS_OPTIONS}
                />
              </div>
              <div className="sw-crm-create-footer">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDraft(draftFromAccount(account));
                    setEditing(false);
                    setEditError(null);
                  }}
                >
                  取消
                </Button>
                <Button type="submit" variant="outline" size="sm" disabled={saving}>
                  {saving ? '保存中…' : '保存主档'}
                </Button>
              </div>
            </form>
          ) : (
            <dl className="sw-crm-stack" style={{ margin: 0, gap: 10 }} data-slot="account-basic-info">
              {facts.map(fact => (
                <div key={fact.label} className="sw-crm-kv-item">
                  <dt>{fact.label}</dt>
                  <dd className={fact.numeric ? 'sw-crm-num' : undefined}>{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="sw-crm-full-detail-shell" data-slot="account-full-detail-panel">
      {returnId === accountId && account.id === accountId && !writeDisabled && (
        <ReturnToPoolDialog key={returnId} account={account} onClose={() => setReturnId(null)}
          onReturned={() => { setReturnId(null); onBack(); (onReturned ?? onMutated)(); }} />
      )}
      <RecordDetailLayout
        code={account.erpBpCode ? `ERP ${account.erpBpCode}` : ''}
        title={account.name}
        subtitle={formatAccountIdentity({
          ...account,
          partnerKinds: account.partnerKinds ?? [...new Set((detail?.partners ?? []).map(link => link.kind))],
        })}
        status={
          <StatusPill tone={ACCOUNT_GRADE_TONES[account.grade]}>
            {account.grade} 级 · {ACCOUNT_STATUS_LABELS[account.status]}
          </StatusPill>
        }
        metric={historicalDealAmount > 0 ? formatClosedDeals(account) : undefined}
        onBack={onBack}
        backLabel="返回客户列表"
        actions={
          !writeDisabled ? (
            <div className="sw-crm-inline-row">
              <Button variant="outline" size="sm" disabled={editing || loading || account.id !== accountId}
                onClick={() => setReturnId(account.id)}>退回公海</Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setDraft(draftFromAccount(account));
                  setEditing(prev => !prev);
                  setEditError(null);
                }}
              >
                {editing ? '取消编辑' : '编辑主档'}
              </Button>
            </div>
          ) : (
            <StatusPill tone={ACCOUNT_STATUS_TONES[account.status]}>只读模式</StatusPill>
          )
        }
        properties={leftProperties}
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        related={
          <div className="sw-crm-stack">
            <AccountContactsSection
              accountId={account.id}
              contacts={contacts}
              loading={loading}
              readOnly={readOnly}
              canEdit={canEdit}
              onChanged={() => {
                setReloadTick(n => n + 1);
                onMutated();
              }}
            />

            <RelatedRecordsSection
              title="合作生态"
              count={partnerItems.length}
              emptyText="暂无关联合作伙伴"
              items={partnerItems}
            />

            <RelatedRecordsSection
              title="ERP 历史订单与近 180 天应收"
              count={erpItems.length}
              items={erpItems}
            />
          </div>
        }
      />
    </div>
  );
}
