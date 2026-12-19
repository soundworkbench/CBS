import { X } from 'lucide-react';
import { Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useEffect, useState } from 'react';
import {
  ALLOWED_TECH_OWNER_ROLES,
  CBB_TRL_DEFAULT_NPI_TARGET,
  TECH_DOMAINS,
  TECH_DOMAIN_META,
  TRL_LEVEL_DEFINITIONS,
  TRL_RISK_FLAG_META,
  computeTrlRiskFlag,
  type AllowedTechOwnerRole,
  type TechDomain,
  type TechTrlAssessmentRecord,
  type TechTrlCreateInput,
  type TechTrlUpdateInput,
} from '../../shared/cbb-trl-score/index';
import {
  CTS_TOKENS,
  bannerStyle,
  inputStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  trlRiskPalette,
} from './cbbTrlScoreStyles';

export interface TechTrlModalProps {
  open: boolean;
  editing: TechTrlAssessmentRecord | null;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmitCreate: (input: TechTrlCreateInput) => Promise<void>;
  onSubmitUpdate: (input: TechTrlUpdateInput) => Promise<void>;
}

export const TechTrlModal: React.FC<TechTrlModalProps> = ({
  open,
  editing,
  submitting,
  error,
  onClose,
  onSubmitCreate,
  onSubmitUpdate,
}) => {
  const [techCode, setTechCode] = useState('');
  const [techName, setTechName] = useState('');
  const [techDomain, setTechDomain] = useState<TechDomain>('signal_processing');
  const [currentTrl, setCurrentTrl] = useState<number>(4);
  const [targetTrlForNpi, setTargetTrlForNpi] = useState<number>(CBB_TRL_DEFAULT_NPI_TARGET);
  const [ownerName, setOwnerName] = useState('预研负责人');
  const [linkedProjectsText, setLinkedProjectsText] = useState('');
  const [evidenceSummary, setEvidenceSummary] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setTechCode(editing.techCode);
      setTechName(editing.techName);
      setTechDomain(editing.techDomain);
      setCurrentTrl(editing.currentTrl);
      setTargetTrlForNpi(editing.targetTrlForNpi);
      setOwnerName(editing.ownerName);
      setLinkedProjectsText(editing.linkedProjectCodes.join(', '));
      setEvidenceSummary(editing.evidenceSummary);
    } else {
      setTechCode('');
      setTechName('');
      setTechDomain('signal_processing');
      setCurrentTrl(4);
      setTargetTrlForNpi(CBB_TRL_DEFAULT_NPI_TARGET);
      setOwnerName('预研负责人');
      setLinkedProjectsText('');
      setEvidenceSummary('');
    }
  }, [open, editing]);

  if (!open) return null;

  const previewRisk = computeTrlRiskFlag(currentTrl, targetTrlForNpi);
  const previewPalette = trlRiskPalette(previewRisk);
  const previewMeta = TRL_RISK_FLAG_META[previewRisk];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const linkedProjectCodes = linkedProjectsText
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (editing) {
      await onSubmitUpdate({
        id: editing.id,
        techName,
        techDomain,
        currentTrl,
        targetTrlForNpi,
        ownerName,
        linkedProjectCodes,
        evidenceSummary,
        expectedLockVersion: editing.lockVersion,
      });
    } else {
      await onSubmitCreate({
        techCode,
        techName,
        techDomain,
        currentTrl,
        targetTrlForNpi,
        ownerName,
        linkedProjectCodes,
        evidenceSummary,
      });
    }
  };

  return (
    <Overlay
      onRequestClose={onClose} canClose={() => !(submitting)} protectChanges
      aria-label={editing ? '更新核心技术 TRL 评估' : '新增核心技术 TRL 评估'}
      data-testid="tech-trl-modal"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',

      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          width: '100%',
          maxWidth: '560px',
          backgroundColor: CTS_TOKENS.bgCard,
          borderRadius: CTS_TOKENS.radiusCard,
          border: `1px solid ${CTS_TOKENS.border}`,
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
          maxHeight: '90vh',
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700 }}>
            {editing ? `更新 TRL 评估 · ${editing.techCode}` : '新增核心技术 TRL 1–9 评估'}
          </h3>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>

        {error ? <div style={bannerStyle('error')}>{error}</div> : null}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              核心技术编码 *
            </span>
            <input
              type="text"
              required
              disabled={Boolean(editing)}
              data-testid="trl-modal-code"
              placeholder="TECH-AC-001"
              value={techCode}
              onChange={(e) => setTechCode(e.target.value)}
              style={{
                ...inputStyle,
                backgroundColor: editing ? CTS_TOKENS.bgSubtle : CTS_TOKENS.bgCard,
              }}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              技术领域 *
            </span>
            <RdSelect
              data-testid="trl-modal-domain"
              value={techDomain}
              onValueChange={(nextValue) => setTechDomain(nextValue as TechDomain)}
              style={inputStyle}
              options={TECH_DOMAINS.map((d) => ({ value: d, label: TECH_DOMAIN_META[d].label }))}
            />
          </label>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
            核心技术名称 *
          </span>
          <input
            type="text"
            required
            data-testid="trl-modal-name"
            placeholder="例如 128 通道宽频信号波束形成算法"
            value={techName}
            onChange={(e) => setTechName(e.target.value)}
            style={inputStyle}
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              当前 TRL 等级 (1–9) *
            </span>
            <RdSelect
              data-testid="trl-modal-current"
              value={currentTrl}
              onValueChange={(nextValue) => setCurrentTrl(Number(nextValue))}
              style={inputStyle}
              options={TRL_LEVEL_DEFINITIONS.map((lvl) => ({ value: lvl.level, label: `${lvl.label} · ${lvl.phase}` }))}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              NPI 立项准入目标 TRL (默认 6)
            </span>
            <RdSelect
              data-testid="trl-modal-target"
              value={targetTrlForNpi}
              onValueChange={(nextValue) => setTargetTrlForNpi(Number(nextValue))}
              style={inputStyle}
              options={TRL_LEVEL_DEFINITIONS.map((lvl) => ({ value: lvl.level, label: `${lvl.label} · ${lvl.phase}` }))}
            />
          </label>
        </div>

        {/* Live risk preview */}
        <div
          data-testid="trl-modal-risk-preview"
          style={{
            padding: '10px 12px',
            borderRadius: CTS_TOKENS.radiusControl,
            backgroundColor: previewPalette.bg,
            border: `1px solid ${previewPalette.border}`,
            color: previewPalette.fg,
            fontSize: '12px',
            fontWeight: 600,
          }}
        >
          自动准入判定：{previewMeta.label} — {previewMeta.description}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              关联项目/整机编码（逗号分隔）
            </span>
            <input
              type="text"
              data-testid="trl-modal-projects"
              placeholder="PROJECT-LAB-01, 7019997377"
              value={linkedProjectsText}
              onChange={(e) => setLinkedProjectsText(e.target.value)}
              style={inputStyle}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
              责任岗位角色（规范称谓，零个人 PII）
            </span>
            <RdSelect
              data-testid="trl-modal-owner"
              value={
                (ALLOWED_TECH_OWNER_ROLES as readonly string[]).includes(ownerName)
                  ? ownerName
                  : '预研负责人'
              }
              onValueChange={(nextValue) => setOwnerName(nextValue as AllowedTechOwnerRole)}
              style={inputStyle}
              options={ALLOWED_TECH_OWNER_ROLES.map((role) => ({ value: role, label: role }))}
            />
          </label>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
            成熟度验证依据摘要
          </span>
          <Textarea
            rows={3}
            data-testid="trl-modal-evidence"
            placeholder="记录实验室样机测试报告编号、现场试点工况或防爆认证阶段依据…"
            value={evidenceSummary}
            onChange={(e) => setEvidenceSummary(e.target.value)}
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </label>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
          <button type="button" onClick={onClose} style={secondaryBtnStyle}>
            取消
          </button>
          <button
            type="submit"
            data-testid="trl-modal-submit"
            disabled={submitting}
            style={{ ...primaryBtnStyle, opacity: submitting ? 0.6 : 1 }}
          >
            {submitting ? '保存中…' : editing ? '保存评估更新' : '创建 TRL 评估'}
          </button>
        </div>
      </form>
    </Overlay>
  );
};
