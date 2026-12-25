import { catalogKey, orderedTemplates, STANDARD_IPD_TEMPLATE_KEY } from '../../shared/ipd/templateCatalog';
import { projectLineNames } from '../../shared/product-lines';
import { PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY } from '../../shared/projectStages';
import { useDictionary, useEnabledDefault, usePlatformLines } from '../admin-config/runtime';
import { errorText } from '../api/feedback';
import { Checkbox, DetailDrawer, Input } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { resolvePlannedReleaseDate, resolveWizardMilestones } from './wizardMilestones.js';
/**
 * 3-step Native IPD Project Creation Wizard Modal.
 * Aligned 100% with Track A `CreateNativeProjectInputSchema` (.strict()).
 * Step 1: 基础信息 -> Step 2: 流程模板与节点裁剪 (S/A/B 自动推荐) -> Step 3: 目标里程碑排期
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Check, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import {
  computeRecommendedNodeKeys,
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
} from './ipdClientTypes.js';
import type { RdSnapshotResponse } from '../../shared/types';
import { createIpdProject, fetchIpdTemplates } from './ipdEngineApi.js';
import { extractSnapshotMemberNames, ProjectManagerCombobox } from './ProjectManagerCombobox.js';
import { useNocoBaseIpdAuth } from './useNocoBaseIpdAuth.js';
import {
  alertRowStyle, cardSurfaceStyle, fieldControlStyle, fieldGroupStyle, fieldLabelStyle,
  injectIpdScopedStyles, IPD_TOKENS, mutedPillStyle,
  primaryButtonStyle, secondaryButtonStyle, selectableCardStyle, statusDotStyle, subtleCardStyle,
  twoColGridStyle,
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

  const initialTemplate = useMemo(() => orderedTemplates(providedTemplates ?? [])
    .find(t => t.isActive !== false) ?? DEFAULT_IPD_TEMPLATES[0], [providedTemplates]);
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
  const [dates, setDates] = useState<Record<string, string>>({});
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const gradeRef = useRef<IpdProjectGrade>(grade);
  gradeRef.current = grade;

  useEffect(() => {
    injectIpdScopedStyles();
  }, []);

  const resolvedFallbackMembers = useMemo(() => fallbackMembers ?? extractSnapshotMemberNames(snapshot), [fallbackMembers, snapshot]);
  const templates = useMemo(() => {
    const raw = providedTemplates?.length ? providedTemplates : loadedTemplates;
    const active = raw.filter((t) => t.isActive !== false);
    return orderedTemplates(active.length > 0 ? active : raw);
  }, [providedTemplates, loadedTemplates]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.templateKey === templateKey) ?? templates[0],
    [templates, templateKey],
  );

  const publicTask = activeTemplate.templateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY;
  const milestones = useMemo(
    () => resolveWizardMilestones(activeTemplate, enabledNodeKeys, grade),
    [activeTemplate, enabledNodeKeys, grade],
  );

  // Reset full wizard state cleanly on open
  useEffect(() => {
    if (!open) return;
    const baseTpl = initialTemplate;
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
    setDates({});
    setValidationError(null);
    setSubmitError(null);
    setIsSubmitting(false);
    submittingRef.current = false;
  }, [open, defaultName, initialTemplate]);

  // Load server templates & resync templateKey + enabledNodeKeys atomically
  useEffect(() => {
    if (!open || providedTemplates?.length) return;
    const controller = new AbortController();
    fetchIpdTemplates(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(res?.templates) && res.templates.length > 0) {
          const merged = [...res.templates];
          if (!merged.some((t) => catalogKey(t.templateKey) === STANDARD_IPD_TEMPLATE_KEY)) {
            const legacyFallback = DEFAULT_IPD_TEMPLATES.find((t) => t.templateKey === STANDARD_IPD_TEMPLATE_KEY);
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
      setDates({});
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
      let previous: { label: string; date: string } | undefined;
      for (const { nodeKey, label } of milestones) {
        const date = dates[nodeKey];
        if (!date) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return `请完善 ${label} 日期（YYYY-MM-DD）。`;
        if (previous && date < previous.date) return `${label} 日期不可早于 ${previous.label}。`;
        previous = { label, date };
      }
      return null;
    },
    [name, enabledNodeKeys, dates, milestones],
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
    const milestoneKeySet = new Set(milestones.map((m) => m.nodeKey));
    // A project deadline still applies if the closing activity was tailored out.
    const scheduled = Object.entries(dates).filter(([key, date]) =>
      milestoneKeySet.has(key) && Boolean(date) && (!publicTask || enabledSet.has(key)));
    const plannedReleaseDate = resolvePlannedReleaseDate(activeTemplate, milestones, dates);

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
      ...(scheduled.length > 0 && { milestonePlannedEnds: Object.fromEntries(scheduled) }),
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
    step, validateStep, enabledNodeKeys, activeTemplate, grade, dates, milestones, publicTask,
    name, lineName, planningProductCode, lpdtRoleCode, projectTier, projectCategory, onSubmit, onCreated, onClose,
  ]);

  const selectedProductLabel = planningProductCode
    ? planningProducts.find((p) => p.code === planningProductCode)?.label ?? planningProductCode
    : '不关联规划产品';

  const stepHeader = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '16px', padding: '10px 12px', marginTop: '8px', backgroundColor: IPD_TOKENS.surfaceSubtle, border: `1px solid ${IPD_TOKENS.border}`, borderRadius: IPD_TOKENS.radius }}>
      {STEP_LABELS.map((item, idx) => {
        const isActive = step === item.step;
        const isDone = step > item.step;
        return (
          <React.Fragment key={item.step}>
            <div data-testid={`wizard-step-indicator-${item.step}`} data-active={isActive ? 'true' : 'false'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: isActive ? 600 : 500, color: isActive ? IPD_TOKENS.brand : isDone ? IPD_TOKENS.okText : IPD_TOKENS.textMuted }}>
              <span style={{ width: '20px', height: '20px', borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 600, border: `1px solid ${isActive ? IPD_TOKENS.brand : isDone ? IPD_TOKENS.okDot : IPD_TOKENS.borderStrong}`, backgroundColor: isActive ? IPD_TOKENS.brand : 'var(--card)', color: isActive ? 'var(--primary-foreground)' : isDone ? IPD_TOKENS.okText : IPD_TOKENS.textMuted }}>
                {isDone ? <Check size={11} /> : item.step}
              </span>
              <span>{item.title}</span>
            </div>
            {idx < STEP_LABELS.length - 1 && <span style={{ color: IPD_TOKENS.borderStrong }}>/</span>}
          </React.Fragment>
        );
      })}
    </div>
  );

  const wizardFooter = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', width: '100%' }}>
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
  );

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => {
        if (!next && !submittingRef.current) onClose();
      }}
      className="cry-rd-root cry-ipd-root"
      size="lg"
      title={<span id="ipd-wizard-title">新建原生 IPD 项目</span>}
      closeLabel="关闭向导"
      busy={isSubmitting}
      headerExtra={stepHeader}
      footer={wizardFooter}
    >
      <div data-testid="ipd-create-wizard-modal">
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
                        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>{opt.sub}</div>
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
                    const phaseCount = tpl.phases?.length ?? 0;
                    const nodeCount = tpl.nodes.length;
                    const title = `${tpl.name}（${phaseCount}阶段·${nodeCount}节点）`;
                    const desc = tpl.description || '自定义流程模板';
                    return (
                      <button key={tpl.templateKey} type="button" data-testid={`wizard-template-${tpl.templateKey}`} aria-pressed={selected} onClick={() => handleSelectTemplate(tpl.templateKey)} style={{ ...selectableCardStyle(selected), minWidth: 0 }}>
                        <div className="truncate" title={title} style={{ fontSize: '13px', fontWeight: 600, color: selected ? IPD_TOKENS.brand : IPD_TOKENS.textPrimary, marginBottom: '2px' }}>
                          {title}
                        </div>
                        <div className="truncate" title={desc} style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
                          {desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={fieldGroupStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={fieldLabelStyle}>{publicTask ? '任务节点（无需阶段评审、会签或 AI 预审）'
                    : `节点裁剪清单（${grade} 级必选阶段评审已锁定，非必选节点可按需开关）`}</span>
                  <span data-testid="wizard-enabled-count" style={{ fontSize: '12px', fontWeight: 600 }}>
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
              <div style={{ fontSize: '12px', color: IPD_TOKENS.textSecondary }}>
                {publicTask ? '目标完成日选填，可留空直接创建项目。'
                  : '日期均可选填，请按阶段先后安排。仅保存模板中对应节点的排期，发布日同时作为项目计划发布日期。'}
              </div>
              <div style={twoColGridStyle}>
                {milestones.map(({ nodeKey, label }) => (
                  <label key={nodeKey} style={fieldGroupStyle}>
                    <span style={fieldLabelStyle}>{label}</span>
                    <Input
                      type="date"
                      data-testid={`wizard-milestone-${nodeKey}`}
                      value={dates[nodeKey] ?? ''}
                      onChange={(e) => {
                        const date = e.currentTarget.value;
                        setDates(prev => ({ ...prev, [nodeKey]: date }));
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
                    <span>{publicTask ? '不计入计划完成率考核' : '自动启用同库 PLM 准出核验与飞书交互卡片协同'}</span>
                  </div>
                </div>
              </div>
            </div>
          )}
      </div>
    </DetailDrawer>
  );
}
