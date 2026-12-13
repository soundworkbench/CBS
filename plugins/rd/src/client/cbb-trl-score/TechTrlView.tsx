import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import {
  CBB_TRL_DEFAULT_NPI_TARGET,
  TECH_DOMAINS,
  TECH_DOMAIN_META,
  TRL_LEVEL_DEFINITIONS,
  TRL_RISK_FLAG_META,
  type ProjectTrlBottleneckResult,
  type TechDomain,
  type TechTrlAssessmentRecord,
  type TechTrlListResponse,
  type TrlRiskFlag,
} from '../../shared/cbb-trl-score/index';
import {
  CTS_TOKENS,
  cardStyle,
  inputStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  tdStyle,
  thStyle,
  trlRiskPalette,
} from './cbbTrlScoreStyles';

export interface TechTrlViewProps {
  trlData: TechTrlListResponse | null;
  loading: boolean;
  domainFilter: TechDomain | '';
  riskFilter: TrlRiskFlag | '';
  searchText: string;
  onDomainFilterChange: (domain: TechDomain | '') => void;
  onRiskFilterChange: (risk: TrlRiskFlag | '') => void;
  onSearchTextChange: (text: string) => void;
  onOpenCreate: () => void;
  onOpenEdit: (record: TechTrlAssessmentRecord) => void;
  bottleneckProjectCode: string;
  onBottleneckProjectCodeChange: (code: string) => void;
  onCheckBottleneck: () => void;
  bottleneckLoading: boolean;
  bottleneckResult: ProjectTrlBottleneckResult | null;
}

const TrlNineStepBar: React.FC<{ currentTrl: number; targetTrl: number; blocked: boolean }> = ({
  currentTrl,
  targetTrl,
  blocked,
}) => {
  const fillColor = blocked
    ? CTS_TOKENS.danger
    : currentTrl >= CBB_TRL_DEFAULT_NPI_TARGET
      ? CTS_TOKENS.success
      : CTS_TOKENS.warning;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '176px' }}>
      <div
        role="img"
        aria-label={`TRL ${currentTrl} / 目标 TRL ${targetTrl}`}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(9, 1fr)', gap: '3px' }}
      >
        {TRL_LEVEL_DEFINITIONS.map((lvl) => {
          const filled = lvl.level <= currentTrl;
          const isTarget = lvl.level === targetTrl;
          return (
            <div
              key={lvl.level}
              title={`${lvl.label} · ${lvl.phase}`}
              style={{
                height: '8px',
                borderRadius: '3px',
                backgroundColor: filled ? fillColor : CTS_TOKENS.bgSubtle,
                border: isTarget
                  ? `1px solid ${CTS_TOKENS.textPrimary}`
                  : `1px solid ${filled ? fillColor : CTS_TOKENS.border}`,
              }}
            />
          );
        })}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '11px',
          color: CTS_TOKENS.textMuted,
        }}
      >
        <span style={{ fontWeight: 700, color: blocked ? CTS_TOKENS.danger : CTS_TOKENS.textPrimary }}>
          TRL {currentTrl} / 9
        </span>
        <span>准入目标 TRL {targetTrl}</span>
      </div>
    </div>
  );
};

