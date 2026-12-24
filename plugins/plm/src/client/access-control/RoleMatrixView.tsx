import { WorkbenchDataTable, type WorkbenchColumn } from '@soundworkbench/workbench-kit/table';
import React, { useMemo } from 'react';
import {
  MATRIX_DOMAIN_GROUPS,
  ROLE_PERMISSION_MATRIX,
  STANDARD_ROLE_DEFINITIONS,
  type RolePermissionMatrixRow,
} from '../../shared/access-control/index';
import {
  AC_TOKENS,
  cardStyle,
  matrixCellTone,
  pillStyle,
} from './accessControlStyles';

type MatrixDisplayRow =
  | { kind: 'group'; key: string; groupKey: string; label: string }
  | { kind: 'module'; key: string; row: RolePermissionMatrixRow };

export const RoleMatrixView: React.FC = () => {
  const matrixRows = useMemo<readonly MatrixDisplayRow[]>(() => {
    const result: MatrixDisplayRow[] = [];
    for (const group of MATRIX_DOMAIN_GROUPS) {
      const rows = ROLE_PERMISSION_MATRIX.filter((r) => r.domainGroup === group.key);
      if (rows.length === 0) continue;
      result.push({ kind: 'group', key: `group:${group.key}`, groupKey: group.key, label: group.label });
      for (const row of rows) {
        result.push({ kind: 'module', key: `module:${row.moduleKey}`, row });
      }
    }
    return result;
  }, []);

  const columns = useMemo<readonly WorkbenchColumn<MatrixDisplayRow>[]>(() => [
    {
      key: 'module',
      header: '业务域与模块',
      cell: (item) =>
        item.kind === 'group' ? (
          <div
            data-matrix-domain-group={item.groupKey}
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: item.groupKey === 'security' ? AC_TOKENS.danger : AC_TOKENS.textMuted,
            }}
          >
            {item.label}
          </div>
        ) : (
          <div data-matrix-module={item.row.moduleKey}>
            <div style={{ fontWeight: 600 }}>{item.row.moduleName}</div>
            <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>{item.row.scopeDesc}</div>
          </div>
        ),
    },
    ...STANDARD_ROLE_DEFINITIONS.map<WorkbenchColumn<MatrixDisplayRow>>((roleDef) => ({
      key: roleDef.code,
      align: 'center',
      header: (
        <span title={`${roleDef.label}：${roleDef.summary}`} data-role-col={roleDef.code}>
          {roleDef.shortLabel}
        </span>
      ),
      cell: (item) => {
        if (item.kind === 'group') return null;
        const cell = item.row.permissions[roleDef.code];
        return (
          <span
            data-matrix-cell={`${item.row.moduleKey}:${roleDef.code}`}
            style={pillStyle(matrixCellTone(cell.level))}
          >
            {cell.label}
          </span>
        );
      },
    })),
  ], []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div
        data-role-cards-grid="3x2"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: '12px',
        }}
      >
        {STANDARD_ROLE_DEFINITIONS.map((roleDef) => (
          <div
            key={roleDef.code}
            title={`${roleDef.label}：${roleDef.summary}`}
            data-role-card={roleDef.code}
            style={{
              ...cardStyle,
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '14px', fontWeight: 600 }} title={`${roleDef.label}：${roleDef.summary}`}>
                {roleDef.label}
              </span>
              {roleDef.defaultForTrial && (
                <span style={pillStyle('success')}>推广试用默认</span>
              )}
            </div>
            <div style={{ fontSize: '12px', color: AC_TOKENS.textSecondary, lineHeight: 1.5 }}>
              {roleDef.summary}
            </div>
          </div>
        ))}
      </div>

      <div style={{ ...cardStyle, padding: 0 }}>
        <div
          style={{
            padding: '12px 16px',
            borderBottom: `1px solid ${AC_TOKENS.border}`,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <span style={{ fontSize: '14px', fontWeight: 600 }}>6 角色全站模块读写边界对照表（与左侧菜单 1:1 同步）</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <span style={pillStyle('primary')}>全权/治理</span>
            <span style={pillStyle('success')}>协同写入</span>
            <span style={pillStyle('warning')}>脱敏受限</span>
            <span style={pillStyle('danger')}>无权拦截</span>
            <span style={pillStyle('neutral')}>只读浏览</span>
          </div>
        </div>

        <WorkbenchDataTable<MatrixDisplayRow>
          label="角色能力矩阵"
          rows={matrixRows}
          rowKey={(item) => item.key}
          columns={columns}
          pagination={null}
        />
      </div>
    </div>
  );
};
