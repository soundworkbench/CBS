import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  Input,
  Select,
  StatusPill,
  Textarea,
} from '@soundworkbench/workbench-kit/patterns';
import { BLOCKER_PRIORITIES, isClosed, type BlockerPriority, type DealStage } from '../../shared/deal-domain';
import {
  accountDetailPath,
  batchTransferAccounts,
  createBlocker,
  createDeal,
  CrmApiError,
  dealDetailPath,
  makeEventKey,
  mergeAccounts,
  previewMergeAccounts,
  type AccountDetailResponse,
  type AccountRecord,
  type AccountTreeNode,
  type AccountTreeRoot,
  type DealRecord,
  type MergePreviewResponse,
} from '../api';
import {
  formatCurrencyAmount,
  ISOLATION_LABELS,
  MERGE_BLOCKER_LABELS,
  PARTNER_KIND_LABELS,
} from '../account-helpers';
import { DEAL_STAGE_LABELS } from '../deal-helpers';

const DAY_MS = 86_400_000;

const MINI_STAGES = [
  { key: 'initial', label: '初步' },
  { key: 'discovery', label: '需求' },
  { key: 'solution', label: '方案' },
  { key: 'quote', label: '样机' },
  { key: 'negotiation', label: '商务' },
] as const;

function miniStageIndex(stage: DealStage): number {
  switch (stage) {
    case 'discovery':
      return 1;
    case 'solution':
      return 2;
    case 'quote':
      return 3;
    case 'negotiation':
      return 4;
    case 'won':
      return 4;
    default:
      return 0;
  }
}

function dealStayDays(deal: DealRecord): number {
  if (deal.health && Number.isFinite(deal.health.stageWorkdays)) {
    return Math.max(0, deal.health.stageWorkdays);
  }
  const entered = Date.parse(deal.stageEnteredAt || deal.updatedAt || deal.createdAt);
  if (Number.isNaN(entered)) return 0;
  return Math.max(0, Math.floor((Date.now() - entered) / DAY_MS));
}

export interface AccountOpenDealsSectionProps {
  deals: readonly DealRecord[];
  loading: boolean;
  canCreate: boolean;
  onCreateClick(): void;
}

