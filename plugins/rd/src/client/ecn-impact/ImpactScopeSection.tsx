import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { AlertTriangle, Layers, Lock, Search, ShieldAlert } from 'lucide-react';
import {
  ECN_IMPACT_RISK_LABELS,
  MAX_IMPACT_TRAVERSAL_DEPTH,
  type PartChangeImpactResult,
} from '../../shared/ecn-impact/index';
import {
  CARD_STYLE,
  ECN_IMPACT_TOKENS,
  INPUT_STYLE,
  makePillStyle,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  SELECT_STYLE,
  SMALL_BTN_STYLE,
  SUB_CARD_STYLE,
  TD_STYLE,
  TH_STYLE,
} from './styles';

export interface ImpactScopeSectionProps {
  partSapCode: string;
  maxDepth: number;
  loading: boolean;
  result: PartChangeImpactResult | null;
  onPartSapCodeChange: (val: string) => void;
  onMaxDepthChange: (depth: number) => void;
  onRunAnalyze: () => void;
  onPrefillDisposition: (partSap: string, parentSap: string) => void;
  onPrefillMassReplace: (partSap: string, parents: string[]) => void;
}

function getRiskTone(level: PartChangeImpactResult['risk_level']) {
  if (level === 'critical') return 'danger' as const;
  if (level === 'high') return 'amber' as const;
  if (level === 'medium') return 'info' as const;
  return 'success' as const;
}

