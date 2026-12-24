import React, { useMemo, useState } from 'react';
import {
  RecordCard,
  StageKanbanBoard,
  type StageKanbanColumn,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { isClosed, type DealStage } from '../../shared/deal-domain';
import type { DealBoardStage, DealRecord } from '../api';
import {
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  nextForwardStage,
} from '../deal-helpers';

export interface DealBoardViewProps {
  stages: readonly DealBoardStage[];
  selectedDealId: string | null;
  canStage: boolean;
  readOnly: boolean;
  onSelectDeal(deal: DealRecord): void;
  onMoveDeal(deal: DealRecord, toStage: DealStage): void;
}

export function DealBoardView({
  stages,
  selectedDealId,
  canStage,
  readOnly,
  onSelectDeal,
  onMoveDeal,
}: DealBoardViewProps) {
  const [wonCollapsed, setWonCollapsed] = useState(false);

  const visibleStages = useMemo(
    () => (wonCollapsed ? stages.filter(col => col.key !== 'won') : stages),
    [stages, wonCollapsed],
  );

  const wonColumn = useMemo(() => stages.find(col => col.key === 'won'), [stages]);

  const columns: StageKanbanColumn[] = useMemo(
    () =>
      visibleStages.map(col => ({
        id: col.key,
        title: col.key === 'won' ? `已赢单 · ${col.probability}%` : col.label,
        tone: DEAL_STAGE_TONES[col.key],
        count: col.count,
        summaryText: `预计 ${formatDealMoney(col.amount)}`,
        secondarySummaryText: `赢单加权（${col.probability}%）${formatDealMoney(col.weightedAmount)}`,
        emptyText: '该阶段暂无商机',
      })),
    [visibleStages],
  );

  const allItems = useMemo(
    () => visibleStages.flatMap(col => col.items),
    [visibleStages],
  );

  const transitionMap = useMemo(() => {
    const map = new Map<DealStage, DealStage[]>();
    for (const col of stages) map.set(col.key, col.transitions);
    return map;
  }, [stages]);

  const interactive = canStage && !readOnly;

  return (
    <div className="sw-crm-stack" data-testid="deal-board-view">
      <div className="sw-crm-toolbar-row">
        <span className="sw-crm-cell-sub">
          按阶段展示预计总额与赢单加权，支持拖拽或点击「推进至下一阶段」即时重算
        </span>
        {wonColumn && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setWonCollapsed(prev => !prev)}
            aria-expanded={!wonCollapsed}
          >
            {wonCollapsed
              ? `展开已赢单 · 100%（${wonColumn.count} 笔 · ${formatDealMoney(wonColumn.amount)}）`
              : '收起已赢单 · 100%'}
          </Button>
        )}
      </div>

      <StageKanbanBoard<DealRecord>
        aria-label="商机加权分阶段看板"
        columns={columns}
        items={allItems}
        getItemId={deal => deal.id}
        getColumnId={deal => deal.stage}
        selectedId={selectedDealId}
        onSelectItem={onSelectDeal}
        onMoveItem={interactive ? (deal, targetColId) => onMoveDeal(deal, targetColId as DealStage) : undefined}
        canMoveItem={(deal, targetColId) => {
          if (!interactive || isClosed(deal.stage)) return false;
          const allowed = transitionMap.get(deal.stage) ?? [];
          return allowed.includes(targetColId as DealStage);
        }}
        renderCard={(deal, { selected, onSelect }) => {
          const allowed = transitionMap.get(deal.stage) ?? [];
          const nextStage = nextForwardStage(deal.stage, allowed);
          const stageDays = deal.health?.stageWorkdays ?? 0;
          const alerts = [];
          if (deal.health?.stagnant) {
            alerts.push({ label: `停滞 ${stageDays} 天`, tone: 'warn' as const });
          } else if ((deal.openBlockerCount ?? 0) > 0) {
            alerts.push({ label: `卡点 ${deal.openBlockerCount}`, tone: 'danger' as const });
          }
          return (
            <RecordCard
              title={deal.name}
              account={formatDealAccountLabel(deal)}
              starred={deal.starred || deal.isKeyDeal}
              metric={<span className="sw-crm-num">{formatDealMoney(deal.amount)}</span>}
              metricLabel={`加权 ${formatDealMoney(deal.weightedAmount)}`}
              alerts={alerts}
              owner={formatDealOwnerLabel(deal)}
              fields={[
                { label: '预计结单', value: formatExpectedMonth(deal.expectedEndDate) },
                { label: '停留天数', value: `${stageDays} 天` },
                ...(deal.primaryContactName
                  ? [{ label: '联系人', value: deal.primaryContactName }]
                  : []),
              ]}
              metaStrip={{
                contact: deal.primaryContactName ?? undefined,
                closeDate: deal.expectedEndDate ? formatExpectedMonth(deal.expectedEndDate) : undefined,
                daysInStage: stageDays,
              }}
              nextActivity={
                deal.nextAction
                  ? { label: deal.nextAction }
                  : { label: '待补充下一步', missing: true }
              }
              selected={selected}
              onClick={onSelect}
              actions={
                interactive && nextStage ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={event => {
                      event.stopPropagation();
                      onMoveDeal(deal, nextStage);
                    }}
                  >
                    推进至下一阶段
                  </Button>
                ) : undefined
              }
            />
          );
        }}
      />
    </div>
  );
}
