import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { signalLineLabel } from '../../shared/product-lines';
import { usePlatformLines } from '../admin-config/runtime';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  computeWeightedScore,
  INTEL_CATEGORIES,
  INTEL_CATEGORY_LABELS,
  INTEL_PRODUCT_LINES,
  INTEL_SOURCE_CHANNELS,
  INTEL_SOURCE_CHANNEL_LABELS,
  type IntelCategory,
  type IntelProductLine,
  type IntelSignalUpsertInput,
  type IntelSourceChannel,
} from '../../shared/intel-intake/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_PURPLE_STYLE,
  BTN_SECONDARY_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
} from './intelIntakeStyles';

export interface IntelIntakeModalProps {
  open: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: IntelSignalUpsertInput) => Promise<void>;
}

export function IntelIntakeModal({
  open,
  saving,
  error,
  onClose,
  onSubmit,
}: IntelIntakeModalProps) {
  const platformLines = usePlatformLines();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [sourceChannel, setSourceChannel] = useState<IntelSourceChannel>('customer_voc');
  const [productLine, setProductLine] = useState<IntelProductLine>('IM');
  const [category, setCategory] = useState<IntelCategory>('customer_pain');
  const [sourceUrl, setSourceUrl] = useState('');
  const [scoreStrategic, setScoreStrategic] = useState(4);
  const [scoreRevenue, setScoreRevenue] = useState(3);
  const [scoreUrgency, setScoreUrgency] = useState(3);
  const [scoreEffort, setScoreEffort] = useState(3);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setSummary('');
    setSourceChannel('customer_voc');
    setProductLine('IM');
    setCategory('customer_pain');
    setSourceUrl('');
    setScoreStrategic(4);
    setScoreRevenue(3);
    setScoreUrgency(3);
    setScoreEffort(3);
  }, [open]);

  if (!open) return null;

  const previewScore = computeWeightedScore({
    score_strategic: scoreStrategic,
    score_revenue: scoreRevenue,
    score_urgency: scoreUrgency,
    score_effort: scoreEffort,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await onSubmit({
      title: title.trim(),
      summary: summary.trim(),
      source_channel: sourceChannel,
      product_line: productLine,
      category,
      source_url: sourceUrl.trim() || null,
      score_strategic: scoreStrategic,
      score_revenue: scoreRevenue,
      score_urgency: scoreUrgency,
      score_effort: scoreEffort,
    });
  };

  return (
    <Overlay
      onRequestClose={onClose} canClose={() => !(saving)} protectChanges
      aria-label="录入情报或研发创意"
      style={{
        position: 'fixed',
        inset: 0,

        backgroundColor: 'rgba(15, 23, 42, 0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: 560,
          backgroundColor: SURFACE_BASE,
          borderRadius: 10,
          border: BORDER_SUBTLE,
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 16px 40px rgba(15, 23, 42, 0.16)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: TEXT_PRIMARY }}>
            录入外部情报 / 研发创意
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            onClick={onClose}
            style={{ ...BTN_SECONDARY_STYLE, padding: 4 }}
          >
            <X size={15} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              padding: '8px 10px',
              borderRadius: 6,
              backgroundColor: 'var(--cs-danger-bg)',
              color: 'var(--cs-danger-fg)',
              fontSize: 12.5,
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label htmlFor="intel-title" style={LABEL_STYLE}>
              情报 / 创意标题 *
            </label>
            <input
              id="intel-title"
              type="text"
              required
              placeholder="例如：竞品发布 128 通道防护监视器，建议补齐 Ex ia 认证与高频模式"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
            <div>
              <label htmlFor="intel-line" style={LABEL_STYLE}>
                归属产线
              </label>
              <RdSelect
                id="intel-line"
                value={productLine}
                onValueChange={(nextValue) => setProductLine(nextValue as IntelProductLine)}
                style={INPUT_STYLE}
                options={INTEL_PRODUCT_LINES.map((line) => ({ value: line, label: signalLineLabel(line, platformLines) }))}
              />
            </div>
            <div>
              <label htmlFor="intel-channel" style={LABEL_STYLE}>
                来源渠道
              </label>
              <RdSelect
                id="intel-channel"
                value={sourceChannel}
                onValueChange={(nextValue) => setSourceChannel(nextValue as IntelSourceChannel)}
                style={INPUT_STYLE}
                options={INTEL_SOURCE_CHANNELS.map((ch) => ({ value: ch, label: INTEL_SOURCE_CHANNEL_LABELS[ch] }))}
              />
            </div>
            <div>
              <label htmlFor="intel-category" style={LABEL_STYLE}>
                情报分类
              </label>
              <RdSelect
                id="intel-category"
                value={category}
                onValueChange={(nextValue) => setCategory(nextValue as IntelCategory)}
                style={INPUT_STYLE}
                options={INTEL_CATEGORIES.map((cat) => ({ value: cat, label: INTEL_CATEGORY_LABELS[cat] }))}
              />
            </div>
          </div>

          <div>
            <label htmlFor="intel-summary" style={LABEL_STYLE}>
              洞察摘要（严禁填入客户手机号/邮箱等个人隐私）
            </label>
            <Textarea
              id="intel-summary"
              rows={3}
              placeholder="记录关键技术规格差异、客户场景痛点与预期商业影响..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              style={{ ...INPUT_STYLE, resize: 'vertical' }}
            />
          </div>

          <div>
            <label htmlFor="intel-source-url" style={LABEL_STYLE}>
              参考来源链接（仅允许 HTTPS，可选）
            </label>
            <input
              id="intel-source-url"
              type="url"
              placeholder="https://example.org/reference"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>

          <div
            style={{
              backgroundColor: SURFACE_MUTED,
              border: BORDER_SUBTLE,
              borderRadius: 8,
              padding: 10,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ fontWeight: 600, color: TEXT_PRIMARY }}>初始价值评分卡（1-5）</span>
              <span style={{ color: TEXT_MUTED }}>
                预估综合分：<strong style={{ color: TEXT_PRIMARY }}>{previewScore.toFixed(1)}</strong> / 100
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
              <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                战略契合 ({scoreStrategic})
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={scoreStrategic}
                  onChange={(e) => setScoreStrategic(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </label>
              <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                商业收益 ({scoreRevenue})
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={scoreRevenue}
                  onChange={(e) => setScoreRevenue(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </label>
              <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                市场紧迫 ({scoreUrgency})
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={scoreUrgency}
                  onChange={(e) => setScoreUrgency(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </label>
              <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                投入难度 ({scoreEffort}，越小越省力)
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={scoreEffort}
                  onChange={(e) => setScoreEffort(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </label>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={onClose} style={BTN_SECONDARY_STYLE} disabled={saving}>
              取消
            </button>
            <button type="submit" style={BTN_PRIMARY_PURPLE_STYLE} disabled={saving || !title.trim()}>
              {saving ? '保存中...' : '保存情报'}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
}