export const TechTrlView: React.FC<TechTrlViewProps> = ({
  trlData,
  loading,
  domainFilter,
  riskFilter,
  searchText,
  onDomainFilterChange,
  onRiskFilterChange,
  onSearchTextChange,
  onOpenCreate,
  onOpenEdit,
  bottleneckProjectCode,
  onBottleneckProjectCodeChange,
  onCheckBottleneck,
  bottleneckLoading,
  bottleneckResult,
}) => {
  const summary = trlData?.summary ?? {
    total: 0,
    readyForNpi: 0,
    needsPreResearch: 0,
    blockedLowTrl: 0,
    avgTrl: 0,
  };
  const items = trlData?.items ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Top KPI Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(150px, 1fr))',
          gap: '12px',
        }}
      >
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>纳管核心技术总数</div>
          <div style={{ fontSize: '26px', fontWeight: 700, marginTop: '6px' }}>{summary.total}</div>
          <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
            平均成熟度 TRL {summary.avgTrl.toFixed(1)}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>可转量产立项 (≥目标)</div>
          <div
            data-testid="trl-kpi-ready"
            style={{
              fontSize: '26px',
              fontWeight: 700,
              marginTop: '6px',
              color: CTS_TOKENS.success,
            }}
          >
            {summary.readyForNpi}
          </div>
          <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
            满足 TRL 6+ NPI 准入护栏
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>预研孵化中</div>
          <div
            data-testid="trl-kpi-preresearch"
            style={{
              fontSize: '26px',
              fontWeight: 700,
              marginTop: '6px',
              color: CTS_TOKENS.warning,
            }}
          >
            {summary.needsPreResearch}
          </div>
          <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
            阶段达标但低于 TRL 6 基准
          </div>
        </div>

        <div
          style={{
            ...cardStyle,
            backgroundColor:
              summary.blockedLowTrl > 0 ? CTS_TOKENS.dangerSoft : CTS_TOKENS.bgCard,
            border: `1px solid ${
              summary.blockedLowTrl > 0 ? CTS_TOKENS.dangerBorder : CTS_TOKENS.border
            }`,
          }}
        >
          <div
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: summary.blockedLowTrl > 0 ? CTS_TOKENS.danger : CTS_TOKENS.textMuted,
            }}
          >
            低 TRL 阻断项 (TRL &lt; 目标)
          </div>
          <div
            data-testid="trl-kpi-blocked"
            style={{
              fontSize: '26px',
              fontWeight: 800,
              marginTop: '6px',
              color: summary.blockedLowTrl > 0 ? CTS_TOKENS.danger : CTS_TOKENS.success,
            }}
          >
            {summary.blockedLowTrl}
          </div>
          <div style={{ fontSize: '11px', color: CTS_TOKENS.textSecondary, marginTop: '4px' }}>
            严禁不成熟预研技术硬塞 NPI 项目
          </div>
        </div>
      </div>

      {/* Project Bottleneck Reverse Lookup (木桶效应校验) */}
      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '10px',
          }}
        >
          <div>
            <div style={{ fontSize: '14px', fontWeight: 700 }}>
              项目 / 整机 TRL 短板反查（木桶效应核验）
            </div>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted, marginTop: '2px' }}>
              输入项目编码或 FERT 整机料号，反查全部依赖核心技术的最低 TRL 短板，自动拦截未达标立项。
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <input
              type="text"
              aria-label="反查项目或整机编码"
              data-testid="trl-bottleneck-input"
              placeholder="例如 PROJECT-LAB-01"
              value={bottleneckProjectCode}
              onChange={(e) => onBottleneckProjectCodeChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && bottleneckProjectCode.trim()) onCheckBottleneck();
              }}
              style={{ ...inputStyle, width: '210px' }}
            />
            <button
              type="button"
              data-testid="trl-bottleneck-btn"
              disabled={bottleneckLoading || !bottleneckProjectCode.trim()}
              onClick={onCheckBottleneck}
              style={{
                ...primaryBtnStyle,
                opacity: bottleneckLoading || !bottleneckProjectCode.trim() ? 0.6 : 1,
              }}
            >
              {bottleneckLoading ? '反查中…' : '反查木桶短板'}
            </button>
          </div>
        </div>

        {bottleneckResult ? (
          <div
            data-testid="trl-bottleneck-result"
            style={{
              padding: '12px 14px',
              borderRadius: CTS_TOKENS.radiusControl,
              backgroundColor: bottleneckResult.npiBlocked
                ? CTS_TOKENS.dangerSoft
                : bottleneckResult.overallStatus === 'ready_for_npi'
                  ? CTS_TOKENS.successSoft
                  : CTS_TOKENS.warningSoft,
              border: `1px solid ${
                bottleneckResult.npiBlocked
                  ? CTS_TOKENS.dangerBorder
                  : bottleneckResult.overallStatus === 'ready_for_npi'
                    ? CTS_TOKENS.successBorder
                    : CTS_TOKENS.warningBorder
              }`,
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '13px', fontWeight: 700 }}>
                项目「{bottleneckResult.projectCode}」依赖 {bottleneckResult.linkedCount} 项核心技术
              </span>
              {bottleneckResult.minTrl !== null ? (
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: CTS_TOKENS.radiusPill,
                    backgroundColor: 'var(--cs-surface)',
                    color: bottleneckResult.npiBlocked ? CTS_TOKENS.danger : CTS_TOKENS.success,
                    border: `1px solid ${
                      bottleneckResult.npiBlocked
                        ? CTS_TOKENS.dangerBorder
                        : CTS_TOKENS.successBorder
                    }`,
                  }}
                >
                  木桶最低短板：TRL {bottleneckResult.minTrl}
                </span>
              ) : null}
              {bottleneckResult.npiBlocked ? (
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 700,
                    color: CTS_TOKENS.danger,
                  }}
                >
                  立项评审阻断
                </span>
              ) : null}
            </div>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textPrimary, lineHeight: 1.5 }}>
              {bottleneckResult.recommendation}
            </div>
          </div>
        ) : null}
      </div>

      {/* Filter Bar & TRL Assessment Table */}
      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <RdSelect
              aria-label="按技术领域筛选"
              data-testid="trl-domain-filter"
              value={domainFilter}
              onValueChange={(nextValue) => onDomainFilterChange(nextValue as TechDomain | '')}
              style={inputStyle}
              options={[
                { value: '', label: '全部技术领域' },
                ...TECH_DOMAINS.map((d) => ({ value: d, label: TECH_DOMAIN_META[d].label })),
              ]}
            />

            <RdSelect
              aria-label="按风险状态筛选"
              data-testid="trl-risk-filter"
              value={riskFilter}
              onValueChange={(nextValue) => onRiskFilterChange(nextValue as TrlRiskFlag | '')}
              style={inputStyle}
              options={[
                { value: '', label: '全部准入状态' },
                { value: 'blocked_low_trl', label: '低 TRL 阻断立项' },
                { value: 'needs_pre_research', label: '需继续预研孵化' },
                { value: 'ready_for_npi', label: '可转量产立项' },
              ]}
            />

            <input
              type="text"
              aria-label="搜索核心技术"
              placeholder="搜索编码 / 名称 / 项目…"
              value={searchText}
              onChange={(e) => onSearchTextChange(e.target.value)}
              style={{ ...inputStyle, width: '185px' }}
            />
          </div>

          <button
            type="button"
            data-testid="trl-create-btn"
            onClick={onOpenCreate}
            style={primaryBtnStyle}
          >
            + 新增核心技术 TRL 评估
          </button>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={thStyle}>技术编码 / 名称</th>
                <th style={thStyle}>技术领域</th>
                <th style={thStyle}>TRL 1–9 成熟度进度</th>
                <th style={thStyle}>立项准入判定</th>
                <th style={thStyle}>关联项目 / 整机</th>
                <th style={thStyle}>责任角色</th>
                <th style={thStyle}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading && items.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    style={{ ...tdStyle, textAlign: 'center', color: CTS_TOKENS.textMuted }}
                  >
                    正在加载核心技术 TRL 成熟度台账…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    style={{ ...tdStyle, textAlign: 'center', color: CTS_TOKENS.textMuted }}
                  >
                    暂无核心技术 TRL 评估记录，可点击右上角「新增核心技术 TRL 评估」建档。
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const palette = trlRiskPalette(item.riskFlag);
                  const riskMeta = TRL_RISK_FLAG_META[item.riskFlag];
                  const isBlocked = item.riskFlag === 'blocked_low_trl';
                  return (
                    <tr
                      key={item.id}
                      data-testid={`trl-row-${item.techCode}`}
                      style={{
                        backgroundColor: isBlocked ? 'var(--cs-danger-bg)' : 'transparent',
                      }}
                    >
                      <td style={tdStyle}>
                        <div style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700 }}>
                          {item.techCode}
                        </div>
                        <div style={{ fontWeight: 600, marginTop: '2px' }}>{item.techName}</div>
                        {item.evidenceSummary ? (
                          <div
                            style={{
                              fontSize: '11px',
                              color: CTS_TOKENS.textMuted,
                              marginTop: '2px',
                              maxWidth: '260px',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={item.evidenceSummary}
                          >
                            {item.evidenceSummary}
                          </div>
                        ) : null}
                      </td>
                      <td style={{ ...tdStyle, whiteSpace: 'nowrap', fontSize: '12px' }}>
                        {TECH_DOMAIN_META[item.techDomain]?.shortLabel ?? item.techDomain}
                      </td>
                      <td style={tdStyle}>
                        <TrlNineStepBar
                          currentTrl={item.currentTrl}
                          targetTrl={item.targetTrlForNpi}
                          blocked={isBlocked}
                        />
                      </td>
                      <td style={tdStyle}>
                        <span
                          data-testid={`trl-risk-badge-${item.techCode}`}
                          style={{
                            display: 'inline-block',
                            padding: '3px 9px',
                            borderRadius: CTS_TOKENS.radiusPill,
                            fontSize: '11px',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            backgroundColor: palette.bg,
                            color: palette.fg,
                            border: `1px solid ${palette.border}`,
                          }}
                        >
                          {riskMeta.label}
                        </span>
                        {item.currentTrl < CBB_TRL_DEFAULT_NPI_TARGET ? (
                          <div
                            style={{
                              fontSize: '11px',
                              color: CTS_TOKENS.danger,
                              marginTop: '3px',
                              fontWeight: 600,
                            }}
                          >
                            TRL &lt; 6 立项风险提醒
                          </div>
                        ) : null}
                      </td>
                      <td style={tdStyle}>
                        {item.linkedProjectCodes.length === 0 ? (
                          <span style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>未关联</span>
                        ) : (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                            {item.linkedProjectCodes.map((code) => (
                              <span
                                key={code}
                                style={{
                                  fontSize: '11px',
                                  padding: '1px 6px',
                                  borderRadius: '6px',
                                  backgroundColor: CTS_TOKENS.bgSubtle,
                                  border: `1px solid ${CTS_TOKENS.border}`,
                                  fontFamily: 'monospace',
                                }}
                              >
                                {code}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ ...tdStyle, fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {item.ownerName}
                      </td>
                      <td style={tdStyle}>
                        <button
                          type="button"
                          data-testid={`trl-edit-btn-${item.techCode}`}
                          onClick={() => onOpenEdit(item)}
                          style={{ ...secondaryBtnStyle, padding: '5px 10px', fontSize: '12px' }}
                        >
                          更新评估
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
