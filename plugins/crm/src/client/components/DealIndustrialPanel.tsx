import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  CellEmpty,
  CellText,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { Check, Maximize2, Minimize2 } from 'lucide-react';
import { isClosed, type DealSettings, type Milestone } from '../../shared/deal-domain';
import { updateDeal, updateMilestone, type DealRecord } from '../api';
import {
  computeIndustrialKpis,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  isMissingPlaybookNodes,
  isStuckAtTechnicalStep,
  needsPlaybookMilestones,
} from '../deal-helpers';
import { formatShortDate } from '../lead-helpers';

export interface DealIndustrialViewProps {
  deals: readonly DealRecord[];
  settings: DealSettings;
  blockerCountByDeal: Readonly<Record<string, number>>;
  canWrite: boolean;
  readOnly: boolean;
  onSelectDeal(deal: DealRecord): void;
  onDealUpdated(deal: DealRecord): void;
}

interface MilestoneNodeButtonProps {
  deal: DealRecord;
  step: Milestone;
  index: number;
  disabled: boolean;
  onSaved(deal: DealRecord): void;
  onError(message: string): void;
}

function MilestoneNodeButton({
  deal,
  step,
  index,
  disabled,
  onSaved,
  onError,
}: MilestoneNodeButtonProps) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(step.done);
  const [note, setNote] = useState(step.note ?? '');
  const [saving, setSaving] = useState(false);

  async function handleSave(nextDone: boolean) {
    setSaving(true);
    try {
      const res = await updateMilestone({
        dealId: deal.id,
        version: deal.version,
        key: step.key,
        done: nextDone,
        note: note.trim() || null,
      });
      onSaved(res.deal);
      setOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : '更新节点状态失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (next) {
          setDone(step.done);
          setNote(step.note ?? '');
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="sw-crm-milestone-node"
          data-done={step.done ? 'true' : 'false'}
          aria-label={`${deal.name} 节点 ${index + 1} ${step.label}（${step.done ? '已完成' : '未完成'}）`}
          onClick={event => event.stopPropagation()}
        >
          <span className="sw-crm-milestone-circle" aria-hidden="true">
            {step.done ? <Check size={11} /> : index + 1}
          </span>
          <span className="sw-crm-milestone-label">{step.label}</span>
          {step.doneAt && (
            <span className="sw-crm-milestone-date">{formatShortDate(step.doneAt)}</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="sw-crm-milestone-popover"
        onClick={event => event.stopPropagation()}
      >
        <div className="sw-crm-stack">
          <div className="sw-crm-drawer-heading">
            <span>
              第 {index + 1} 步 · {step.label}
            </span>
            <StatusPill tone={step.done ? 'ok' : 'neutral'}>
              {step.done ? '已完成' : '待推进'}
            </StatusPill>
          </div>
          {step.doneAt && (
            <span className="sw-crm-cell-sub">完成日期：{formatShortDate(step.doneAt)}</span>
          )}
          <label className="sw-crm-field">
            <span className="sw-crm-field-label">节点进展备注</span>
            <Input
              aria-label={`${step.label}节点备注`}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="记录关键联系人、技术结论或日期"
              disabled={disabled || saving}
            />
          </label>
          <div className="sw-crm-inline-row">
            <Button
              type="button"
              size="sm"
              variant={done ? 'outline' : 'default'}
              disabled={disabled || saving}
              onClick={() => handleSave(!done)}
            >
              {saving ? '保存中…' : done ? '标记未完成' : '标记已完成'}
            </Button>
            {note.trim() !== (step.note ?? '') && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || saving}
                onClick={() => handleSave(done)}
              >
                仅存备注
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function DealIndustrialView({
  deals,
  settings,
  blockerCountByDeal,
  canWrite,
  readOnly,
  onSelectDeal,
  onDealUpdated,
}: DealIndustrialViewProps) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [onlyStuckTech, setOnlyStuckTech] = useState(false);
  const [teamFilter, setTeamFilter] = useState('__all__');
  const [meetingMode, setMeetingMode] = useState(false);
  const [backfillBusyId, setBackfillBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const kpis = useMemo(
    () => computeIndustrialKpis(deals, settings, blockerCountByDeal),
    [deals, settings, blockerCountByDeal],
  );

  const teamOptions = useMemo(() => {
    const unique = [...new Set(deals.map(d => d.team).filter(Boolean))];
    return [{ value: '__all__', label: '全部组别' }, ...unique.map(t => ({ value: t, label: t }))];
  }, [deals]);

  const filteredDeals = useMemo(() => {
    return deals.filter(deal => {
      if (teamFilter !== '__all__' && deal.team !== teamFilter) return false;
      if (onlyMissing && !isMissingPlaybookNodes(deal, settings)) return false;
      if (onlyStuckTech && !isStuckAtTechnicalStep(deal)) return false;
      return true;
    });
  }, [deals, teamFilter, onlyMissing, onlyStuckTech, settings]);

  const thresholdWan = Math.round(settings.playbook.aboveAmount / 10_000);
  const writeDisabled = readOnly || !canWrite;

  async function handleBackfillNodes(deal: DealRecord) {
    setBackfillBusyId(deal.id);
    setError(null);
    try {
      // Backend deriveDeal automatically populates missing playbook milestones on updateDeal when amount > aboveAmount.
      const res = await updateDeal({
        dealId: deal.id,
        version: deal.version,
        name: deal.name,
      });
      onDealUpdated(res.deal);
    } catch (err) {
      setError(err instanceof Error ? err.message : '补建六步节点失败，请稍后重试');
    } finally {
      setBackfillBusyId(null);
    }
  }

  return (
    <div
      className="sw-crm-stack sw-crm-industrial-view"
      data-testid="deal-industrial-view"
      data-meeting-mode={meetingMode ? 'true' : 'false'}
    >
      {/* 顶部 4 格无框 KPI 指标条 */}
      <div className="sw-crm-industrial-kpis" role="region" aria-label="工业大单关键指标">
        <div className="sw-crm-industrial-kpi">
          <span className="sw-crm-kpi-label">在途工业大单总额</span>
          <strong className="sw-crm-kpi-value sw-crm-num">
            {formatDealMoney(kpis.openLargeTotalAmount)}
          </strong>
        </div>
        <div className="sw-crm-industrial-kpi">
          <span className="sw-crm-kpi-label">推进至 ④技术交流及以上占比</span>
          <strong className="sw-crm-kpi-value sw-crm-num">{kpis.techRatioPercent}%</strong>
        </div>
        <div className="sw-crm-industrial-kpi">
          <span className="sw-crm-kpi-label">&gt;{thresholdWan}万漏建节点预警</span>
          <strong className="sw-crm-kpi-value sw-crm-num">{kpis.missingNodeCount} 笔</strong>
        </div>
        <div className="sw-crm-industrial-kpi">
          <span className="sw-crm-kpi-label">活跃跨部门卡点</span>
          <strong className="sw-crm-kpi-value sw-crm-num">{kpis.activeBlockerCount} 项</strong>
        </div>
      </div>

      {/* 工具栏快筛 + 周会投屏模式 */}
      <div className="sw-crm-toolbar-row">
        <div className="sw-crm-inline-row">
          <Button
            type="button"
            size="sm"
            variant={onlyMissing ? 'secondary' : 'outline'}
            aria-pressed={onlyMissing}
            onClick={() => setOnlyMissing(prev => !prev)}
          >
            漏建节点 (&gt;{thresholdWan}万)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={onlyStuckTech ? 'secondary' : 'outline'}
            aria-pressed={onlyStuckTech}
            onClick={() => setOnlyStuckTech(prev => !prev)}
          >
            卡在 ④技术交流
          </Button>
          <div className="sw-crm-industrial-team-select">
            <Select
              label="按组别筛选"
              value={teamFilter}
              onValueChange={setTeamFilter}
              options={teamOptions}
            />
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant={meetingMode ? 'secondary' : 'outline'}
          aria-pressed={meetingMode}
          onClick={() => setMeetingMode(prev => !prev)}
        >
          {meetingMode ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
          <span>{meetingMode ? '退出周会投屏' : '周会投屏'}</span>
        </Button>
      </div>

      {error && <Alert variant="destructive">{error}</Alert>}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>商机与金额</TableHead>
            <TableHead>工业六步推进节点</TableHead>
            <TableHead>本周进展与预测</TableHead>
            <TableHead>跨部门卡点</TableHead>
            <TableHead>阶段与结单</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filteredDeals.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5}>
                <CellText>当前筛选条件下暂无工业推进商机</CellText>
              </TableCell>
            </TableRow>
          ) : (
            filteredDeals.map(deal => {
              const largeDeal = needsPlaybookMilestones(deal, settings);
              const missingNodes = isMissingPlaybookNodes(deal, settings);
              const blockerCount = blockerCountByDeal[deal.id] ?? deal.openBlockerCount ?? 0;
              const nodeDisabled = writeDisabled || isClosed(deal.stage);

              return (
                <TableRow
                  key={deal.id}
                  onClick={() => onSelectDeal(deal)}
                  className="sw-crm-clickable-row"
                >
                  <TableCell>
                    <div className="sw-crm-cell-stack">
                      <button
                        type="button"
                        className="sw-crm-name-link"
                        onClick={event => {
                          event.stopPropagation();
                          onSelectDeal(deal);
                        }}
                      >
                        {deal.name}
                      </button>
                      <span className="sw-crm-cell-sub sw-crm-num">
                        {formatDealAccountLabel(deal)} · {formatDealMoney(deal.amount)} ·{' '}
                        {formatDealOwnerLabel(deal)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {!largeDeal ? (
                      <CellText>常规商机（&le;{thresholdWan}万免六步）</CellText>
                    ) : missingNodes ? (
                      <div className="sw-crm-inline-row">
                        <StatusPill tone="warn">漏建节点</StatusPill>
                        {!nodeDisabled && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={backfillBusyId === deal.id}
                            onClick={event => {
                              event.stopPropagation();
                              void handleBackfillNodes(deal);
                            }}
                          >
                            {backfillBusyId === deal.id ? '补建中…' : '补建节点'}
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div
                        className="sw-crm-milestone-track"
                        role="group"
                        aria-label={`${deal.name} 工业六步节点`}
                      >
                        {deal.milestones.map((step, idx) => (
                          <React.Fragment key={step.key}>
                            {idx > 0 && (
                              <span
                                className="sw-crm-milestone-connector"
                                data-done={deal.milestones[idx - 1]?.done ? 'true' : 'false'}
                                aria-hidden="true"
                              />
                            )}
                            <MilestoneNodeButton
                              deal={deal}
                              step={step}
                              index={idx}
                              disabled={nodeDisabled}
                              onSaved={onDealUpdated}
                              onError={setError}
                            />
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="sw-crm-cell-stack">
                      <CellText>{deal.nextAction || '待补充本周进展'}</CellText>
                      <span className="sw-crm-cell-sub">
                        {deal.nextActionDueAt ? `到期 ${formatShortDate(deal.nextActionDueAt)}` : '未设到期日'}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {blockerCount > 0 ? (
                      <StatusPill tone="danger">{blockerCount} 项活跃卡点</StatusPill>
                    ) : (
                      <CellText>无活跃卡点</CellText>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="sw-crm-cell-stack">
                      <StatusPill tone={DEAL_STAGE_TONES[deal.stage]}>
                        {DEAL_STAGE_LABELS[deal.stage]}
                      </StatusPill>
                      <span className="sw-crm-cell-sub sw-crm-nowrap sw-crm-num">
                        预计 {formatExpectedMonth(deal.expectedEndDate)} · 停{' '}
                        {deal.health?.stageWorkdays ?? 0} 天
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
    </div>
  );
}
