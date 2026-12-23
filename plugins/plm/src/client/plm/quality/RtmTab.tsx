import { Table } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../../ui/RdSelect';
import React from 'react';
import type {
  PlmRequirementRecord,
  PlmRequirementTestResult,
} from '../../../shared/plm/index.js';

export interface RtmTabProps {
  loading: boolean;
  totalCount?: number;
  filteredRtm: PlmRequirementRecord[];
  rtmStats: { passCount: number; failCount: number; pendingCount: number; passRate: number };
  busyKey: string | null;
  onOpenCreateRtm: () => void;
  onOpenEditRtm: (rec: PlmRequirementRecord) => void;
  onQuickResultChange: (rec: PlmRequirementRecord, nextResult: PlmRequirementTestResult) => void;
}

export function RtmTab({
  loading,
  totalCount,
  filteredRtm,
  rtmStats,
  busyKey,
  onOpenCreateRtm,
  onOpenEditRtm,
  onQuickResultChange,
}: RtmTabProps) {
  return (
    <div data-plm-rtm-section="true">
      <div className="plm-bar">
        <div className="plm-bar-left">
          <div className="plm-meta-line">
            <span>
              验证通过率 <strong>{rtmStats.passRate}%</strong>
            </span>
            <span>·</span>
            <span>通过 {rtmStats.passCount}</span>
            <span>·</span>
            <span>不通过 {rtmStats.failCount}</span>
            <span>·</span>
            <span>待验证 {rtmStats.pendingCount}</span>
          </div>
        </div>
        <div className="plm-bar-right">
          <button
            type="button"
            className="cs-btn cs-btn--primary"
            data-plm-drawer-trigger="true"
            onClick={onOpenCreateRtm}
          >
            + 新增需求条目
          </button>
        </div>
      </div>

      <Table className="cs-table" data-plm-table="rtm">
        <thead>
          <tr>
            <th>需求编号</th>
            <th>关联物料</th>
            <th>需求规格</th>
            <th>设计交付</th>
            <th>测试用例</th>
            <th>验证结果</th>
          </tr>
        </thead>
        <tbody>
          {loading && filteredRtm.length === 0 ? (
            <tr>
              <td colSpan={6} className="plm-empty">
                正在加载需求追踪矩阵…
              </td>
            </tr>
          ) : filteredRtm.length === 0 ? (
            <tr>
              <td colSpan={6} className="plm-empty">
                {(totalCount ?? filteredRtm.length) === 0
                  ? '暂无需求追踪记录，点击右上角「+ 新增需求条目」建立需求—设计—测试闭环'
                  : '当前筛选条件下暂无匹配的需求追踪条目'}
              </td>
            </tr>
          ) : (
            filteredRtm.map((r) => (
              <tr
                key={r.reqNo}
                className="is-click"
                data-plm-req-row={r.reqNo}
                onClick={() => onOpenEditRtm(r)}
              >
                <td className="rd-col-nowrap">
                  <span className="plm-code">{r.reqNo}</span>
                </td>
                <td className="rd-col-nowrap">
                  <span className="plm-muted">{r.material || r.productId || '—'}</span>
                </td>
                <td>
                  <strong className="rd-cell-clamp-2" title={r.title}>{r.title}</strong>
                  {r.specTarget && <small className="plm-muted">{r.specTarget}</small>}
                </td>
                <td className="plm-muted">{r.designRef || '—'}</td>
                <td>
                  <span className="plm-code">{r.testCaseRef || '—'}</span>
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  <RdSelect
                    className="cs-select plm-select-compact"
                    aria-label={`${r.reqNo} 验证结果`}
                    disabled={busyKey === r.reqNo}
                    value={r.testResult}
                    onValueChange={(nextValue) => onQuickResultChange(r, nextValue as PlmRequirementTestResult)}
                    options={[
                      { value: 'pending', label: '待验证' },
                      { value: 'pass', label: '通过' },
                      { value: 'fail', label: '不通过' },
                    ]}
                  />
                </td>
              </tr>
            ))
          )}
        </tbody>
      </Table>
    </div>
  );
}