export const ImpactScopeSection: React.FC<ImpactScopeSectionProps> = ({
  partSapCode,
  maxDepth,
  loading,
  result,
  onPartSapCodeChange,
  onMaxDepthChange,
  onRunAnalyze,
  onPrefillDisposition,
  onPrefillMassReplace,
}) => {
  const finishedCodes = result?.affected_finished_products.map((p) => p.sap_code) ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="ecn-impact-scope-section">
      {/* Search Bar */}
      <div
        style={{
          ...CARD_STYLE,
          padding: 14,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 240px' }}>
          <Search size={15} color={ECN_IMPACT_TOKENS.textSecondary} />
          <input
            aria-label="被变更物料 SAP 料号"
            data-testid="impact-part-input"
            placeholder="输入任意器件或结构件 SAP 料号（如 7004001235）"
            value={partSapCode}
            onChange={(e) => onPartSapCodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onRunAnalyze();
            }}
            style={{ ...INPUT_STYLE, flex: 1 }}
          />
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
          穿透层数
          <RdSelect
            aria-label="最大穿透层数"
            data-testid="impact-depth-select"
            value={maxDepth}
            onValueChange={(nextValue) => onMaxDepthChange(Number(nextValue))}
            style={SELECT_STYLE}
            options={Array.from({ length: MAX_IMPACT_TRAVERSAL_DEPTH }, (_, i) => i + 1).map((d) => ({ value: d, label: `最多 ${d} 层` }))}
          />
        </label>

        <button
          type="button"
          data-testid="impact-analyze-btn"
          disabled={loading || !partSapCode.trim()}
          onClick={onRunAnalyze}
          style={{
            ...PRIMARY_BTN_STYLE,
            opacity: loading || !partSapCode.trim() ? 0.6 : 1,
          }}
        >
          <Layers size={14} />
          {loading ? '穿透计算中...' : '一键穿透影响范围'}
        </button>

        {result && finishedCodes.length > 0 && (
          <button
            type="button"
            data-testid="impact-to-mass-replace-btn"
            onClick={() => onPrefillMassReplace(result.part_sap_code, finishedCodes)}
            style={SECONDARY_BTN_STYLE}
          >
            带入 {finishedCodes.length} 款整机至批量替料
          </button>
        )}
      </div>

      {!result ? (
        <div
          style={{
            ...CARD_STYLE,
            padding: 28,
            textAlign: 'center',
            color: ECN_IMPACT_TOKENS.textSecondary,
            fontSize: 13,
          }}
        >
          输入待变更物料的 SAP 料号，系统将自动向上多级防环穿透整机 BOM、在研 IPD 项目、防爆/安规认证证书及禁替锁。
        </div>
      ) : (
        <>
          {/* Summary KPI & Risk Banner */}
          <div style={{ ...CARD_STYLE, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ ...MONO_CODE_STYLE, fontWeight: 700, fontSize: 14 }}>{result.part_sap_code}</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: ECN_IMPACT_TOKENS.textPrimary }}>
                  {result.part_name}
                </span>
                {result.part_rev && <span style={makePillStyle('neutral')}>版本 {result.part_rev}</span>}
                {result.cycle_detected && (
                  <span style={makePillStyle('amber')} data-testid="impact-cycle-badge">
                    已拦截 {result.cycles_skipped} 条 BOM 环路
                  </span>
                )}
                {result.truncated && (
                  <span style={makePillStyle('danger')} data-testid="impact-truncated-badge">
                    结果已截断（{result.truncation_reasons.join('/')}）
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={makePillStyle(getRiskTone(result.risk_level))} data-testid="impact-risk-badge">
                  风险评分 {result.risk_score} · {ECN_IMPACT_RISK_LABELS[result.risk_level]}
                </span>
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: 10,
              }}
            >
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>受影响 成品整机</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.finished_product_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>波及上级组件</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.assembly_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>在研 IPD 项目</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.active_project_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>防爆/安规证书</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: result.summary.ex_cert_count > 0 ? ECN_IMPACT_TOKENS.dangerRed : ECN_IMPACT_TOKENS.textPrimary,
                    marginTop: 2,
                  }}
                >
                  {result.summary.cert_count}
                  {result.summary.ex_cert_count > 0 ? ` (Ex ${result.summary.ex_cert_count})` : ''}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>防爆禁替锁</div>
                <div
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    color: result.summary.ex_lock_count > 0 ? ECN_IMPACT_TOKENS.dangerRed : ECN_IMPACT_TOKENS.textPrimary,
                    marginTop: 2,
                  }}
                >
                  {result.summary.ex_lock_count}
                </div>
              </div>
            </div>

            {/* Recommended mandatory review departments */}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ECN_IMPACT_TOKENS.textSecondary }}>
                建议必审部门：
              </span>
              {result.recommended_review_depts.map((item) => (
                <span
                  key={item.dept}
                  title={item.reasons.join('；')}
                  data-testid={`review-dept-${item.dept}`}
                  style={makePillStyle(item.dept === '安规防爆' ? 'danger' : 'info')}
                >
                  {item.dept}
                </span>
              ))}
            </div>
          </div>

          {/* Affected Assemblies & Finished Products */}
          <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
            <div
              style={{
                padding: '10px 14px',
                borderBottom: NEUTRAL_BORDER,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: ECN_IMPACT_TOKENS.textPrimary }}>
                受影响上级组件与 成品整机清单（穿透深度 {result.reached_depth} 层）
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th style={TH_STYLE}>上级料号</th>
                    <th style={TH_STYLE}>名称</th>
                    <th style={TH_STYLE}>类型</th>
                    <th style={TH_STYLE}>路径深度</th>
                    <th style={TH_STYLE}>单机累计用量</th>
                    <th style={TH_STYLE}>防爆/安规护栏</th>
                    <th style={TH_STYLE}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {result.affected_assemblies.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ ...TD_STYLE, textAlign: 'center', color: ECN_IMPACT_TOKENS.textSecondary }}>
                        当前料号暂未匹配到任何上级 BOM 引用。
                      </td>
                    </tr>
                  ) : (
                    result.affected_assemblies.map((node) => (
                      <tr key={node.sap_code} data-testid={`impact-assembly-row-${node.sap_code}`}>
                        <td style={{ ...TD_STYLE, ...MONO_CODE_STYLE }}>{node.sap_code}</td>
                        <td style={TD_STYLE}>
                          <div style={{ fontWeight: 500 }}>{node.name}</div>
                          <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>
                            路径：{node.sample_path.join(' → ')}
                          </div>
                        </td>
                        <td style={TD_STYLE}>
                          <span style={makePillStyle(node.is_finished_product ? 'info' : 'neutral')}>
                            {node.is_finished_product ? '成品整机' : node.product_type ?? '组件'}
                          </span>
                        </td>
                        <td style={TD_STYLE}>L{node.min_depth}</td>
                        <td style={TD_STYLE}>
                          {node.per_unit_qty} {node.unit}
                        </td>
                        <td style={TD_STYLE}>
                          {node.ex_protected ? (
                            <span style={makePillStyle('danger')}>
                              <ShieldAlert size={11} />
                              防爆受控
                            </span>
                          ) : (
                            <span style={makePillStyle('success')}>常规放行</span>
                          )}
                        </td>
                        <td style={TD_STYLE}>
                          <button
                            type="button"
                            style={SMALL_BTN_STYLE}
                            onClick={() => onPrefillDisposition(result.part_sap_code, node.sap_code)}
                          >
                            登记库存处置
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Projects & Compliance Certs/Locks 2-column grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
            <div style={{ ...CARD_STYLE, padding: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>
                受影响在研项目（{result.affected_projects.length}）
              </div>
              {result.affected_projects.length === 0 ? (
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>暂无匹配的在研 IPD 项目</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.affected_projects.map((proj) => (
                    <div key={proj.work_item_id} style={SUB_CARD_STYLE} data-testid={`impact-project-${proj.work_item_id}`}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{proj.name}</span>
                        {proj.stage && <span style={makePillStyle('info')}>{proj.stage}</span>}
                      </div>
                      <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
                        匹配依据：{proj.matched_by.join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div style={{ ...CARD_STYLE, padding: 14 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Lock size={14} color={result.has_ex_impact ? ECN_IMPACT_TOKENS.dangerRed : ECN_IMPACT_TOKENS.textSecondary} />
                受影响安规/防爆证书与禁替锁（{result.affected_certs.length + result.affected_ex_locks.length}）
              </div>
              {result.affected_certs.length === 0 && result.affected_ex_locks.length === 0 ? (
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
                  未命中防爆/安规认证证书或防爆禁替锁
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.affected_certs.map((cert) => (
                    <div key={cert.cert_no} style={SUB_CARD_STYLE} data-testid={`impact-cert-${cert.cert_no}`}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{cert.cert_no}</span>
                        <span style={makePillStyle(cert.is_ex_cert ? 'danger' : 'amber')}>{cert.cert_type}</span>
                      </div>
                      <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
                        关联料号：{cert.material}
                        {cert.authority ? ` · ${cert.authority}` : ''}
                      </div>
                    </div>
                  ))}
                  {result.affected_ex_locks.map((lock) => (
                    <div key={lock.id} style={SUB_CARD_STYLE} data-testid={`impact-lock-${lock.id}`}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <AlertTriangle size={12} color={ECN_IMPACT_TOKENS.dangerRed} />
                          禁替锁 #{lock.id}（{lock.parent_sap_code ?? '全机型'}）
                        </span>
                        <span style={makePillStyle('danger')}>
                          {lock.allow_substitute_with_ecr ? '需 ECN 特批' : '绝对禁替'}
                        </span>
                      </div>
                      {lock.reason && (
                        <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
                          {lock.reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
