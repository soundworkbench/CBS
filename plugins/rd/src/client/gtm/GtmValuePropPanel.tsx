import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Plus,
  RefreshCw,
  Shield,
  Swords,
} from 'lucide-react';
import {
  createDefaultAppealsScores,
  GTM_APPEALS_DIMENSION_LABELS,
  GTM_APPEALS_DIMENSIONS,
  GTM_VALUE_PROP_ITEM_TYPE_LABELS,
  GTM_VALUE_PROP_ITEM_TYPES,
  GTM_VALUE_PROP_STATUS_LABELS,
  type GtmValuePropItemType,
  type GtmValuePropRecord,
  type GtmValuePropStatus,
} from '../../shared/gtm/index';
import type { GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmButton, gtmChip, gtmGrid, gtmNotice, type GtmTone } from './gtmStyles';

export interface GtmValuePropPanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  productId?: string | number | null;
  onDataChanged?: () => void;
}

const VP_STATUS_TONES: Record<GtmValuePropStatus, GtmTone> = {
  draft: 'neutral',
  verified: 'success',
  archived: 'neutral',
};

export const GtmValuePropPanel: React.FC<GtmValuePropPanelProps> = ({
  api,
  canWrite = true,
  productId,
  onDataChanged,
}) => {
  const productScopeId =
    productId !== undefined && productId !== null && String(productId).trim()
      ? String(productId).trim()
      : undefined;
  const [items, setItems] = useState<GtmValuePropRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<GtmValuePropItemType | ''>('');
  const [searchQ, setSearchQ] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [itemType, setItemType] = useState<GtmValuePropItemType>('ffab_card');
  const [title, setTitle] = useState('');
  const [targetSegment, setTargetSegment] = useState('电力电网部件缺陷巡检');
  const [featureText, setFeatureText] = useState('');
  const [functionText, setFunctionText] = useState('');
  const [advantageText, setAdvantageText] = useState('');
  const [benefitText, setBenefitText] = useState('');
  const [competitorBrand, setCompetitorBrand] = useState('');
  const [competitorClaim, setCompetitorClaim] = useState('');
  const [referenceCounter, setReferenceCounter] = useState('');
  const [evidenceText, setEvidenceText] = useState('');

  const loadItems = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listValuePropositions({
        item_type: typeFilter || undefined,
        q: searchQ.trim() || undefined,
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
      });
      setItems(res.items);
    } catch (err) {
      setErrorMsg(errorText(err, '加载卖点与竞争工作台数据失败'));
    } finally {
      setLoading(false);
    }
  }, [api, typeFilter, searchQ, productScopeId]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !targetSegment.trim()) {
      setErrorMsg('请填写条目标题与目标细分行业');
      return;
    }
    setBusyId(-1);
    setErrorMsg(null);
    try {
      const payload =
        itemType === 'appeals_profile'
          ? {
              ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
              item_type: 'appeals_profile' as const,
              title: title.trim(),
              target_segment: targetSegment.trim(),
              appeals_scores_json: createDefaultAppealsScores(),
            }
          : itemType === 'ffab_card'
            ? {
                ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
                item_type: 'ffab_card' as const,
                title: title.trim(),
                target_segment: targetSegment.trim(),
                ffab_json: {
                  feature: featureText.trim() || '128 通道高频光学麦克风阵列',
                  function: functionText.trim() || '支持 2–100 kHz 光谱波段实时波束成形定位',
                  advantage: advantageText.trim() || '较传统单点检测效率提升 5 倍，抗噪信噪比领先',
                  benefit: benefitText.trim() || '大幅降低非计划停机损失，缩短高压巡检窗口',
                },
              }
            : {
                ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
                item_type: 'battlecard' as const,
                title: title.trim(),
                target_segment: targetSegment.trim(),
                battlecard_json: {
                  competitor_brand: competitorBrand.trim() || '国际竞品品牌 A',
                  competitor_claim: competitorClaim.trim() || '主打海外通用工业市场长历史口碑',
                  reference_counter:
                    referenceCounter.trim() || '基准产品具备防护认证全谱系与本土 FAE 24 小时响应及更高信噪比实测数据',
                  evidence_refs: evidenceText
                    .split(/[,\n，]+/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                },
              };

      await api.upsertValueProposition(payload);
      setTitle('');
      setCreateOpen(false);
      await loadItems();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '保存卖点与竞争条目失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleVerify = async (record: GtmValuePropRecord, nextStatus: GtmValuePropStatus) => {
    setBusyId(record.id);
    setErrorMsg(null);
    try {
      await api.updateValuePropositionStatus({
        id: record.id,
        expected_lock_version: record.lock_version,
        status: nextStatus,
      });
      await loadItems();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '变更核验状态失败'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={styles.stack} data-gtm-panel="gtm-value-prop">
      <div style={styles.card}>
        <div style={styles.split}>
          <div>
            <h2 style={styles.panelTitle}>
              <Swords style={styles.panelIcon} />
              卖点与竞争工作台（$APPEALS / FFAB / Battlecard）
            </h2>
            <p style={styles.caption}>
              沉淀 8 维 $APPEALS 客户价值对标、FFAB 卖点卡片与企业级竞品攻防卡（严禁个人 PII，仅记录企业与实测证据）
            </p>
          </div>
          <div style={styles.row}>
            <button
              type="button"
              onClick={() => void loadItems()}
              style={gtmButton()}
            >
              <RefreshCw style={styles.icon} />
              刷新
            </button>
            {canWrite && <button
              type="button"
              data-gtm-vp-new-btn="true"
              onClick={() => setCreateOpen((v) => !v)}
              style={gtmButton('primary')}
            >
              <Plus style={styles.icon} />
              新增卖点 / 攻防卡
            </button>}
          </div>
        </div>

        <div style={styles.filterRow}>
          <button
            type="button"
            onClick={() => setTypeFilter('')}
            style={gtmButton(typeFilter === '' ? 'primary' : 'neutral')}
          >
            全部类型
          </button>
          {GTM_VALUE_PROP_ITEM_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              style={gtmButton(typeFilter === t ? 'primary' : 'neutral')}
            >
              {GTM_VALUE_PROP_ITEM_TYPE_LABELS[t]}
            </button>
          ))}
          <input
            type="text"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="搜索标题、细分行业或竞品品牌..."
            style={styles.search}
          />
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{ ...gtmNotice('danger'), marginTop: 12 }}
          >
            <AlertTriangle style={styles.alertIcon} />
            <span>{errorMsg}</span>
          </div>
        )}

        {canWrite && createOpen && (
          <form
            onSubmit={handleCreate}
            style={styles.form}
          >
            <div style={styles.fields}>
              <RdSelect aria-label="价值主张类型"
                value={itemType}
                onValueChange={(nextValue) => setItemType(nextValue as GtmValuePropItemType)}
                style={styles.control}
                options={GTM_VALUE_PROP_ITEM_TYPES.map((t) => ({ value: t, label: GTM_VALUE_PROP_ITEM_TYPE_LABELS[t] }))}
              />
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="条目标题（如 GRID14 气体泄漏定位 FFAB）"
                style={styles.control}
              />
              <input
                type="text"
                value={targetSegment}
                onChange={(e) => setTargetSegment(e.target.value)}
                placeholder="目标细分行业（如 石化炼化 / 电网变电）"
                style={styles.control}
              />
            </div>

            {itemType === 'ffab_card' && (
              <div style={gtmGrid(240)}>
                <input
                  type="text"
                  value={featureText}
                  onChange={(e) => setFeatureText(e.target.value)}
                  placeholder="Feature 特性"
                  style={styles.control}
                />
                <input
                  type="text"
                  value={functionText}
                  onChange={(e) => setFunctionText(e.target.value)}
                  placeholder="Function 功能"
                  style={styles.control}
                />
                <input
                  type="text"
                  value={advantageText}
                  onChange={(e) => setAdvantageText(e.target.value)}
                  placeholder="Advantage 竞争优势"
                  style={styles.control}
                />
                <input
                  type="text"
                  value={benefitText}
                  onChange={(e) => setBenefitText(e.target.value)}
                  placeholder="Benefit 客户商业收益"
                  style={styles.control}
                />
              </div>
            )}

            {itemType === 'battlecard' && (
              <div style={gtmGrid(240)}>
                <input
                  type="text"
                  value={competitorBrand}
                  onChange={(e) => setCompetitorBrand(e.target.value)}
                  placeholder="竞品品牌（仅企业/产品维度）"
                  style={styles.control}
                />
                <input
                  type="text"
                  value={evidenceText}
                  onChange={(e) => setEvidenceText(e.target.value)}
                  placeholder="实测或洞察证据编号（逗号分隔）"
                  style={styles.control}
                />
                <Textarea
                  rows={2}
                  value={competitorClaim}
                  onChange={(e) => setCompetitorClaim(e.target.value)}
                  placeholder="竞品常见宣传话术"
                  style={styles.control}
                />
                <Textarea
                  rows={2}
                  value={referenceCounter}
                  onChange={(e) => setReferenceCounter(e.target.value)}
                  placeholder="基准产品反击要点与差异化证明"
                  style={styles.control}
                />
              </div>
            )}

            <div style={styles.end}>
              <button
                type="submit"
                disabled={busyId === -1}
                style={gtmButton('primary', busyId === -1)}
              >
                保存条目
              </button>
            </div>
          </form>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div style={styles.empty}>
          正在加载卖点与竞争条目...
        </div>
      ) : items.length === 0 ? (
        <div style={styles.empty}>
          暂无卖点与竞争条目，可点击右上角新增 $APPEALS 评分、FFAB 卖点卡或竞品攻防卡。
        </div>
      ) : (
        <div style={styles.stack}>
          {items.map((item) => (
            <article
              key={item.id}
              data-gtm-vp-card={item.item_type}
              style={styles.card}
            >
              <div style={styles.split}>
                <div style={styles.wrap}>
                  <span style={gtmChip('accent')}>
                    {GTM_VALUE_PROP_ITEM_TYPE_LABELS[item.item_type]}
                  </span>
                  <h3 style={styles.itemTitle}>{item.title}</h3>
                  <span
                    style={gtmChip(VP_STATUS_TONES[item.status])}
                  >
                    {GTM_VALUE_PROP_STATUS_LABELS[item.status]}
                  </span>
                </div>
                <div style={styles.row}>
                  <span style={styles.caption}>目标细分：{item.target_segment}</span>
                  {canWrite && item.status === 'draft' && (
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void handleVerify(item, 'verified')}
                      style={gtmButton('success', busyId === item.id)}
                    >
                      <CheckCircle2 style={styles.icon} />
                      核验生效
                    </button>
                  )}
                </div>
              </div>

              {item.item_type === 'appeals_profile' && item.appeals_scores_json && (
                <div style={styles.details}>
                  <div style={styles.smallSplit}>
                    <span>$APPEALS 8 维评分对比（1–5 分制）</span>
                    <span style={styles.row}>
                      <span style={styles.inlineMuted}>
                        <span style={styles.dot} />
                        基准产品得分
                      </span>
                      <span style={styles.inlineMuted}>
                        <span style={styles.baselineDot} />
                        竞品基准
                      </span>
                    </span>
                  </div>
                  {GTM_APPEALS_DIMENSIONS.map((dim) => {
                    const entry = item.appeals_scores_json![dim];
                    if (!entry) return null;
                    const delta = Number((entry.reference - entry.competitor).toFixed(1));
                    return (
                      <div key={dim} style={styles.scoreRow}>
                        <div style={styles.truncate}>
                          {GTM_APPEALS_DIMENSION_LABELS[dim]}
                        </div>
                        <div style={styles.compact}>
                          <div style={styles.track}>
                            <div
                              style={{ ...styles.fill, width: `${(entry.reference / 5) * 100}%` }}
                            />
                          </div>
                          <div style={styles.thinTrack}>
                            <div
                              style={{ ...styles.baselineFill, width: `${(entry.competitor / 5) * 100}%` }}
                            />
                          </div>
                        </div>
                        <div style={styles.score}>
                          <span style={styles.brandText}>{entry.reference}</span>
                          <span style={styles.small}> / {entry.competitor}</span>
                          <span
                            style={{ ...(delta > 0 ? styles.successText : delta < 0 ? styles.dangerText : styles.small), marginInlineStart: 4 }}
                          >
                            ({delta >= 0 ? `+${delta}` : delta})
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {item.item_type === 'ffab_card' && item.ffab_json && (
                <div style={{ ...gtmGrid(150), marginTop: 12 }}>
                  <div style={styles.metric}>
                    <div style={styles.sectionLabel}>
                      Feature · 产品特性
                    </div>
                    <p style={styles.value}>{item.ffab_json.feature}</p>
                  </div>
                  <div style={styles.metric}>
                    <div style={styles.sectionLabel}>
                      Function · 核心功能
                    </div>
                    <p style={styles.value}>{item.ffab_json.function}</p>
                  </div>
                  <div style={styles.metric}>
                    <div style={styles.sectionLabel}>
                      Advantage · 竞争优势
                    </div>
                    <p style={styles.value}>{item.ffab_json.advantage}</p>
                  </div>
                  <div style={styles.metric}>
                    <div style={styles.sectionLabel}>
                      <Award style={styles.icon} />
                      Benefit · 客户收益
                    </div>
                    <p style={styles.value}>{item.ffab_json.benefit}</p>
                  </div>
                </div>
              )}

              {item.item_type === 'battlecard' && item.battlecard_json && (
                <div style={styles.details}>
                  <div style={gtmGrid(240)}>
                    <div style={styles.metric}>
                      <div style={styles.fieldLabel}>
                        竞品品牌：{item.battlecard_json.competitor_brand} · 宣称要点
                      </div>
                      <p style={styles.value}>
                        {item.battlecard_json.competitor_claim}
                      </p>
                    </div>
                    <div style={styles.metric}>
                      <div style={styles.brandText}>
                        <Shield style={styles.icon} />
                        基准产品核心反击与差异化话术
                      </div>
                      <p style={styles.value}>
                        {item.battlecard_json.reference_counter}
                      </p>
                    </div>
                  </div>
                  {item.battlecard_json.evidence_refs.length > 0 && (
                    <div style={styles.meta}>
                      <span style={styles.terms}>实测/洞察证据引用：</span>
                      {item.battlecard_json.evidence_refs.map((ref) => (
                        <span
                          key={ref}
                          style={styles.code}
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
