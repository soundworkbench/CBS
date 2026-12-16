import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Plus,
  RefreshCw,
  Target,
  TrendingUp,
} from 'lucide-react';
import {
  GTM_FUNNEL_STAGE_LABELS,
  GTM_FUNNEL_STAGES,
  GTM_ORDER_OUTCOME_LABELS,
  GTM_ORDER_OUTCOMES,
  GTM_ORDER_SLOT_LABELS,
  GTM_ORDER_SLOTS,
  GTM_WIN_LOSS_REASON_LABELS,
  GTM_WIN_LOSS_REASON_TAGS,
  SHELF_PROMOTION_NOTICE,
  type GtmFirstOrderRecord,
  type GtmFirstOrderRecordType,
  type GtmFunnelStage,
  type GtmOrderOutcome,
  type GtmOrderSlot,
  type GtmShelfPromotionGroup,
  type GtmWinLossReasonTag,
} from '../../shared/gtm/index';
import type { PostLaunchReviewCreateInput, PostLaunchReviewRecord } from '../../shared/commercial-loop/index';
import type { RdMetricGapActionRecord } from '../../shared/product-workbench/index';
import { PostLaunchReviewSection } from '../commercial-loop/PostLaunchReviewSection';
import type { GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmButton, gtmChip, gtmGrid, gtmNotice, type GtmTone } from './gtmStyles';

export interface GtmFirstOrdersPanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  productId?: string | number | null;
  onNavigatePath?: (path: string) => void;
  onDataChanged?: () => void;
}

const OUTCOME_BADGE_TONES: Record<GtmOrderOutcome, GtmTone> = {
  in_progress: 'accent',
  won: 'success',
  lost: 'danger',
};

