import React, { useLayoutEffect, useMemo } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit';
import { AlertTriangle, Layers, Lock, Search, ShieldAlert } from 'lucide-react';
import { RdSelect } from '../ui/RdSelect';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import {
  ECN_IMPACT_RISK_LABELS,
  MAX_IMPACT_TRAVERSAL_DEPTH,
  type ImpactedAssemblyNode,
  type PartChangeImpactResult,
} from '../../shared/ecn-impact/index';
import {
  CARD_STYLE,
  ECN_IMPACT_TOKENS,
  INPUT_STYLE,
  MONO_CODE_STYLE,
  SELECT_STYLE,
  SUB_CARD_STYLE,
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

function getRiskTone(level: PartChangeImpactResult['risk_level']): StatusPillProps['tone'] {
  if (level === 'critical') return 'danger';
  if (level === 'high') return 'warn';
  if (level === 'medium') return 'info';
  return 'ok';
}

const getAssemblyId = (node: ImpactedAssemblyNode) => node.sap_code;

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
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const finishedCodes = result?.affected_finished_products.map((p) => p.sap_code) ?? [];
  const resultPartCode = result?.part_sap_code ?? '';

  const assemblyColumns = useMemo<readonly CollectionColumnOption<ImpactedAssemblyNode>[]>(
    () => [
      {
        key: 'sap_code',
        label: '上级料号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 152,
        minWidth: 128,
        maxWidth: 200,
        filter: true,
        filterValueGetter: (node) => node.sap_code,
        render: (node) => (
          <span
            style={MONO_CODE_STYLE}
            className="rd-col-nowrap"
            data-testid={`impact-assembly-row-${node.sap_code}`}
          >
            {node.sap_code}
          </span>
        ),
      },
      {
        key: 'name',
        label: '名称与路径',
        minWidth: 240,
        filter: true,
        filterValueGetter: (node) => `${node.name} ${node.sample_path.join(' ')}`,
        render: (node) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
            <div style={{ fontWeight: 500 }}>{node.name}</div>
            <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
              路径：{node.sample_path.join(' → ')}
            </div>
          </div>
        ),
      },
      {
        key: 'product_type',
        label: '类型',
        width: 108,
        minWidth: 88,
        maxWidth: 148,
        filter: true,
        filterValueGetter: (node) =>
          node.is_finished_product ? '成品整机' : node.product_type ?? '组件',
        render: (node) => (
          <StatusPill tone={node.is_finished_product ? 'info' : 'quiet'}>
            {node.is_finished_product ? '成品整机' : node.product_type ?? '组件'}
          </StatusPill>
        ),
      },
      {
        key: 'min_depth',
        label: '路径深度',
        width: 96,
        minWidth: 80,
        maxWidth: 120,
        filter: 'number',
        filterValueGetter: (node) => node.min_depth,
        render: (node) => <span className="rd-col-nowrap">L{node.min_depth}</span>,
      },
      {
        key: 'per_unit_qty',
        label: '单机累计用量',
        align: 'right',
        width: 124,
        minWidth: 104,
        maxWidth: 160,
        filter: 'number',
        filterValueGetter: (node) => node.per_unit_qty,
        render: (node) => (
          <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {node.per_unit_qty} {node.unit}
          </span>
        ),
      },
      {
        key: 'ex_protected',
        label: '防爆安规护栏',
        width: 124,
        minWidth: 104,
        maxWidth: 160,
        filter: true,
        filterValueGetter: (node) => (node.ex_protected ? '防爆受控' : '常规放行'),
        render: (node) =>
          node.ex_protected ? (
            <StatusPill tone="danger">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ShieldAlert size={11} />
                防爆受控
              </span>
            </StatusPill>
          ) : (
            <StatusPill tone="ok">常规放行</StatusPill>
          ),
      },
      {
        key: 'actions',
        label: '操作',
        width: 132,
        minWidth: 116,
        maxWidth: 160,
        render: (node) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onPrefillDisposition(resultPartCode, node.sap_code)}
          >
            登记库存处置
          </Button>
        ),
      },
    ],
    [onPrefillDisposition, resultPartCode],
  );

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
            options={Array.from({ length: MAX_IMPACT_TRAVERSAL_DEPTH }, (_, i) => i + 1).map((d) => ({
              value: d,
              label: `最多 ${d} 层`,
            }))}
          />
        </label>

        <Button
          type="button"
          size="sm"
          data-testid="impact-analyze-btn"
          disabled={loading || !partSapCode.trim()}
          onClick={onRunAnalyze}
        >
          <Layers size={14} />
          {loading ? '穿透计算中...' : '一键穿透影响范围'}
        </Button>

        {result && finishedCodes.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="impact-to-mass-replace-btn"
            onClick={() => onPrefillMassReplace(result.part_sap_code, finishedCodes)}
          >
            带入 {finishedCodes.length} 款整机至批量替料
          </Button>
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
                {result.part_rev && <StatusPill tone="quiet">版本 {result.part_rev}</StatusPill>}
                {result.cycle_detected && (
                  <span data-testid="impact-cycle-badge">
                    <StatusPill tone="warn">已拦截 {result.cycles_skipped} 条 BOM 环路</StatusPill>
                  </span>
                )}
                {result.truncated && (
                  <span data-testid="impact-truncated-badge">
                    <StatusPill tone="danger">
                      结果已截断（{result.truncation_reasons.join('/')}）
                    </StatusPill>
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span data-testid="impact-risk-badge">
                  <StatusPill tone={getRiskTone(result.risk_level)}>
                    风险评分 {result.risk_score} · {ECN_IMPACT_RISK_LABELS[result.risk_level]}
                  </StatusPill>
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
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>受影响 成品整机</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.finished_product_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>波及上级组件</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.assembly_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>在研 IPD 项目</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: ECN_IMPACT_TOKENS.textPrimary, marginTop: 2 }}>
                  {result.summary.active_project_count}
                </div>
              </div>
              <div style={SUB_CARD_STYLE}>
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>防爆/安规证书</div>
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
                <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>防爆禁替锁</div>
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
                >
                  <StatusPill tone={item.dept === '安规防爆' ? 'danger' : 'info'}>
                    {item.dept}
                  </StatusPill>
                </span>
              ))}
            </div>
          </div>

          {/* Affected Assemblies & Finished Products */}
          <CollectionView<ImpactedAssemblyNode>
            label="受影响上级组件与成品整机清单"
            items={result.affected_assemblies}
            getItemId={getAssemblyId}
            columns={assemblyColumns}
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: `ecn-impact-${result.part_sap_code}` }}
            emptyTitle="当前料号暂未匹配到任何上级 BOM 引用。"
            contextBar={
              <span style={{ fontSize: 13, fontWeight: 600, color: ECN_IMPACT_TOKENS.textPrimary }}>
                受影响上级组件与 成品整机清单（穿透深度 {result.reached_depth} 层）
              </span>
            }
          />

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
                        {proj.stage && <StatusPill tone="info">{proj.stage}</StatusPill>}
                      </div>
                      <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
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
                        <StatusPill tone={cert.is_ex_cert ? 'danger' : 'warn'}>{cert.cert_type}</StatusPill>
                      </div>
                      <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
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
                        <StatusPill tone="danger">
                          {lock.allow_substitute_with_ecr ? '需 ECN 特批' : '绝对禁替'}
                        </StatusPill>
                      </div>
                      {lock.reason && (
                        <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 4 }}>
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
