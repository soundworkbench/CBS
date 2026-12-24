import { projectLineNames } from '../../shared/product-lines';
import { useDictionary, useEnabledDefault, usePlatformLines } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { dismissOverlayFromButton, requestOverlayDismiss } from '../ui/overlayStack';
/**
 * 3-step Native IPD Project Creation Wizard Modal.
 * Aligned 100% with Track A `CreateNativeProjectInputSchema` (.strict()).
 * Step 1: 基础信息 -> Step 2: 流程模板与节点裁剪 (S/A/B 自动推荐) -> Step 3: 目标里程碑排期
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Check, ChevronLeft, ChevronRight, Lock, X } from 'lucide-react';
import {
  computeRecommendedNodeKeys,
  DEFAULT_IPD_TEMPLATE_KEY,
  DEFAULT_IPD_TEMPLATES,
  IPD_PROJECT_CATEGORIES,
  IPD_PROJECT_LEVELS,
  isNodeLockedForGrade,
  type CreateNativeProjectInput,
  type CreateNativeProjectResult,
  type IpdProjectCategory,
  type IpdProjectGrade,
  type IpdProjectLevel,
  type IpdTemplate,
  type IpdTemplateCategory,
} from './ipdClientTypes.js';
import type { RdSnapshotResponse } from '../../shared/types';
import { createIpdProject, fetchIpdTemplates } from './ipdEngineApi.js';
import { extractSnapshotMemberNames, ProjectManagerCombobox } from './ProjectManagerCombobox.js';
import { useNocoBaseIpdAuth } from './useNocoBaseIpdAuth.js';
import {
  alertRowStyle, cardSurfaceStyle, fieldControlStyle, fieldGroupStyle, fieldLabelStyle, footerBarStyle,
  iconCloseButtonStyle, IPD_TOKENS, modalBackdropStyle, modalDialogStyle, mutedPillStyle, panelHeaderStyle,
  primaryButtonStyle, secondaryButtonStyle, selectableCardStyle, statusDotStyle, subtleCardStyle,
  twoColGridStyle, useIpdDialogLayer,
} from './ipdStyles.js';

export interface PlanningProductOption {
  code: string;
  label: string;
}

export interface CreateProjectWizardProps {
  open: boolean;
  apiClient?: APIClientLike | null;
  templates?: IpdTemplate[];
  planningProducts?: PlanningProductOption[];
  fallbackMembers?: readonly string[];
  snapshot?: RdSnapshotResponse | null;
  defaultName?: string;
  onClose: () => void;
  onSubmit?: (input: CreateNativeProjectInput) => Promise<CreateNativeProjectResult>;
  onCreated?: (
    created: CreateNativeProjectResult,
    input: CreateNativeProjectInput,
  ) => void;
}

const GRADE_OPTIONS: ReadonlyArray<{ key: IpdProjectGrade; title: string; sub: string }> = [
  { key: 'S', title: 'S 级 · 全新平台', sub: '全量管控节点，核心评审锁定' },
  { key: 'A', title: 'A 级 · 迭代升级', sub: '标准研发节点，按需裁剪专项' },
  { key: 'B', title: 'B 级 · 衍生改型', sub: '轻量敏捷节点，保留必选评审' },
];
const STEP_LABELS = [{ step: 1, title: '基础信息' }, { step: 2, title: '流程模板与节点裁剪' }, { step: 3, title: '目标里程碑排期' }] as const;
const EMPTY_PLANNING_PRODUCTS: PlanningProductOption[] = [];

function addDaysIso(base: Date, days: number): string {
  const next = new Date(base.getTime() + days * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`;
}

function buildDefaultMilestones(category: IpdTemplateCategory, now = new Date()): Array<{ key: string; label: string; date: string }> {
  return category === 'TDP'
    ? [
        { key: 'Charter', label: '立项评审 Charter', date: addDaysIso(now, 14) },
        { key: 'TR2', label: '总体方案 TR2', date: addDaysIso(now, 45) },
        { key: 'PDCP', label: '研发决策 PDCP', date: addDaysIso(now, 75) },
        { key: 'TR5', label: '技术货架固化 TR5', date: addDaysIso(now, 120) },
      ]
    : [
        { key: 'CDCP', label: '需求评审 CDCP', date: addDaysIso(now, 21) },
        { key: 'PDCP', label: '研发决策 PDCP', date: addDaysIso(now, 50) },
        { key: 'TR4', label: 'EVT 原型评审 TR4', date: addDaysIso(now, 95) },
        { key: 'TR5', label: 'DVT 交付评审 TR5', date: addDaysIso(now, 130) },
        { key: 'GA', label: '量产发布 GA', date: addDaysIso(now, 165) },
      ];
}

export function CreateProjectWizard({
  open,
  apiClient,
  templates: providedTemplates,
  planningProducts = EMPTY_PLANNING_PRODUCTS,
  fallbackMembers,
  snapshot,
  defaultName = '',
  onClose,
  onSubmit,
  onCreated,
}: CreateProjectWizardProps) {
  useNocoBaseIpdAuth(apiClient);

  const initialTemplate = providedTemplates?.[0] ?? DEFAULT_IPD_TEMPLATES[0];
  const [loadedTemplates, setLoadedTemplates] = useState<IpdTemplate[]>(
    providedTemplates?.length ? providedTemplates : [...DEFAULT_IPD_TEMPLATES],
  );
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState(defaultName);
  const lineNames = projectLineNames(usePlatformLines());
  const [selectedLine, setLineName] = useState('');
  const lineName = lineNames.includes(selectedLine) ? selectedLine : lineNames[0];
  const [planningProductCode, setPlanningProductCode] = useState<string>('');
  const [lpdtRoleCode, setLpdtRoleCode] = useState<string>('');
  const [projectTier, setProjectTier] = useState<IpdProjectLevel>('部门级');
  const categories = useDictionary('project_category');
  const [projectCategory, setProjectCategory] = useState<IpdProjectCategory>('进行中');
  useEnabledDefault(categories.items, projectCategory, setProjectCategory);
  const [grade, setGrade] = useState<IpdProjectGrade>('S');
  const [templateKey, setTemplateKey] = useState<string>(initialTemplate.templateKey);
  const [enabledNodeKeys, setEnabledNodeKeys] = useState<string[]>(() =>
    computeRecommendedNodeKeys(initialTemplate, 'S'),
  );
  const [milestones, setMilestones] = useState(() =>
    buildDefaultMilestones(initialTemplate.category),
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const gradeRef = useRef<IpdProjectGrade>(grade);
  gradeRef.current = grade;

  useIpdDialogLayer(open, dialogRef, onClose, () => !submittingRef.current, true);

  const resolvedFallbackMembers = useMemo(() => fallbackMembers ?? extractSnapshotMemberNames(snapshot), [fallbackMembers, snapshot]);
  const templates = useMemo(
    () => (providedTemplates?.length ? providedTemplates : loadedTemplates),
    [providedTemplates, loadedTemplates],
  );

  const activeTemplate = useMemo(
    () => templates.find((t) => t.templateKey === templateKey) ?? templates[0],
    [templates, templateKey],
  );

  // Reset full wizard state cleanly on open
  useEffect(() => {
    if (!open) return;
    const baseTpl = providedTemplates?.[0] ?? DEFAULT_IPD_TEMPLATES[0];
    setStep(1);
    setName(defaultName);
    setLineName('');
    setPlanningProductCode('');
    setLpdtRoleCode('');
    setProjectTier('部门级');
    setProjectCategory('进行中');
    setGrade('S');
    setTemplateKey(baseTpl.templateKey);
    setEnabledNodeKeys(computeRecommendedNodeKeys(baseTpl, 'S'));
    setMilestones(buildDefaultMilestones(baseTpl.category));
    setValidationError(null);
    setSubmitError(null);
    setIsSubmitting(false);
    submittingRef.current = false;
  }, [open, defaultName, providedTemplates]);

  // Load server templates & resync templateKey + enabledNodeKeys atomically
  useEffect(() => {
    if (!open || providedTemplates?.length) return;
    const controller = new AbortController();
    fetchIpdTemplates(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(res?.templates) && res.templates.length > 0) {
          const merged = [...res.templates];
          if (!merged.some((t) => t.templateKey === DEFAULT_IPD_TEMPLATE_KEY)) {
            const legacyFallback = DEFAULT_IPD_TEMPLATES.find((t) => t.templateKey === DEFAULT_IPD_TEMPLATE_KEY);
            if (legacyFallback) merged.push(legacyFallback);
          }
          setLoadedTemplates(merged);
          setTemplateKey((prevKey) => {
            const preferred = res.defaultTemplateKey
              ? merged.find((t) => t.templateKey === res.defaultTemplateKey)
              : undefined;
            const matched = merged.find((t) => t.templateKey === prevKey);
            const chosen = matched ?? preferred ?? merged[0];
            setEnabledNodeKeys(computeRecommendedNodeKeys(chosen, gradeRef.current));
            setMilestones(buildDefaultMilestones(chosen.category));
            return chosen.templateKey;
          });
        }
      })
      .catch(() => {
        // Fallback silently to default templates if server unavailable
      });
    return () => controller.abort();
  }, [open, providedTemplates]);

  const handleSelectGrade = useCallback(
    (nextGrade: IpdProjectGrade) => {
      setGrade(nextGrade);
      setEnabledNodeKeys(computeRecommendedNodeKeys(activeTemplate, nextGrade));
      setValidationError(null);
    },
    [activeTemplate],
  );

  const handleSelectTemplate = useCallback(
    (nextKey: string) => {
      const nextTpl = templates.find((t) => t.templateKey === nextKey);
      if (!nextTpl) return;
      setTemplateKey(nextTpl.templateKey);
      setEnabledNodeKeys(computeRecommendedNodeKeys(nextTpl, grade));
      setMilestones(buildDefaultMilestones(nextTpl.category));
      setValidationError(null);
    },
    [templates, grade],
  );

  const handleToggleNode = useCallback((nodeKey: string, locked: boolean) => {
    if (locked) return;
    setEnabledNodeKeys((prev) =>
      prev.includes(nodeKey) ? prev.filter((k) => k !== nodeKey) : [...prev, nodeKey],
    );
    setValidationError(null);
  }, []);

  const validateStep = useCallback(
    (currentStep: 1 | 2 | 3): string | null => {
      if (currentStep === 1) {
        const trimmed = name.trim();
        if (trimmed.length < 2) return '请输入至少 2 个字符的项目名称后再进入下一步。';
        if (trimmed.length > 160) return '项目名称请控制在 160 个字符以内。';
        return null;
      }
      if (currentStep === 2) {
        return enabledNodeKeys.length === 0 ? '至少需启用 1 个管控节点。' : null;
      }
      for (const ms of milestones) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ms.date.trim())) {
          return `请完善 ${ms.label} 日期（YYYY-MM-DD）。`;
        }
      }
      for (let i = 1; i < milestones.length; i += 1) {
        if (milestones[i].date < milestones[i - 1].date) {
          return `${milestones[i].label} 日期不可早于 ${milestones[i - 1].label}。`;
        }
      }
      return null;
    },
    [name, enabledNodeKeys, milestones],
  );

  const handleNext = useCallback(async () => {
    const err = validateStep(step);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    setSubmitError(null);

    if (step === 1) return setStep(2);
    if (step === 2) return setStep(3);
    if (submittingRef.current) return;

    submittingRef.current = true;
    setIsSubmitting(true);

    // Guarantee locked nodes are ALWAYS enabled and never tailored out
    const enabledSet = new Set(enabledNodeKeys);
    for (const node of activeTemplate.nodes) {
      if (isNodeLockedForGrade(node, grade)) enabledSet.add(node.nodeKey);
    }
    const tailoredOutNodeKeys = activeTemplate.nodes
      .filter((n) => !enabledSet.has(n.nodeKey))
      .map((n) => n.nodeKey);
    const plannedReleaseDate = milestones[milestones.length - 1]?.date ?? null;

    const payload: CreateNativeProjectInput = {
      name: name.trim(),
      lineName,
      grade,
      templateKey: activeTemplate.templateKey,
      planningProductCode: planningProductCode || null,
      lpdtRoleCode: lpdtRoleCode.trim() || null,
      isKeyProject: projectTier === '公司级',
      projectCategory,
      plannedReleaseDate,
      ...(tailoredOutNodeKeys.length > 0 ? { tailoredOutNodeKeys } : {}),
    };

    try {
      const result = await (onSubmit ?? createIpdProject)(payload);
      onCreated?.(result, payload);
      onClose();
    } catch (error: unknown) {
      setSubmitError(errorText(error, '立项提交失败，请稍后重试。'));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }, [
    step, validateStep, enabledNodeKeys, activeTemplate, grade, milestones,
    name, lineName, planningProductCode, lpdtRoleCode, projectTier, projectCategory, onSubmit, onCreated, onClose,
  ]);

  if (!open) return null;

  const selectedProductLabel = planningProductCode
    ? planningProducts.find((p) => p.code === planningProductCode)?.label ?? planningProductCode
    : '不关联规划产品';

  return (
    <div
      className="cry-rd-root cry-ipd-root"
      data-rd-overlay-layer
      data-testid="ipd-create-wizard-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestOverlayDismiss(e.currentTarget);
      }}
      style={modalBackdropStyle}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ipd-wizard-title"
        data-testid="ipd-create-wizard-modal"
        style={modalDialogStyle}
      >
        <div style={{ ...panelHeaderStyle, alignItems: 'center', padding: '14px 20px' }}>
          <h2 id="ipd-wizard-title" style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>新建原生 IPD 项目</h2>
          <button type="button" aria-label="关闭向导" disabled={isSubmitting} onClick={dismissOverlayFromButton} style={iconCloseButtonStyle}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', padding: '10px 20px', backgroundColor: IPD_TOKENS.surfaceSubtle, borderBottom: `1px solid ${IPD_TOKENS.border}` }}>
          {STEP_LABELS.map((item, idx) => {
            const isActive = step === item.step;
            const isDone = step > item.step;
            return (
              <React.Fragment key={item.step}>
                <div data-testid={`wizard-step-indicator-${item.step}`} data-active={isActive ? 'true' : 'false'}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: isActive ? 600 : 500, color: isActive ? IPD_TOKENS.brand : isDone ? IPD_TOKENS.okText : IPD_TOKENS.textMuted }}>
                  <span style={{ width: '20px', height: '20px', borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: 600, border: `1px solid ${isActive ? IPD_TOKENS.brand : isDone ? IPD_TOKENS.okDot : IPD_TOKENS.borderStrong}`, backgroundColor: isActive ? IPD_TOKENS.brand : 'var(--card)', color: isActive ? 'var(--primary-foreground)' : isDone ? IPD_TOKENS.okText : IPD_TOKENS.textMuted }}>
                    {isDone ? <Check size={11} /> : item.step}
                  </span>
                  <span>{item.title}</span>
                </div>
                {idx < STEP_LABELS.length - 1 && <span style={{ color: IPD_TOKENS.borderStrong }}>/</span>}
              </React.Fragment>
            );
          })}
        </div>

        <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1 }}>
          {(validationError || submitError) && (
            <div role="alert" data-testid={validationError ? 'wizard-validation-error' : 'wizard-submit-error'} style={{ ...alertRowStyle, marginBottom: '12px', color: IPD_TOKENS.errText }}>
              <span style={statusDotStyle(IPD_TOKENS.errDot)} />
              <span>{validationError || submitError}</span>
            </div>
          )}

          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={twoColGridStyle}>
                <label style={{ ...fieldGroupStyle, gridColumn: 'span 2' }}>
                  <span style={fieldLabelStyle}>项目名称 *</span>
                  <input data-testid="wizard-input-name" type="text" value={name} placeholder="例如：GRID8811 便携防护监视器"
                    onChange={(e) => { setName(e.target.value); if (validationError) setValidationError(null); }} style={fieldControlStyle} />
                </label>

                <label style={fieldGroupStyle}>
                  <span style={fieldLabelStyle}>产品线</span>
                  <RdSelect aria-label="产品线" data-testid="wizard-select-line" value={lineName} onValueChange={setLineName} style={fieldControlStyle}
                    options={lineNames.map((line) => ({ value: line, label: line }))} />
                </label>

                <label style={fieldGroupStyle}>
                  <span style={fieldLabelStyle}>关联规划中心产品（可选）</span>
                  <RdSelect data-testid="wizard-select-planning-product" value={planningProductCode} onValueChange={setPlanningProductCode} style={fieldControlStyle}
                    options={[{ value: '', label: '不关联' }, ...planningProducts.map((opt) => ({ value: opt.code, label: opt.label }))]} />
                </label>

                <div style={{ ...fieldGroupStyle, gridColumn: 'span 2' }}>
                  <span style={fieldLabelStyle}>项目经理</span>
                  <ProjectManagerCombobox aria-label="项目经理" data-testid="wizard-select-lpdt" value={lpdtRoleCode} onChange={setLpdtRoleCode} fallbackMembers={resolvedFallbackMembers} />
                </div>

                <label style={fieldGroupStyle}>
                  <span style={fieldLabelStyle}>项目等级</span>
                  <RdSelect aria-label="项目等级" data-testid="wizard-select-level" value={projectTier}
                    onValueChange={(nextValue) => setProjectTier(nextValue as IpdProjectLevel)} style={fieldControlStyle}
                    options={IPD_PROJECT_LEVELS.map((lv) => ({ value: lv, label: lv }))} />
                </label>

                <label style={fieldGroupStyle}>
                  <span style={fieldLabelStyle}>项目类别</span>
                  <RdSelect aria-label="项目类别" data-testid="wizard-select-category" value={projectCategory}
                    onValueChange={(nextValue) => setProjectCategory(nextValue as IpdProjectCategory)} style={fieldControlStyle}
                    options={categories.choices(IPD_PROJECT_CATEGORIES.map(value => ({ value, label: value })))} />
                </label>
              </div>

              <div style={fieldGroupStyle}>
                <span style={fieldLabelStyle}>流程裁剪等级（自动推荐节点裁剪基线）</span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '10px' }}>
                  {GRADE_OPTIONS.map((opt) => {
                    const selected = grade === opt.key;
                    return (
                      <button key={opt.key} type="button" data-testid={`wizard-grade-${opt.key}`} aria-pressed={selected}
                        onClick={() => handleSelectGrade(opt.key)} style={selectableCardStyle(selected)}>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: selected ? IPD_TOKENS.brand : IPD_TOKENS.textPrimary, marginBottom: '2px' }}>{opt.title}</div>
                        <div style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted }}>{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={fieldGroupStyle}>
                <span style={fieldLabelStyle}>选择 IPD 标准流程模板</span>
                <div style={twoColGridStyle}>
                  {templates.map((tpl) => {
                    const selected = tpl.templateKey === activeTemplate.templateKey;
                    const isSixStageTpl = tpl.templateKey === 'ipd_product_dev_flow_20260923';
                    const isLegacySevenStageTpl = tpl.templateKey === DEFAULT_IPD_TEMPLATE_KEY;
                    const suffix = isSixStageTpl
                      ? '（6阶段·148节点）'
                      : isLegacySevenStageTpl && !/7\s*阶段/.test(tpl.name)
                        ? '（旧7阶段）'
                        : '';
                    const desc =
                      tpl.description ??
                      (isLegacySevenStageTpl
                        ? `旧 7 阶段标准模板（立项至发布MP） · ${tpl.nodes.length} 管控节点`
                        : `${tpl.phases?.length ?? 6} 阶段 · ${tpl.nodes.length} 管控节点`);
                    return (
                      <button key={tpl.templateKey} type="button" data-testid={`wizard-template-${tpl.templateKey}`} aria-pressed={selected} onClick={() => handleSelectTemplate(tpl.templateKey)} style={selectableCardStyle(selected)}>
                        <div style={{ fontSize: '13px', fontWeight: 600, color: selected ? IPD_TOKENS.brand : IPD_TOKENS.textPrimary, marginBottom: '2px' }}>
                          {tpl.name}
                          {suffix}
                        </div>
                        <div style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted }}>
                          {desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={fieldGroupStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={fieldLabelStyle}>节点裁剪清单（{grade} 级必选阶段评审已锁定，非必选节点可按需开关）</span>
                  <span data-testid="wizard-enabled-count" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                    已启用 {enabledNodeKeys.length} / {activeTemplate.nodes.length}
                  </span>
                </div>

                <div style={{ ...twoColGridStyle, gap: '7px', maxHeight: '240px', overflowY: 'auto' }}>
                  {activeTemplate.nodes.map((node) => {
                    const locked = isNodeLockedForGrade(node, grade);
                    const checked = locked || enabledNodeKeys.includes(node.nodeKey);
                    return (
                      <label
                        key={node.nodeKey}
                        data-testid={`wizard-tailor-item-${node.nodeKey}`}
                        style={{ ...(locked ? subtleCardStyle : cardSurfaceStyle), display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 10px', fontSize: '12px', cursor: locked ? 'not-allowed' : 'pointer' }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                          <Checkbox data-testid={`wizard-tailor-checkbox-${node.nodeKey}`} checked={checked} disabled={locked} onCheckedChange={() => handleToggleNode(node.nodeKey, locked)} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <strong>{node.code}</strong> {node.name}
                          </span>
                        </span>
                        <span style={mutedPillStyle}>
                          {locked && <Lock size={10} />}
                          {node.nodeType === 'gate' && locked ? '必选评审' : locked ? '必选' : '可裁剪'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={twoColGridStyle}>
                {milestones.map((ms) => (
                  <label key={ms.key} style={fieldGroupStyle}>
                    <span style={fieldLabelStyle}>{ms.label}</span>
                    <input
                      type="date"
                      data-testid={`wizard-milestone-${ms.key}`}
                      value={ms.date}
                      onChange={(e) => {
                        setMilestones((prev) =>
                          prev.map((entry) =>
                            entry.key === ms.key ? { ...entry, date: e.target.value } : entry,
                          ),
                        );
                        if (validationError) setValidationError(null);
                      }}
                      style={fieldControlStyle}
                    />
                  </label>
                ))}
              </div>

              <div data-testid="wizard-summary-card" style={{ ...subtleCardStyle, padding: '12px 14px' }}>
                <div style={{ fontSize: '12.5px', fontWeight: 600, marginBottom: '6px' }}>立项摘要确认</div>
                <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary, lineHeight: 1.75 }}>
                  <div>
                    项目名称：<strong style={{ color: IPD_TOKENS.textPrimary }}>{name.trim()}</strong>（{grade} 级 · {activeTemplate.name} · {enabledNodeKeys.length} 节点）
                  </div>
                  <div>关联规划产品：{selectedProductLabel} · 产线：{lineName} · 项目等级：{projectTier} · 项目类别：{categories.label(projectCategory)}</div>
                  <div>项目经理：{lpdtRoleCode.trim() || '待分配'}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px' }}>
                    <span style={mutedPillStyle}><span style={statusDotStyle(IPD_TOKENS.okDot)} />原生运行</span>
                    <span>自动启用同库 PLM 准出核验与飞书交互卡片协同</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div style={footerBarStyle}>
          <button
            type="button"
            className="cry-ipd-btn-secondary"
            data-testid="wizard-btn-prev"
            disabled={isSubmitting}
            onClick={() => {
              setValidationError(null);
              if (step === 1) onClose();
              else setStep((prev) => (prev === 3 ? 2 : 1));
            }}
            style={secondaryButtonStyle}
          >
            {step > 1 && <ChevronLeft size={14} />}
            {step === 1 ? '取消' : '上一步'}
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
              {step === 1 ? '新建项目默认启用原生引擎，不占用飞书项目席位' : step === 2 ? `已启用 ${enabledNodeKeys.length} / ${activeTemplate.nodes.length} 个管控节点` : '确认后生成原生项目与管控节点'}
            </span>
            <button
              type="button"
              className="cry-ipd-btn-primary"
              data-testid="wizard-btn-next"
              disabled={isSubmitting}
              onClick={handleNext}
              style={{ ...primaryButtonStyle, opacity: isSubmitting ? 0.6 : 1 }}
            >
              {step === 1 && (<>下一步：模板与裁剪<ChevronRight size={14} /></>)}
              {step === 2 && (<>下一步：里程碑排期<ChevronRight size={14} /></>)}
              {step === 3 && (isSubmitting ? '提交立项中...' : '确认立项并进入流程')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
