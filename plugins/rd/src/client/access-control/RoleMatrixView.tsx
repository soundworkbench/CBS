import { ScrollableTable } from '../ui/WorkbenchDensity';
import React from 'react';
import {
  ROLE_PERMISSION_MATRIX,
  STANDARD_ROLE_DEFINITIONS,
} from '../../shared/access-control/index';
import {
  AC_TOKENS,
  cardStyle,
  matrixCellTone,
  pillStyle,
  roleBadgeTone,
  tdStyle,
  thStyle,
} from './accessControlStyles';

export const RoleMatrixView: React.FC = () => {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '12px',
        }}
      >
        {STANDARD_ROLE_DEFINITIONS.map((roleDef) => (
          <div
            key={roleDef.code}
            style={{
              ...cardStyle,
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '14px', fontWeight: 600 }}>{roleDef.label}</span>
              <span style={pillStyle(roleBadgeTone(roleDef.code))}>{roleDef.code}</span>
            </div>
            <div style={{ fontSize: '12px', color: AC_TOKENS.textSecondary, lineHeight: 1.5 }}>
              {roleDef.summary}
            </div>
            {roleDef.defaultForTrial && (
              <div>
                <span style={pillStyle('success')}>推广试用默认角色</span>
              </div>
            )}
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
          <span style={{ fontSize: '14px', fontWeight: 600 }}>6 角色全站模块读写边界对照表</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <span style={pillStyle('primary')}>全权/治理</span>
            <span style={pillStyle('success')}>协同写入</span>
            <span style={pillStyle('warning')}>脱敏受限</span>
            <span style={pillStyle('neutral')}>只读浏览</span>
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={thStyle}>业务域</th>
              {STANDARD_ROLE_DEFINITIONS.map((roleDef) => (
                <th key={roleDef.code} style={{ ...thStyle, textAlign: 'center' }}>
                  <div>{roleDef.shortLabel}</div>
                  <div style={{ fontSize: '11px', fontWeight: 400, color: AC_TOKENS.textMuted }}>
                    {roleDef.code}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROLE_PERMISSION_MATRIX.map((row) => (
              <tr key={row.moduleKey}>
                <td style={tdStyle}>
                  <div style={{ fontWeight: 600 }}>{row.moduleName}</div>
                  <div style={{ fontSize: '12px', color: AC_TOKENS.textMuted }}>{row.scopeDesc}</div>
                </td>
                {STANDARD_ROLE_DEFINITIONS.map((roleDef) => {
                  const cell = row.permissions[roleDef.code];
                  return (
                    <td key={roleDef.code} style={{ ...tdStyle, textAlign: 'center' }}>
                      <span style={pillStyle(matrixCellTone(cell.level))}>{cell.label}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollableTable>
    </div>
  );
};