export const GtmFirstOrdersPanel: React.FC<GtmFirstOrdersPanelProps> = ({
  api,
  canWrite = true,
  canViewBusinessFinancials = false,
  productId,
  onNavigatePath,
  onDataChanged,
}) => {
  const productScopeId =
    productId !== undefined && productId !== null && String(productId).trim()
      ? String(productId).trim()
      : undefined;
  const numericProductId =
    productScopeId && Number.isSafeInteger(Number(productScopeId)) && Number(productScopeId) > 0
      ? Number(productScopeId)
      : undefined;
  const [items, setItems] = useState<GtmFirstOrderRecord[]>([]);
  const [plrs, setPlrs] = useState<PostLaunchReviewRecord[]>([]);
  const [gapActions, setGapActions] = useState<RdMetricGapActionRecord[]>([]);
  const [plrBusy, setPlrBusy] = useState(false);
  const [funnelCounts, setFunnelCounts] = useState<Record<GtmFunnelStage, number>>({
    target_customer: 0,
    validation_proto: 0,
    first_three_lighthouse: 0,
    scale_replication: 0,
  });
  const [existingRatioPct, setExistingRatioPct] = useState(0);
  const [shelfGroups, setShelfGroups] = useState<GtmShelfPromotionGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<GtmFirstOrderRecordType | ''>('');

  const [createOpen, setCreateOpen] = useState(false);
  const [recordType, setRecordType] = useState<GtmFirstOrderRecordType>('lighthouse_order');
  const [orderSlot, setOrderSlot] = useState<GtmOrderSlot>('1');
  const [customerSegmentLabel, setCustomerSegmentLabel] = useState('');
  const [productLine, setProductLine] = useState('示例光学设备');
  const [funnelStage, setFunnelStage] = useState<GtmFunnelStage>('first_three_lighthouse');
  const [isExistingCustomer, setIsExistingCustomer] = useState(true);
  const [outcome, setOutcome] = useState<GtmOrderOutcome>('won');
  const [selectedTags, setSelectedTags] = useState<GtmWinLossReasonTag[]>(['performance']);
  const [reasonDetail, setReasonDetail] = useState('');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listFirstOrders({
        record_type: typeFilter || undefined,
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
      });
      setItems(res.items);
      setFunnelCounts(res.funnel_counts);
      setExistingRatioPct(res.existing_customer_ratio_pct);
      setShelfGroups(res.shelf_promotion_groups);
    } catch (err) {
      setErrorMsg(errorText(err, '加载前三单样板点与商业复盘失败'));
    } finally {
      setLoading(false);
    }
  }, [api, typeFilter, productScopeId]);

  const loadCommercialPlrs = useCallback(async () => {
    if (!canViewBusinessFinancials) {
      setPlrs([]);
      setGapActions([]);
      return;
    }
    try {
      const [plrRes, gapRes] = await Promise.all([
        api.listPostLaunchReviews
          ? api.listPostLaunchReviews(numericProductId ? { product_id: numericProductId } : {})
          : Promise.resolve({ items: [], total: 0 }),
        api.listPlrGapActions
          ? api.listPlrGapActions(numericProductId ? { product_id: numericProductId } : {})
          : Promise.resolve({ items: [], total: 0 }),
      ]);
      setPlrs(plrRes.items);
      setGapActions(gapRes.items);
    } catch (err) {
      setErrorMsg(errorText(err, '加载上市后商业复盘台账失败'));
    }
  }, [api, canViewBusinessFinancials, numericProductId]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    void loadCommercialPlrs();
  }, [loadCommercialPlrs]);

  const handleCreatePlr = async (input: PostLaunchReviewCreateInput) => {
    if (!api.createPostLaunchReview) return;
    setPlrBusy(true);
    try {
      await api.createPostLaunchReview(input);
      await loadCommercialPlrs();
      onDataChanged?.();
    } finally {
      setPlrBusy(false);
    }
  };

  const toggleTag = (tag: GtmWinLossReasonTag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerSegmentLabel.trim() || !productLine.trim()) {
      setErrorMsg('请填写企业行业脱敏分群标签与所属产品线');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.upsertFirstOrder({
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
        record_type: recordType,
        order_slot: recordType === 'lighthouse_order' ? orderSlot : null,
        customer_segment_label: customerSegmentLabel.trim(),
        funnel_stage: funnelStage,
        is_existing_customer: isExistingCustomer,
        outcome,
        win_loss_reasons_json: selectedTags.map((tag) => ({
          tag,
          impact: outcome === 'lost' ? 'negative' : 'positive',
          detail: reasonDetail.trim() || undefined,
        })),
        product_line: productLine.trim(),
      });
      setCustomerSegmentLabel('');
      setReasonDetail('');
      setCreateOpen(false);
      await loadOrders();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '保存样板点或复盘记录失败'));
    } finally {
      setBusy(false);
    }
  };

  const recommendedGroups = shelfGroups.filter((g) => g.recommended);

  return (
    <div style={styles.stack} data-gtm-panel="gtm-first-orders">
      <div style={styles.card}>
        <div style={styles.split}>
          <div>
            <h2 style={styles.panelTitle}>
              <Target style={styles.panelIcon} />
              前三单样板点与商业复盘（PLMM 新产品卖给老客户漏斗）
            </h2>
            <p style={styles.caption}>
              跟踪「目标客户 → 验证样机 → 前三单样板点 → 规模复制」，达成 3 单样板点自动提示收归公共货架；严守零个人 PII
            </p>
          </div>
          <div style={styles.row}>
            <span style={gtmChip('accent')}>
              老客户新产品占比 {existingRatioPct}%
            </span>
            <button
              type="button"
              onClick={() => void loadOrders()}
              style={gtmButton()}
            >
              <RefreshCw style={styles.icon} />
              刷新
            </button>
            {canWrite && <button
              type="button"
              data-gtm-orders-new-btn="true"
              onClick={() => setCreateOpen((v) => !v)}
              style={gtmButton('primary')}
            >
              <Plus style={styles.icon} />
              记录样板点 / Win-Loss
            </button>}
          </div>
        </div>

        {/* 4-Stage PLMM Funnel Strip */}
        <div style={{ ...gtmGrid(150), marginTop: 12 }}>
          {GTM_FUNNEL_STAGES.map((stage, idx) => (
            <div
              key={stage}
              data-gtm-funnel-stage={stage}
              style={styles.metric}
            >
              <div style={styles.smallSplit}>
                <span>阶段 {idx + 1}</span>
                <TrendingUp style={styles.icon} />
              </div>
              <div style={styles.metricLabel}>
                {GTM_FUNNEL_STAGE_LABELS[stage]}
              </div>
              <div style={styles.metricNumber}>{funnelCounts[stage]}</div>
            </div>
          ))}
        </div>

        {/* Shelf Promotion Alert Banner (>= 3 Lighthouse Orders) */}
        {recommendedGroups.length > 0 && (
          <div
            data-gtm-shelf-promotion-banner="true"
            style={{ ...gtmNotice('success'), display: 'block', marginTop: 12 }}
          >
            <div style={{ ...styles.row, ...styles.brandText }}>
              <Archive style={styles.successIcon} />
              {SHELF_PROMOTION_NOTICE}（已达 3 单样板点阈值）
            </div>
            <ul style={styles.blockList}>
              {recommendedGroups.map((g) => (
                <li key={g.group_key} style={styles.row}>
                  <CheckCircle2 style={styles.successIcon} />
                  <span>{g.notice}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div style={styles.filterRow}>
          <button
            type="button"
            onClick={() => setTypeFilter('')}
            style={gtmButton(typeFilter === '' ? 'primary' : 'neutral')}
          >
            全部记录
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter('lighthouse_order')}
            style={gtmButton(typeFilter === 'lighthouse_order' ? 'primary' : 'neutral')}
          >
            前三单样板点
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter('win_loss_review')}
            style={gtmButton(typeFilter === 'win_loss_review' ? 'primary' : 'neutral')}
          >
            Win/Loss 复盘
          </button>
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
            <div style={styles.control}>
              零 PII 护栏提示：仅允许录入企业行业/脱敏分群标签（如「华东大型石化炼化基地」），严禁录入个人姓名、手机号、邮箱或飞书 ID。
            </div>
            <div style={styles.fields}>
              <RdSelect aria-label="记录类型"
                value={recordType}
                onValueChange={(nextValue) => setRecordType(nextValue as GtmFirstOrderRecordType)}
                style={styles.control}
                options={[
                  { value: 'lighthouse_order', label: '前三单样板点' },
                  { value: 'win_loss_review', label: 'Win/Loss 商业复盘' },
                ]}
              />
              {recordType === 'lighthouse_order' && (
                <RdSelect aria-label="订单位置"
                  value={orderSlot}
                  onValueChange={(nextValue) => setOrderSlot(nextValue as GtmOrderSlot)}
                  style={styles.control}
                  options={GTM_ORDER_SLOTS.map((slot) => ({ value: slot, label: GTM_ORDER_SLOT_LABELS[slot] }))}
                />
              )}
              <input
                type="text"
                value={productLine}
                onChange={(e) => setProductLine(e.target.value)}
                placeholder="所属产品线"
                style={styles.control}
              />
              <input
                type="text"
                value={customerSegmentLabel}
                onChange={(e) => setCustomerSegmentLabel(e.target.value)}
                placeholder="企业/行业脱敏分群标签"
                style={styles.control}
              />
              <RdSelect aria-label="漏斗阶段"
                value={funnelStage}
                onValueChange={(nextValue) => setFunnelStage(nextValue as GtmFunnelStage)}
                style={styles.control}
                options={GTM_FUNNEL_STAGES.map((st) => ({ value: st, label: GTM_FUNNEL_STAGE_LABELS[st] }))}
              />
              <RdSelect aria-label="订单结果"
                value={outcome}
                onValueChange={(nextValue) => setOutcome(nextValue as GtmOrderOutcome)}
                style={styles.control}
                options={GTM_ORDER_OUTCOMES.map((o) => ({ value: o, label: GTM_ORDER_OUTCOME_LABELS[o] }))}
              />
            </div>

            <div style={styles.commands}>
              <label style={styles.inline}>
                <Checkbox
                  checked={isExistingCustomer}
                  onCheckedChange={(next) => setIsExistingCustomer(next === true)}
                />
                <span>老客户复购（新产品卖给老客户）</span>
              </label>
            </div>

            <div style={styles.commands}>
              <span style={styles.terms}>中标 / 丢单结构化归因：</span>
              {GTM_WIN_LOSS_REASON_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  style={gtmButton(selectedTags.includes(tag) ? 'accent' : 'neutral')}
                >
                  {GTM_WIN_LOSS_REASON_LABELS[tag]}
                </button>
              ))}
            </div>

            <div style={styles.row}>
              <input
                type="text"
                value={reasonDetail}
                onChange={(e) => setReasonDetail(e.target.value)}
                placeholder="补充复盘摘要（仅技术与商务客观事实，严禁个人信息）"
                style={styles.flexibleInput}
              />
              <button
                type="submit"
                disabled={busy}
                style={gtmButton('primary', busy)}
              >
                保存记录
              </button>
            </div>
          </form>
        )}
      </div>

      {loading && items.length === 0 ? (
        <div style={styles.empty}>
          正在加载前三单样板点与商业复盘...
        </div>
      ) : items.length === 0 ? (
        <div style={styles.empty}>
          暂无样板点或复盘记录，点击右上角开始沉淀前三单样板点与 Win/Loss 归因。
        </div>
      ) : (
        <div style={gtmGrid(380)}>
          {items.map((item) => (
            <article
              key={item.id}
              data-gtm-order-card={item.id}
              style={styles.card}
            >
              <div style={styles.topSplit}>
                <div>
                  <div style={styles.wrap}>
                    <span style={styles.pill}>
                      {item.record_type === 'lighthouse_order'
                        ? item.order_slot
                          ? GTM_ORDER_SLOT_LABELS[item.order_slot]
                          : '样板点订单'
                        : 'Win/Loss 商业复盘'}
                    </span>
                    <span
                      style={gtmChip(OUTCOME_BADGE_TONES[item.outcome])}
                    >
                      {GTM_ORDER_OUTCOME_LABELS[item.outcome]}
                    </span>
                    {item.is_existing_customer && (
                      <span style={gtmChip('accent')}>
                        老客户新产品
                      </span>
                    )}
                  </div>
                  <h3 style={styles.itemTitle}>
                    {item.customer_segment_label}
                  </h3>
                  <div style={styles.caption}>
                    产品线：{item.product_line} · 漏斗阶段：{GTM_FUNNEL_STAGE_LABELS[item.funnel_stage]}
                  </div>
                </div>

                {item.shelf_promotion_recommended && (
                  <span
                    data-gtm-shelf-badge="true"
                    style={gtmChip('success')}
                  >
                    {SHELF_PROMOTION_NOTICE}
                  </span>
                )}
              </div>

              {item.win_loss_reasons_json.length > 0 && (
                <div style={styles.filterRow}>
                  {item.win_loss_reasons_json.map((r, i) => (
                    <span
                      key={`${r.tag}-${i}`}
                      style={gtmChip(r.impact === 'negative' ? 'danger' : r.impact === 'positive' ? 'success' : 'neutral')}
                    >
                      {GTM_WIN_LOSS_REASON_LABELS[r.tag] ?? r.tag}
                      {r.detail ? `：${r.detail}` : ''}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <PostLaunchReviewSection
        items={plrs}
        businessCases={[]}
        busy={plrBusy}
        canWrite={canWrite && Boolean(api.createPostLaunchReview)}
        canViewBusinessFinancials={canViewBusinessFinancials}
        gapActions={gapActions}
        defaultProductId={numericProductId ?? null}
        onCreate={handleCreatePlr}
        onConvertGap={api.convertPlrGapToAction}
        onReopenGap={api.reopenPlrGapVerification}
        onNavigatePath={onNavigatePath}
      />
    </div>
  );
};
