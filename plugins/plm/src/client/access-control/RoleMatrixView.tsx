import { ScrollableTable } from '../ui/WorkbenchDensity';
import React from 'react';
import {
  MATRIX_DOMAIN_GROUPS,
  ROLE_PERMISSION_MATRIX,
  STANDARD_ROLE_DEFINITIONS,
} from '../../shared/access-control/index';
import {
  AC_TOKENS,
  cardStyle,
  matrixCellTone,
  pillStyle,
  tdStyle,
  thStyle,
} from './accessControlStyles';

export const RoleMatrixView: React.FC = () => {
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

      <ScrollableTable label="角色能力矩阵" style={{ ...cardStyle, padding: 0 }}>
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

        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={thStyle}>业务域与模块</th>
              {STANDARD_ROLE_DEFINITIONS.map((roleDef) => (
                <th
                  key={roleDef.code}
                  title={`${roleDef.label}：${roleDef.summary}`}
                  data-role-col={roleDef.code}
                  style={{ ...thStyle, textAlign: 'center' }}
                >
                  {roleDef.shortLabel}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX_DOMAIN_GROUPS.map((group) => {
              const rows = ROLE_PERMISSION_MATRIX.filter((r) => r.domainGroup === group.key);
              if (rows.length === 0) return null;
              return (
                <React.Fragment key={group.key}>
                  <tr data-matrix-domain-group={group.key}>
                    <td
                      colSpan={STANDARD_ROLE_DEFINITIONS.length + 1}
                      style={{
                        padding: '7px 14px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: group.key === 'security' ? AC_TOKENS.danger : AC_TOKENS.textMuted,
                        backgroundColor: AC_TOKENS.bgSubtle,
                        borderBottom: `1px solid ${AC_TOKENS.border}`,
                      }}
                    >
                      {group.label}
                    </td>
                  </tr>
                  {rows.map((row) => (
                    <tr key={row.moduleKey} data-matrix-module={row.moduleKey}>
                      <td style={tdStyle}>
                        <div style={{ fontWeight: 600 }}>{row.moduleName}</div>
                        <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>{row.scopeDesc}</div>
                      </td>
                      {STANDARD_ROLE_DEFINITIONS.map((roleDef) => {
                        const cell = row.permissions[roleDef.code];
                        return (
                          <td
                            key={roleDef.code}
                            data-matrix-cell={`${row.moduleKey}:${roleDef.code}`}
                            style={{ ...tdStyle, textAlign: 'center' }}
                          >
                            <span style={pillStyle(matrixCellTone(cell.level))}>{cell.label}</span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </ScrollableTable>
    </div>
  );
};
