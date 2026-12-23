import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  RecordDetailLayout,
  RelatedRecordsSection,
  TimelineList,
  type RecordDetailTab,
  type RelatedRecordItem,
  type TimelineItem,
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
import { OWNERSHIP_TYPES, type OwnershipType } from '../../shared/account-domain';
import {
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
  buildAccountAiSummary,
  buildAccountTimeline,
  formatAccountOwner,
  formatCurrencyAmount,
  formatPoolProtection,
  ISOLATION_LABELS,
  OWNERSHIP_LABELS,
  PARTNER_KIND_LABELS,
} from '../account-helpers';
import { formatProductLineLabel, formatShortDate } from '../lead-helpers';
import { AccountContactsSection } from './AccountContactsSection';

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
  onMutated(updated?: AccountRecord): void;
}

export function AccountFullDetailPanel({
  accountId,
  initialAccount,
  readOnly,
  canEdit,
  onBack,
  onMutated,
}: AccountFullDetailPanelProps) {
  const [detail, setDetail] = useState<AccountDetailResponse | null>(null);
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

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

  const account = detail?.account ?? initialAccount;
  const writeDisabled = readOnly || !canEdit || account?.status === 'merged';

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

  function toTimelineItems(entries: typeof timelineEntries): TimelineItem[] {
    return entries.map(entry => ({
      id: entry.id,
      status: entry.status,
      actor: entry.actor,
      role: entry.role,
      time: entry.time,
      dateTime: entry.dateTime,
      detail: <CollapsibleTimelineText text={entry.fullText} />,
    }));
  }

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
      content: <TimelineList items={toTimelineItems(timelineEntries)} label="客户全部动态时间轴" />,
    },
    {
      id: 'follow',
      label: '跟进记录',
      count: followEntries.length,
      content: <TimelineList items={toTimelineItems(followEntries)} label="客户跟进记录" />,
    },
    {
      id: 'deal',
      label: '商机实账',
      count: dealEntries.length,
      content: <TimelineList items={toTimelineItems(dealEntries)} label="商机与实账动态" />,
    },
    {
      id: 'relation',
      label: '主档协作',
      count: relationEntries.length,
      content: <TimelineList items={toTimelineItems(relationEntries)} label="主档与协作变更" />,
    },
  ];

  const partnerItems: RelatedRecordItem[] = (detail?.partners ?? []).map(link => ({
    id: `${link.partnerId}-${link.kind}`,
    title: link.partner.masked ? '受限合作方（已脱敏）' : (link.partner.name ?? `客户 #${link.partnerId}`),
    meta: `${PARTNER_KIND_LABELS[link.kind]}${link.notes ? ` · ${link.notes}` : ''}`,
    status: { label: PARTNER_KIND_LABELS[link.kind], tone: 'info' },
  }));

  const erpItems: RelatedRecordItem[] = [
    {
      id: `erp-history-${account.id}`,
      code: account.erpSummary.bpCode ?? '未绑定 ERP',
      title: `历史累计成交 ${formatCurrencyAmount(account.erpSummary.historicalDealAmount)}`,
      meta: `最近成交：${formatShortDate(account.erpSummary.lastDealAt)} · 只读实账穿透`,
      status: { label: '只读', tone: 'neutral' },
    },
    {
      id: `erp-active-${account.id}`,
      title: `在途关联商机 ${account.erpSummary.activeDealCount} 笔`,
      meta: `公海状态：${formatPoolProtection(account)}`,
      status: {
        label: account.erpSummary.activeDealCount > 0 ? '推进中' : '暂无在途',
        tone: account.erpSummary.activeDealCount > 0 ? 'ok' : 'quiet',
      },
    },
    {
      id: `erp-receivable-${account.id}`,
      title: `近 180 天应收 ${formatCurrencyAmount(account.erpSummary.receivable180d ?? 0)}`,
      meta: '来源于 ERP 实账只读同步，禁止前台直接改写',
      status: { label: 'ERP 只读', tone: 'info' },
    },
  ];

  const leftProperties = [
    {
      id: 'ai-summary',
      title: 'AI 10 秒近况速览',
      content: (
        <div className="sw-crm-stack" data-slot="full-detail-ai-summary">
          <p className="sw-crm-summary-text">{buildAccountAiSummary(account, contacts.length)}</p>
          {account.isolation && (
            <StatusPill tone="warn">{ISOLATION_LABELS[account.isolation]}</StatusPill>
          )}
        </div>
      ),
    },
    {
      id: 'master-profile',
      title: '静态主档与原地编辑',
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
            <dl className="sw-crm-kv-grid">
              <div className="sw-crm-kv-item">
                <dt>签约法人</dt>
                <dd>{account.legalEntityName}</dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>股权类型</dt>
                <dd>{OWNERSHIP_LABELS[account.ownershipType]}</dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>所属产线</dt>
                <dd>{formatProductLineLabel(account.productLine)}</dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>负责人</dt>
                <dd>{formatAccountOwner(account)}</dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>BG / BU</dt>
                <dd>
                  {[account.bgName, account.buName].filter(Boolean).join(' / ') || '未分组'}
                </dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>ERP 编码</dt>
                <dd className="sw-crm-num">{account.erpBpCode ?? '未绑定'}</dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>上级集团</dt>
                <dd>
                  {detail?.parent
                    ? detail.parent.masked
                      ? '跨区集团（已脱敏）'
                      : (detail.parent.name ?? detail.parent.id)
                    : account.isGroup
                      ? '集团根节点'
                      : '独立主体'}
                </dd>
              </div>
              <div className="sw-crm-kv-item">
                <dt>末次跟进</dt>
                <dd>{formatShortDate(account.lastFollowAt)}</dd>
              </div>
            </dl>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="sw-crm-full-detail-shell" data-slot="account-full-detail-panel">
      <RecordDetailLayout
        code={account.accountCode}
        title={account.name}
        subtitle={`${account.legalEntityName} · ${formatProductLineLabel(account.productLine)}`}
        status={
          <StatusPill tone={ACCOUNT_GRADE_TONES[account.grade]}>
            {account.grade} 级 · {ACCOUNT_STATUS_LABELS[account.status]}
          </StatusPill>
        }
        metric={formatCurrencyAmount(account.erpSummary.historicalDealAmount)}
        onBack={onBack}
        backLabel="返回客户列表"
        actions={
          !writeDisabled ? (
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
              title="关联商机与合作生态"
              count={account.erpSummary.activeDealCount + partnerItems.length}
              emptyText="暂无关联合作伙伴，在途商机与 ERP 实账见下方只读穿透"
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