export function AccountOpenDealsSection({
  deals,
  loading,
  canCreate,
  onCreateClick,
}: AccountOpenDealsSectionProps) {
  const openDeals = deals.filter(deal => !isClosed(deal.stage));

  return (
    <section
      className="sw-crm-drawer-section sw-crm-cockpit-block"
      data-slot="account-open-deals-section"
      aria-label="在跟商机"
    >
      <div className="sw-crm-drawer-heading">
        <span>在跟商机（{openDeals.length}）</span>
        {canCreate && (
          <Button type="button" variant="outline" size="sm" onClick={onCreateClick}>
            + 新建商机
          </Button>
        )}
      </div>

      {loading ? (
        <div className="sw-crm-cell-sub">正在加载在途商机…</div>
      ) : openDeals.length === 0 ? (
        <div className="sw-crm-cockpit-empty">
          <span className="sw-crm-cell-sub">当前暂无在途商机</span>
          {canCreate && (
            <Button type="button" variant="outline" size="sm" onClick={onCreateClick}>
              + 新建商机
            </Button>
          )}
        </div>
      ) : (
        <div className="sw-crm-open-deal-list">
          {openDeals.map(deal => {
            const activeIdx = miniStageIndex(deal.stage);
            const days = dealStayDays(deal);
            return (
              <div key={deal.id} className="sw-crm-open-deal-card" data-deal-id={deal.id}>
                <div className="sw-crm-open-deal-top">
                  <a
                    href={dealDetailPath(deal.id)}
                    className="sw-crm-name-link sw-crm-open-deal-name"
                    title={deal.name}
                  >
                    {deal.name}
                  </a>
                  <strong className="sw-crm-num sw-crm-open-deal-amount">
                    {formatCurrencyAmount(deal.amount)}
                  </strong>
                </div>
                <div className="sw-crm-open-deal-meta sw-crm-cell-sub sw-crm-num">
                  <span>
                    {DEAL_STAGE_LABELS[deal.stage]} · 停留 {days} 天
                  </span>
                  {Boolean(deal.openBlockerCount) && (
                    <StatusPill tone="warn">卡点 {deal.openBlockerCount}</StatusPill>
                  )}
                </div>
                <div
                  className="sw-crm-mini-stage-bar"
                  role="list"
                  aria-label={`${deal.name} 阶段进度`}
                >
                  {MINI_STAGES.map((step, idx) => (
                    <div
                      key={step.key}
                      role="listitem"
                      className="sw-crm-mini-stage-step"
                      data-state={idx < activeIdx ? 'done' : idx === activeIdx ? 'current' : 'upcoming'}
                    >
                      <span className="sw-crm-mini-stage-seg" aria-hidden />
                      <span className="sw-crm-mini-stage-label">{step.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface HierarchyRow {
  id: string;
  accountId: string | null;
  name: string;
  tier: 0 | 1 | 2;
  tag: string;
  tagTone: 'info' | 'neutral' | 'warn';
  current: boolean;
  masked?: boolean;
}

function collectTreeLeaves(node: AccountTreeNode): Array<{
  id: string;
  name: string;
  buName: string | null;
  isolation: AccountRecord['isolation'];
}> {
  const out: Array<{
    id: string;
    name: string;
    buName: string | null;
    isolation: AccountRecord['isolation'];
  }> = [];
  for (const acc of node.accounts) {
    out.push({
      id: acc.id,
      name: acc.name,
      buName: node.level === 'bu' ? node.name : null,
      isolation: acc.isolation,
    });
  }
  for (const child of node.children) {
    out.push(...collectTreeLeaves(child));
  }
  return out;
}

function buildHierarchyRows(
  account: AccountRecord,
  detail: AccountDetailResponse | null,
  roots: readonly AccountTreeRoot[],
): HierarchyRow[] {
  const rows: HierarchyRow[] = [];
  const seen = new Set<string>();

  const pushUnique = (row: HierarchyRow) => {
    const key = row.accountId ? `acct:${row.accountId}:${row.tag}` : `node:${row.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };

  if (roots.length > 0) {
    const root = roots[0];
    const isGroupRoot = root.level === 'group' || root.children.length > 0 || Boolean(account.parentGroupId);
    if (isGroupRoot) {
      pushUnique({
        id: `root-${root.id ?? 'masked'}`,
        accountId: root.masked ? null : root.id,
        name: root.masked ? '跨区集团（已脱敏）' : (root.name ?? account.name),
        tier: 0,
        tag: '母集团',
        tagTone: 'info',
        current: Boolean(root.id && root.id === account.id),
        masked: root.masked,
      });

      const leaves = root.children.flatMap(collectTreeLeaves);
      for (const leaf of leaves.slice(0, 8)) {
        const isCurrent = leaf.id === account.id;
        const isSubUnit = Boolean(leaf.buName || leaf.isolation);
        pushUnique({
          id: `leaf-${leaf.id}`,
          accountId: leaf.id,
          name: leaf.name,
          tier: isSubUnit ? 2 : 1,
          tag: leaf.isolation ? ISOLATION_LABELS[leaf.isolation] : leaf.buName ? '终端事业部' : '签约法人',
          tagTone: leaf.isolation ? 'warn' : 'neutral',
          current: isCurrent,
        });
      }
    } else {
      pushUnique({
        id: `self-${account.id}`,
        accountId: account.id,
        name: account.name,
        tier: 1,
        tag: account.isolation ? ISOLATION_LABELS[account.isolation] : '签约法人',
        tagTone: account.isolation ? 'warn' : 'neutral',
        current: true,
      });
    }
  } else {
    // Fallback when tree API is empty or unavailable
    if (detail?.parent) {
      pushUnique({
        id: `parent-${detail.parent.id}`,
        accountId: detail.parent.masked ? null : detail.parent.id,
        name: detail.parent.masked ? '跨区集团（已脱敏）' : (detail.parent.name ?? '上级集团'),
        tier: 0,
        tag: '母集团',
        tagTone: 'info',
        current: false,
        masked: detail.parent.masked,
      });
    }
    pushUnique({
      id: `self-${account.id}`,
      accountId: account.id,
      name: account.name,
      tier: account.isGroup ? 0 : detail?.parent ? 1 : 1,
      tag: account.isGroup ? '母集团' : account.isolation ? ISOLATION_LABELS[account.isolation] : '签约法人',
      tagTone: account.isGroup ? 'info' : account.isolation ? 'warn' : 'neutral',
      current: true,
    });
    if (account.buName) {
      pushUnique({
        id: `bu-${account.id}`,
        accountId: null,
        name: account.buName,
        tier: 2,
        tag: '终端事业部',
        tagTone: 'neutral',
        current: false,
      });
    }
  }

  // Append proxy / partner integrators & distributors as tier 2
  for (const link of detail?.partners ?? []) {
    pushUnique({
      id: `partner-${link.partnerId}-${link.kind}`,
      accountId: link.partner.masked ? null : link.partner.id,
      name: link.partner.masked ? '受限合作方（已脱敏）' : (link.partner.name?.trim() || '未命名合作方'),
      tier: 2,
      tag: link.kind === 'integrator' ? '集成商' : PARTNER_KIND_LABELS[link.kind],
      tagTone: 'info',
      current: false,
      masked: link.partner.masked,
    });
  }

  return rows;
}

export interface AccountHierarchyPathSectionProps {
  account: AccountRecord;
  detail: AccountDetailResponse | null;
  roots: readonly AccountTreeRoot[];
  onNavigateAccount(event: React.MouseEvent, targetId: string, href: string): void;
}

export function AccountHierarchyPathSection({
  account,
  detail,
  roots,
  onNavigateAccount,
}: AccountHierarchyPathSectionProps) {
  const rows = buildHierarchyRows(account, detail, roots);

  return (
    <section
      className="sw-crm-drawer-section sw-crm-cockpit-block"
      data-slot="account-hierarchy-path-section"
      aria-label="三层签约主体与代采路径"
    >
      <div className="sw-crm-drawer-heading">
        <span>三层签约主体与代采路径</span>
      </div>

      <ul className="sw-crm-hierarchy-tree" role="list">
        {rows.map(row => {
          const href = row.accountId ? accountDetailPath(row.accountId) : null;
          const clickable = Boolean(row.accountId && href && !row.current && !row.masked);
          return (
            <li
              key={row.id}
              className="sw-crm-hierarchy-node"
              data-tier={row.tier}
              data-current={row.current ? 'true' : 'false'}
            >
              <span className="sw-crm-hierarchy-branch" aria-hidden>
                {row.tier > 0 ? '└' : '●'}
              </span>
              {clickable && row.accountId && href ? (
                <a
                  href={href}
                  className="sw-crm-name-link sw-crm-hierarchy-label"
                  title={row.name}
                  onClick={event => onNavigateAccount(event, row.accountId!, href)}
                >
                  {row.name}
                </a>
              ) : (
                <span className="sw-crm-hierarchy-label" title={row.name}>
                  {row.name}
                </span>
              )}
              <StatusPill tone={row.tagTone}>{row.tag}</StatusPill>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Quick Action Modals (Create Deal / Create Blocker / Transfer / Merge)     */
/* -------------------------------------------------------------------------- */

export function AccountCreateDealDialog({
  open,
  account,
  onClose,
  onCreated,
}: {
  open: boolean;
  account: AccountRecord;
  onClose(): void;
  onCreated(deal: DealRecord): void;
}) {
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [expectedEndDate, setExpectedEndDate] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setAmount('');
    setExpectedEndDate('');
    setNextAction('');
    setError(null);
    setBusy(false);
  }, [open, account.id]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError('请填写商机名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await createDeal({
        eventKey: makeEventKey('acct_deal'),
        accountId: account.id,
        name: name.trim(),
        productLine: account.productLine,
        amount: amount.trim() || undefined,
        expectedEndDate: expectedEndDate ? new Date(expectedEndDate).toISOString() : undefined,
        nextAction: nextAction.trim() || undefined,
      });
      onCreated(res.deal);
      onClose();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '新建商机失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="新建客户商机">
        <DialogHeader>
          <DialogTitle>新建商机</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="sw-crm-stack">
          <p className="sw-crm-summary-text">归属客户：{account.name}</p>
          {error && <Alert variant="destructive">{error}</Alert>}
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">商机名称 *</span>
            <Input
              aria-label="商机名称"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="如：产线声学检测扩容项目"
              disabled={busy}
            />
          </label>
          <div className="sw-crm-deal-two-col">
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">预估金额（元）</span>
              <Input
                aria-label="预估金额"
                type="number"
                min={0}
                step="0.01"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="0"
                disabled={busy}
              />
            </label>
            <label className="sw-crm-field">
              <span className="sw-crm-field-label">预计结单日期</span>
              <Input
                aria-label="预计结单日期"
                type="date"
                value={expectedEndDate}
                onChange={e => setExpectedEndDate(e.target.value)}
                disabled={busy}
              />
            </label>
          </div>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">下一步行动</span>
            <Input
              aria-label="下一步行动"
              value={nextAction}
              onChange={e => setNextAction(e.target.value)}
              placeholder="如：安排技术交流确认方案边界"
              disabled={busy}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" variant="outline" disabled={busy}>
              {busy ? '创建中…' : '确认创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const BLOCKER_PRIORITY_OPTIONS = BLOCKER_PRIORITIES.map(p => ({
  value: p,
  label: p === 'high' ? '高优先' : p === 'medium' ? '中优先' : '低优先',
}));

export function AccountCreateBlockerDialog({
  open,
  openDeals,
  onClose,
  onCreated,
}: {
  open: boolean;
  openDeals: readonly DealRecord[];
  onClose(): void;
  onCreated(): void;
}) {
  const [dealId, setDealId] = useState(openDeals[0]?.id ?? '');
  const [title, setTitle] = useState('');
  const [targetDepartment, setTargetDepartment] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<BlockerPriority>('medium');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDealId(openDeals[0]?.id ?? '');
    setTitle('');
    setTargetDepartment('');
    setAssigneeId('');
    setDueDate('');
    setPriority('medium');
    setDescription('');
    setError(null);
    setBusy(false);
  }, [open, openDeals]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!dealId) {
      setError('请先为该客户创建在途商机后再挂跨部门卡点');
      return;
    }
    if (!title.trim() || !targetDepartment.trim() || !assigneeId.trim() || !dueDate) {
      setError('请完整填写卡点标题、协助部门、处理人编号与约定解决日期');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createBlocker({
        dealId,
        title: title.trim(),
        targetDepartment: targetDepartment.trim(),
        assigneeId: assigneeId.trim(),
        dueDate: new Date(dueDate).toISOString(),
        priority,
        description: description.trim() || null,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '挂起跨部门卡点失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  const dealOptions = openDeals.map(d => ({ value: d.id, label: d.name }));

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="挂跨部门卡点">
        <DialogHeader>
          <DialogTitle>挂跨部门卡点</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="sw-crm-stack">
          {error && <Alert variant="destructive">{error}</Alert>}
          {openDeals.length === 0 ? (
            <p className="sw-crm-summary-text">当前客户暂无在途商机，请先点击「建商机」后再挂跨部门卡点。</p>
          ) : (
            <>
              <div className="sw-crm-field">
                <span className="sw-crm-field-label">关联在途商机 *</span>
                <Select
                  label="关联在途商机"
                  value={dealId}
                  onValueChange={setDealId}
                  options={dealOptions}
                  disabled={busy}
                />
              </div>
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">卡点标题 *</span>
                <Input
                  aria-label="卡点标题"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="如：需研发确认非标接口参数"
                  disabled={busy}
                />
              </label>
              <div className="sw-crm-deal-two-col">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">协助部门 *</span>
                  <Input
                    aria-label="协助部门"
                    value={targetDepartment}
                    onChange={e => setTargetDepartment(e.target.value)}
                    placeholder="如：研发部"
                    disabled={busy}
                  />
                </label>
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">处理人编号 *</span>
                  <Input
                    aria-label="处理人编号"
                    value={assigneeId}
                    onChange={e => setAssigneeId(e.target.value)}
                    placeholder="输入成员编号"
                    disabled={busy}
                  />
                </label>
              </div>
              <div className="sw-crm-deal-two-col">
                <label className="sw-crm-field">
                  <span className="sw-crm-field-label">约定解决日期 *</span>
                  <Input
                    aria-label="约定解决日期"
                    type="date"
                    value={dueDate}
                    onChange={e => setDueDate(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <div className="sw-crm-field">
                  <span className="sw-crm-field-label">优先级</span>
                  <Select
                    label="卡点优先级"
                    value={priority}
                    onValueChange={val => setPriority(val as BlockerPriority)}
                    options={BLOCKER_PRIORITY_OPTIONS}
                    disabled={busy}
                  />
                </div>
              </div>
              <label className="sw-crm-field">
                <span className="sw-crm-field-label">卡点说明</span>
                <Textarea
                  aria-label="卡点说明"
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="简述需要配合的事项与交付物"
                  disabled={busy}
                />
              </label>
            </>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            {openDeals.length > 0 && (
              <Button type="submit" variant="outline" disabled={busy}>
                {busy ? '提交中…' : '确认挂卡点'}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AccountTransferDialog({
  open,
  account,
  onClose,
  onTransferred,
}: {
  open: boolean;
  account: AccountRecord;
  onClose(): void;
  onTransferred(): void;
}) {
  const [ownerId, setOwnerId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setOwnerId('');
    setReason('');
    setError(null);
    setBusy(false);
  }, [open, account.id]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!ownerId.trim() || !reason.trim()) {
      setError('请填写目标负责人编号与交接原因');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await batchTransferAccounts({
        items: [{ accountId: account.id, version: account.version }],
        ownerId: ownerId.trim(),
        reason: reason.trim(),
      });
      onTransferred();
      onClose();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '交接负责人失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="交接客户负责人">
        <DialogHeader>
          <DialogTitle>交接负责人</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="sw-crm-stack">
          <p className="sw-crm-summary-text">客户：{account.name}</p>
          {error && <Alert variant="destructive">{error}</Alert>}
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">目标负责人编号 *</span>
            <Input
              aria-label="目标负责人编号"
              value={ownerId}
              onChange={e => setOwnerId(e.target.value)}
              placeholder="输入接收成员编号"
              disabled={busy}
            />
          </label>
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">交接原因 *</span>
            <Textarea
              aria-label="交接原因"
              rows={2}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="如：区域与产线职责调整"
              disabled={busy}
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            <Button type="submit" variant="outline" disabled={busy}>
              {busy ? '交接中…' : '确认交接'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function AccountMergeDialog({
  open,
  account,
  onClose,
  onMerged,
}: {
  open: boolean;
  account: AccountRecord;
  onClose(): void;
  onMerged(targetAccount: AccountRecord): void;
}) {
  const [targetId, setTargetId] = useState('');
  const [preview, setPreview] = useState<MergePreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTargetId('');
    setPreview(null);
    setError(null);
    setBusy(false);
  }, [open, account.id]);

  async function handlePreview() {
    if (!targetId.trim()) {
      setError('请填写目标主档客户编号');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await previewMergeAccounts({ sourceId: account.id, targetId: targetId.trim() });
      setPreview(res);
    } catch (err) {
      setPreview(null);
      setError(err instanceof CrmApiError ? err.message : '合并预检失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmMerge() {
    if (!preview || !preview.allowed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await mergeAccounts({
        sourceId: preview.source.id,
        targetId: preview.target.id,
        sourceVersion: preview.source.version,
        targetVersion: preview.target.version,
      });
      onMerged(res.account);
      onClose();
    } catch (err) {
      setError(err instanceof CrmApiError ? err.message : '客户合并失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
      <DialogContent aria-label="合并客户主档">
        <DialogHeader>
          <DialogTitle>合并客户主档</DialogTitle>
        </DialogHeader>
        <div className="sw-crm-stack">
          <p className="sw-crm-summary-text">源客户：{account.name}（合并后将归档并迁移联系人与线索）</p>
          {error && <Alert variant="destructive">{error}</Alert>}
          <div className="sw-crm-create-row2">
            <Input
              aria-label="目标客户编号"
              value={targetId}
              onChange={e => setTargetId(e.target.value)}
              placeholder="输入目标保留客户编号"
              disabled={busy}
            />
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handlePreview()}>
              预检
            </Button>
          </div>
          {preview && (
            <div className="sw-crm-surface sw-crm-stack">
              <div className="sw-crm-inline-row">
                <strong>目标：{preview.target.name}</strong>
                <StatusPill tone={preview.allowed ? 'ok' : 'danger'}>
                  {preview.allowed ? '允许合并' : '存在阻断项'}
                </StatusPill>
              </div>
              {preview.blockers.length > 0 ? (
                <ul className="sw-crm-stack" style={{ margin: 0, paddingLeft: 18 }}>
                  {preview.blockers.map(code => (
                    <li key={code} className="sw-crm-cell-sub">
                      {MERGE_BLOCKER_LABELS[code] ?? code}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="sw-crm-cell-sub">
                  将迁移 {preview.migration.contacts} 位联系人、{preview.migration.leads} 条线索与{' '}
                  {preview.migration.collaborators} 位协作成员。
                </p>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              取消
            </Button>
            {preview?.allowed && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void handleConfirmMerge()}
              >
                {busy ? '合并中…' : '确认合并'}
              </Button>
            )}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
