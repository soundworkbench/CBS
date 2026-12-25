import { CollectionView, StatusPill, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import React, { useLayoutEffect, useMemo } from 'react';
import {
  MATRIX_DOMAIN_GROUPS,
  ROLE_PERMISSION_MATRIX,
  STANDARD_ROLE_DEFINITIONS,
  type RolePermissionMatrixRow,
} from '../../shared/access-control/index';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import {
  AC_TOKENS,
  cardStyle,
  matrixCellTone,
  pillStyle,
} from './accessControlStyles';

const PILL_TONE_MAP = {
  primary: 'info',
  success: 'ok',
  warning: 'warn',
  danger: 'danger',
  neutral: 'quiet',
} as const;

const DOMAIN_GROUP_LABEL = new Map(MATRIX_DOMAIN_GROUPS.map((g) => [g.key, g.label]));

interface MatrixGridRow {
  key: string;
  domainGroup: RolePermissionMatrixRow['domainGroup'];
  domainLabel: string;
  isFirstInGroup: boolean;
  row: RolePermissionMatrixRow;
}

export const RoleMatrixView: React.FC = () => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const matrixRows = useMemo<readonly MatrixGridRow[]>(() => {
    const seenGroups = new Set<string>();
    const result: MatrixGridRow[] = [];
    for (const group of MATRIX_DOMAIN_GROUPS) {
      const rows = ROLE_PERMISSION_MATRIX.filter((r) => r.domainGroup === group.key);
      for (const row of rows) {
        const isFirstInGroup = !seenGroups.has(group.key);
        seenGroups.add(group.key);
        result.push({
          key: `module:${row.moduleKey}`,
          domainGroup: group.key,
          domainLabel: DOMAIN_GROUP_LABEL.get(group.key) ?? group.label,
          isFirstInGroup,
          row,
        });
      }
    }
    return result;
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<MatrixGridRow>[]>(() => [
    {
      key: 'domainGroup',
      label: '业务域',
      width: 112,
      minWidth: 100,
      filter: true,
      filterValueGetter: (item) => item.domainLabel,
      render: (item) => (
        <span
          data-matrix-domain-group={item.isFirstInGroup ? item.domainGroup : undefined}
          style={{
            fontSize: '12px',
            fontWeight: 600,
            color: item.domainGroup === 'security' ? AC_TOKENS.danger : AC_TOKENS.textMuted,
          }}
        >
          {item.domainLabel}
        </span>
      ),
    },
    {
      key: 'module',
      label: '功能模块',
      primary: true,
      minWidth: 220,
      filter: true,
      filterValueGetter: (item) => `${item.row.moduleName} ${item.row.scopeDesc}`,
      render: (item) => (
        <div data-matrix-module={item.row.moduleKey}>
          <div style={{ fontWeight: 600 }}>{item.row.moduleName}</div>
          <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>{item.row.scopeDesc}</div>
        </div>
      ),
    },
    ...STANDARD_ROLE_DEFINITIONS.map<CollectionColumnOption<MatrixGridRow>>((roleDef) => ({
      key: roleDef.code,
      label: roleDef.shortLabel,
      align: 'center',
      minWidth: 108,
      filter: true,
      filterValueGetter: (item) => item.row.permissions[roleDef.code].label,
      render: (item) => {
        const cell = item.row.permissions[roleDef.code];
        return (
          <span data-matrix-cell={`${item.row.moduleKey}:${roleDef.code}`}>
            <StatusPill tone={PILL_TONE_MAP[matrixCellTone(cell.level)]}>{cell.label}</StatusPill>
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '8px',
          }}
        >
          <span style={{ fontSize: '14px', fontWeight: 600 }}>6 角色全站模块读写边界对照表（与左侧菜单 1:1 同步）</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <StatusPill tone="info">全权/治理</StatusPill>
            <StatusPill tone="ok">协同写入</StatusPill>
            <StatusPill tone="warn">脱敏受限</StatusPill>
            <StatusPill tone="danger">无权拦截</StatusPill>
            <StatusPill tone="quiet">只读浏览</StatusPill>
          </div>
        </div>

        <CollectionView<MatrixGridRow>
          label="角色能力矩阵"
          items={matrixRows}
          getItemId={(item) => item.key}
          columns={columns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
        />
      </div>
    </div>
  );
};
