import { ReviewReferenceEditor } from './ReviewReferenceEditor';
import { configParam, setConfigParam } from './configQuery';
import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  Button, CollectionView, Input, StatusPill, Switch,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import type {
  EscalationDays, EscalationPolicy, IpdAiPrereviewPolicy, PolicySettings,
} from '../../shared/adminConfig';
import type {
  IpdPhaseKey, IpdPreReviewCheckMode, IpdPreReviewCriterionTemplate, IpdPreReviewStage, IpdTemplate,
} from '../../shared/ipd/types';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import { RdSelect } from '../ui/RdSelect';
import { ReviewRolePolicyConfigSection } from './ReviewRolePolicyConfigSection';
import { PlanChangeRulesConfigSection } from './PlanChangeRulesConfigSection';

export interface IpdGovernanceConfigPanelProps {
  aiPolicy: IpdAiPrereviewPolicy;
  aiVersion: number;
  escalationPolicy: EscalationPolicy;
  escalationVersion: number;
  busy: boolean;
  onSavePolicy: <K extends 'ipd_ai_prereview_policy' | 'escalation_policy'>(
    module: K,
    action: 'save' | 'reset',
    value?: PolicySettings[K],
  ) => Promise<void>;
}

const PRECHECK_MODES: ReadonlyArray<{ value: IpdAiPrereviewPolicy['autoPrecheckMode']; label: string }> = [
  { value: 'off', label: '关闭（仅写预审意见）' },
  { value: 'regular_pass_only', label: '仅自动预勾常规评审通过项（推荐）' },
  { value: 'include_veto', label: '包含阻断项' },
];
const WRITEBACK_MODES: ReadonlyArray<{ value: IpdAiPrereviewPolicy['writebackMode']; label: string }> = [
  { value: 'summary_and_findings', label: '摘要与逐项预审发现' },
  { value: 'summary_only', label: '仅回写预审摘要' },
];
const ESCALATION_ENTITIES: ReadonlyArray<{ key: keyof EscalationPolicy; label: string }> = [
  { key: 'task', label: '研发任务' },
  { key: 'issue', label: '问题缺陷' },
  { key: 'review_node', label: '评审节点' },
  { key: 'compliance_cert', label: '合规认证' },
];
const STAGES: ReadonlyArray<{ value: IpdPreReviewStage; label: string }> = (
  ['立项', '需求', '总设计方案', '研发评审', '详细设计方案', 'EVT', 'DVT', 'PVT', 'MP'] as const
).map(v => ({ value: v, label: v }));
const CHECK_MODES: ReadonlyArray<{ value: IpdPreReviewCheckMode; label: string }> = [
  { value: 'auto_plm', label: 'PLM 自动核验' },
  { value: 'ai_doc', label: 'AI 文档预审' },
  { value: 'manual', label: '人工评审' },
];
const PHASE_KEYS: ReadonlyArray<{ value: IpdPhaseKey; label: string }> = [
  { value: 'charter', label: 'charter（立项）' }, { value: 'concept', label: 'concept（概念）' },
  { value: 'plan', label: 'plan（计划）' }, { value: 'develop', label: 'develop（开发）' },
  { value: 'verify', label: 'verify（验证）' }, { value: 'pilot', label: 'pilot（试产）' },
  { value: 'release', label: 'release（发布）' }, { value: 'design', label: 'design（总体设计）' },
  { value: 'detail_design', label: 'detail_design（详细设计）' },
  { value: 'delivery', label: 'delivery（交付）' }, { value: 'closed', label: 'closed（结项）' },
  { value: 'pr_charter', label: 'pr_charter（预研立项）' },
  { value: 'pr_scheme', label: 'pr_scheme（预研方案）' },
  { value: 'pr_prototype', label: 'pr_prototype（预研原型）' },
  { value: 'pub_start', label: 'pub_start（启动）' },
  { value: 'pub_execute', label: 'pub_execute（执行）' },
  { value: 'pub_close', label: 'pub_close（收尾）' },
];

function positiveInt(raw: string, fallback: number, max: number): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
}

function buildTemplatePayload(tpl: IpdTemplate, previous?: IpdTemplate) {
  const linked = new Set(previous?.deliverables.filter(d => d.referenceTemplate).map(d => d.key));
  return {
    templateKey: tpl.templateKey, name: tpl.name, category: tpl.category,
    version: tpl.version, isActive: tpl.isActive,
    phases: tpl.phases.map(p => ({ key: p.key, label: p.label.trim(), order: p.order })),
    lanes: tpl.lanes, nodes: tpl.nodes,
    deliverables: tpl.deliverables.map(d => linked.has(d.key) && !d.referenceTemplate
      ? { ...d, referenceTemplate: null } : d),
    reviewInitiatorPolicy: tpl.reviewInitiatorPolicy,
    criteria: tpl.criteria.map(c => ({ ...c, title: c.title.trim() })),
    guardrails: tpl.guardrails,
    maxRegularFailBeforeBlock: tpl.maxRegularFailBeforeBlock ?? 3,
    lockVersion: tpl.lockVersion ?? 0,
  };
}

export function IpdGovernanceConfigPanel({
  aiPolicy, aiVersion, escalationPolicy, escalationVersion, busy, onSavePolicy,
}: IpdGovernanceConfigPanelProps) {
  const [aiDraft, setAiDraft] = useState<IpdAiPrereviewPolicy>(aiPolicy);
  const [escDraft, setEscDraft] = useState<EscalationPolicy>(escalationPolicy);
  const [templates, setTemplates] = useState<IpdTemplate[]>([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [tplDraft, setTplDraft] = useState<IpdTemplate | null>(null);
  const [tplLoading, setTplLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [tplSaving, setTplSaving] = useState(false);
  const [tplMessage, setTplMessage] = useState('');
  const [tplError, setTplError] = useState('');
  const [newPhaseKey, setNewPhaseKey] = useState<IpdPhaseKey>('closed');
  const [newPhaseLabel, setNewPhaseLabel] = useState('');
  const [newCritStage, setNewCritStage] = useState<IpdPreReviewStage>('EVT');
  const [newCritTitle, setNewCritTitle] = useState('');
  const [newCritVeto, setNewCritVeto] = useState(false);
  const [newCritMode, setNewCritMode] = useState<IpdPreReviewCheckMode>('ai_doc');

  useLayoutEffect(() => { ensureKitRecordsStyles(); }, []);
  useEffect(() => { setAiDraft(aiPolicy); }, [aiPolicy]);
  useEffect(() => { setEscDraft(escalationPolicy); }, [escalationPolicy]);

  useEffect(() => {
    let active = true;
    setTplLoading(true);
    setTplError('');
    void requestAccessControlAction<IpdTemplate[]>('ipdTemplateAdminList')
      .then(list => {
        if (!active) return;
        const items = Array.isArray(list) ? list : [];
        setTemplates(items);
        const requested = configParam('template');
        const selected = items.find(t => t.templateKey === requested) ?? items[0];
        setSelectedKey(selected?.templateKey ?? '');
        setTplDraft(selected ? structuredClone(selected) : null);
        if (selected) setConfigParam('template', selected.templateKey);
      })
      .catch(e => { if (active) setTplError(e instanceof Error ? e.message : '暂时无法加载流程模板'); })
      .finally(() => { if (active) setTplLoading(false); });
    return () => { active = false; };
  }, []);

  const unusedPhases = tplDraft
    ? PHASE_KEYS.filter(opt => !tplDraft.phases.some(p => p.key === opt.value))
    : PHASE_KEYS;
  const initiators = tplDraft?.reviewInitiatorPolicy ?? {
    allowAdmin: true, allowPmo: true, allowLineOwner: true, allowProjectOwner: true,
  };
  const documents = tplDraft?.deliverables.filter(d => d.suggestedArtifactKind === 'document' &&
    d.isRequired && tplDraft.nodes.some(n => n.nodeType === 'gate' && n.preReviewStage === d.stage &&
      (!n.deliverables || n.deliverables.includes(d.name)))) ?? [];
  const effectivePhaseKey = unusedPhases.some(o => o.value === newPhaseKey)
    ? newPhaseKey
    : unusedPhases[0]?.value;

  function selectTemplate(key: string) {
    setConfigParam('template', key);
    setSelectedKey(key);
    setTplMessage('');
    setTplError('');
    const found = templates.find(t => t.templateKey === key) ?? null;
    setTplDraft(found ? structuredClone(found) : null);
  }

  function toggleVetoAlwaysManual(checked: boolean) {
    setAiDraft(prev => ({
      ...prev,
      vetoAlwaysManual: checked,
      autoPrecheckMode: checked && prev.autoPrecheckMode === 'include_veto'
        ? 'regular_pass_only' : prev.autoPrecheckMode,
    }));
  }

  function updateEsc(entity: keyof EscalationPolicy, field: keyof EscalationDays, raw: string) {
    setEscDraft(prev => ({
      ...prev,
      [entity]: { ...prev[entity], [field]: positiveInt(raw, prev[entity][field], 365) },
    }));
  }

  function addPhase() {
    if (!tplDraft || !newPhaseLabel.trim() || !effectivePhaseKey) return;
    const nextOrder = tplDraft.phases.reduce((m, p) => Math.max(m, p.order), 0) + 10;
    setTplDraft({
      ...tplDraft,
      phases: [...tplDraft.phases, { key: effectivePhaseKey, label: newPhaseLabel.trim(), order: nextOrder }],
    });
    setNewPhaseLabel('');
  }

  function removePhase(phaseKey: IpdPhaseKey) {
    if (!tplDraft || tplDraft.phases.length <= 1 || tplDraft.nodes.some(n => n.phaseKey === phaseKey)) return;
    setTplDraft({ ...tplDraft, phases: tplDraft.phases.filter(p => p.key !== phaseKey) });
  }

  function addCriterion() {
    if (!tplDraft || !newCritTitle.trim()) return;
    const usesNodeBinding = tplDraft.criteria.some(c => Boolean(c.nodeKey || c.nodeKeys?.length));
    const fallbackNode = tplDraft.nodes.find(n => n.preReviewStage === newCritStage) ?? tplDraft.nodes[0];
    const nextOrder = tplDraft.criteria.reduce((m, c) => Math.max(m, c.sortOrder), 0) + 10;
    const entry: IpdPreReviewCriterionTemplate = {
      itemKey: `crit_${Date.now()}_${tplDraft.criteria.length + 1}`,
      stage: newCritStage, sortOrder: nextOrder, title: newCritTitle.trim(),
      isVeto: newCritVeto, checkMode: newCritMode, relatedDocs: [], criteriaPrompt: newCritTitle.trim(),
      ...(usesNodeBinding && fallbackNode ? { nodeKey: fallbackNode.nodeKey } : {}),
    };
    setTplDraft({ ...tplDraft, criteria: [...tplDraft.criteria, entry] });
    setNewCritTitle('');
    setNewCritVeto(false);
  }

  const phaseColumns = useMemo<readonly CollectionColumnOption<IpdTemplate['phases'][number]>[]>(() => [
    {
      key: 'key',
      label: '阶段标识',
      primary: true,
      minWidth: 140,
      filter: true,
      filterValueGetter: (phase) => phase.key,
      render: (phase) => <span className="text-muted-foreground">{phase.key}</span>,
    },
    {
      key: 'label',
      label: '阶段名称',
      minWidth: 200,
      filter: true,
      filterValueGetter: (phase) => phase.label,
      render: (phase) => (
        <Input aria-label={`阶段名称 ${phase.key}`} value={phase.label}
          onChange={e => setTplDraft(prev => !prev ? prev : {
            ...prev,
            phases: prev.phases.map(p => (p.key === phase.key ? { ...p, label: e.target.value } : p)),
          })} />
      ),
    },
    {
      key: 'actions',
      label: '操作',
      width: 100,
      minWidth: 92,
      render: (phase) => (
        <Button size="sm" variant="outline"
          disabled={!tplDraft || tplDraft.phases.length <= 1 || tplDraft.nodes.some(n => n.phaseKey === phase.key)}
          onClick={() => removePhase(phase.key)}>移除</Button>
      ),
    },
  ], [tplDraft]);

  const criteriaColumns = useMemo<readonly CollectionColumnOption<IpdPreReviewCriterionTemplate>[]>(() => [
    {
      key: 'stage',
      label: '阶段',
      width: 136,
      minWidth: 120,
      filter: true,
      filterValueGetter: (item) => item.stage,
      render: (item) => (
        <RdSelect aria-label={`要素阶段 ${item.itemKey}`} value={item.stage} options={[...STAGES]}
          onValueChange={v => setTplDraft(prev => !prev ? prev : {
            ...prev,
            criteria: prev.criteria.map(c => (c.itemKey === item.itemKey ? { ...c, stage: v as IpdPreReviewStage } : c)),
          })} />
      ),
    },
    {
      key: 'title',
      label: '评审要素',
      primary: true,
      minWidth: 220,
      filter: true,
      filterValueGetter: (item) => item.title,
      render: (item) => (
        <Input aria-label={`要素标题 ${item.itemKey}`} value={item.title}
          onChange={e => setTplDraft(prev => !prev ? prev : {
            ...prev,
            criteria: prev.criteria.map(c => (c.itemKey === item.itemKey ? { ...c, title: e.target.value } : c)),
          })} />
      ),
    },
    {
      key: 'isVeto',
      label: '一票否决',
      width: 100,
      minWidth: 92,
      filter: true,
      filterValueGetter: (item) => (item.isVeto ? '是' : '否'),
      render: (item) => (
        <Switch aria-label={`一票否决 ${item.itemKey}`} checked={item.isVeto}
          onCheckedChange={checked => setTplDraft(prev => !prev ? prev : {
            ...prev,
            criteria: prev.criteria.map(c => (c.itemKey === item.itemKey ? { ...c, isVeto: checked } : c)),
          })} />
      ),
    },
    {
      key: 'checkMode',
      label: '检查方式',
      width: 160,
      minWidth: 140,
      filter: true,
      filterValueGetter: (item) => CHECK_MODES.find(m => m.value === item.checkMode)?.label ?? item.checkMode,
      render: (item) => (
        <RdSelect aria-label={`检查方式 ${item.itemKey}`} value={item.checkMode} options={[...CHECK_MODES]}
          onValueChange={v => setTplDraft(prev => !prev ? prev : {
            ...prev,
            criteria: prev.criteria.map(c => (c.itemKey === item.itemKey ? { ...c, checkMode: v as IpdPreReviewCheckMode } : c)),
          })} />
      ),
    },
    {
      key: 'actions',
      label: '操作',
      width: 100,
      minWidth: 92,
      render: (item) => (
        <Button size="sm" variant="outline"
          onClick={() => setTplDraft(prev => !prev ? prev : {
            ...prev,
            criteria: prev.criteria.filter(c => c.itemKey !== item.itemKey),
          })}>
          移除
        </Button>
      ),
    },
  ], []);

  const escalationColumns = useMemo<readonly CollectionColumnOption<(typeof ESCALATION_ENTITIES)[number]>[]>(() => [
    {
      key: 'entity',
      label: '业务对象',
      primary: true,
      minWidth: 140,
      filter: true,
      filterValueGetter: (row) => row.label,
      render: (row) => <span className="font-medium">{row.label}</span>,
    },
    {
      key: 'warningDays',
      label: '预警天数',
      width: 140,
      minWidth: 120,
      filter: 'number',
      filterValueGetter: (row) => escDraft[row.key].warningDays,
      render: (row) => (
        <Input aria-label={`${row.label}预警天数`} type="number" min={1} max={365}
          value={escDraft[row.key].warningDays} disabled={busy}
          onChange={e => updateEsc(row.key, 'warningDays', e.target.value)} />
      ),
    },
    {
      key: 'overdueDays',
      label: '超期天数',
      width: 140,
      minWidth: 120,
      filter: 'number',
      filterValueGetter: (row) => escDraft[row.key].overdueDays,
      render: (row) => (
        <Input aria-label={`${row.label}超期天数`} type="number" min={1} max={365}
          value={escDraft[row.key].overdueDays} disabled={busy}
          onChange={e => updateEsc(row.key, 'overdueDays', e.target.value)} />
      ),
    },
    {
      key: 'escalationDays',
      label: '升级天数',
      width: 140,
      minWidth: 120,
      filter: 'number',
      filterValueGetter: (row) => escDraft[row.key].escalationDays,
      render: (row) => (
        <Input aria-label={`${row.label}升级天数`} type="number" min={1} max={365}
          value={escDraft[row.key].escalationDays} disabled={busy}
          onChange={e => updateEsc(row.key, 'escalationDays', e.target.value)} />
      ),
    },
  ], [busy, escDraft]);

  async function saveTemplate() {
    if (!tplDraft || tplSaving || uploading) return;
    setTplSaving(true);
    setTplMessage('');
    setTplError('');
    try {
      const saved = await requestAccessControlAction<IpdTemplate>('ipdTemplateAdminSave', {
        method: 'POST', data: buildTemplatePayload(tplDraft, templates.find(t => t.templateKey === selectedKey)),
      });
      setTemplates(prev => prev.map(t => (t.templateKey === saved.templateKey ? saved : t)));
      setTplDraft(structuredClone(saved));
      setTplMessage('已保存流程模板：' + saved.name);
    } catch (e) {
      setTplError(e instanceof Error ? e.message : '保存流程模板失败');
    } finally {
      setTplSaving(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-4">
      <section className="rd-config-panel grid gap-3" aria-label="AI 自动预勾与预审策略">
        <div className="rd-config-row">
          <h3 className="font-medium">AI 自动预勾与预审策略</h3>
          <span className="flex-1 text-[13px] text-muted-foreground">v{aiVersion}</span>
          <Button variant="outline" disabled={busy} onClick={() => void onSavePolicy('ipd_ai_prereview_policy', 'reset')}>
            恢复默认
          </Button>
          <Button disabled={busy} onClick={() => void onSavePolicy('ipd_ai_prereview_policy', 'save', aiDraft)}>
            保存预审策略
          </Button>
        </div>
        <div className="grid gap-2" role="radiogroup" aria-label="自动预勾模式">
          <span className="text-[13px] font-medium">自动预勾模式</span>
          <div className="rd-config-row">
            {PRECHECK_MODES.map(opt => {
              const disabled = busy || (opt.value === 'include_veto' && aiDraft.vetoAlwaysManual);
              return (
                <label key={opt.value} className="inline-flex items-center gap-2 text-[13px]" style={{ opacity: disabled ? 0.55 : 1 }}>
                  <input
                    type="radio" name="ipd-auto-precheck-mode" value={opt.value}
                    checked={aiDraft.autoPrecheckMode === opt.value} disabled={disabled}
                    onChange={() => setAiDraft(prev => ({ ...prev, autoPrecheckMode: opt.value }))}
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="rd-config-row">
          <label className="inline-flex items-center gap-2 text-[13px]">
            <Switch aria-label="保护人工已勾选结果" checked={aiDraft.protectManualChecks} disabled={busy}
              onCheckedChange={checked => setAiDraft(prev => ({ ...prev, protectManualChecks: checked }))} />
            <span>保护人工已勾选结果</span>
          </label>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <Switch aria-label="一票否决项强制人工勾选" checked={aiDraft.vetoAlwaysManual} disabled={busy}
              onCheckedChange={toggleVetoAlwaysManual} />
            <span>一票否决项强制人工勾选</span>
          </label>
        </div>
        <div className="rd-config-row">
          <label className="inline-flex items-center gap-2 text-[13px]">
            <span>常规不通过阻断阈值</span>
            <Input aria-label="常规不通过阻断阈值" type="number" min={1} max={100000}
              value={aiDraft.maxRegularFailBeforeBlock} disabled={busy}
              onChange={e => setAiDraft(prev => ({
                ...prev, maxRegularFailBeforeBlock: positiveInt(e.target.value, prev.maxRegularFailBeforeBlock, 100000),
              }))} />
          </label>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <span>预审回写口径</span>
            <RdSelect aria-label="预审回写口径" value={aiDraft.writebackMode} options={[...WRITEBACK_MODES]}
              onValueChange={v => setAiDraft(prev => ({ ...prev, writebackMode: v as IpdAiPrereviewPolicy['writebackMode'] }))} />
          </label>
        </div>
      </section>

      <section className="rd-config-panel grid gap-3" aria-label="IPD 流程模板与评审要素管理">
        <div className="rd-config-row">
          <h3 className="font-medium">IPD 流程模板与评审要素管理</h3>
          {tplDraft && <StatusPill tone={tplDraft.isActive ? 'ok' : 'quiet'}>{tplDraft.isActive ? '已启用' : '已停用'}</StatusPill>}
          <span className="flex-1 text-[13px] text-muted-foreground">{tplDraft ? `v${tplDraft.lockVersion ?? 0}` : ''}</span>
          <Button disabled={busy || tplSaving || uploading || !tplDraft} onClick={() => void saveTemplate()}>保存流程模板</Button>
        </div>
        {tplError && <p role="alert" className="text-[13px] text-destructive">{tplError}</p>}
        {tplMessage && <p role="status" className="text-[13px]">{tplMessage}</p>}
        {tplLoading ? <p className="text-[13px] text-muted-foreground">正在加载流程模板...</p>
          : !tplDraft ? <p className="text-[13px] text-muted-foreground">暂无可维护的流程模板。</p>
          : <div className="grid gap-4">
            <div className="rd-config-row">
              <RdSelect aria-label="选择流程模板" value={selectedKey} disabled={tplSaving || uploading}
                options={templates.map(t => ({ value: t.templateKey, label: `${t.name} (${t.version})` }))}
                onValueChange={selectTemplate} />
              <label className="inline-flex items-center gap-2 text-[13px]">
                <Switch aria-label="启用当前模板" checked={tplDraft.isActive} disabled={tplSaving}
                  onCheckedChange={checked => setTplDraft({ ...tplDraft, isActive: checked })} />
                <span>启用当前模板</span>
              </label>
              <label className="inline-flex items-center gap-2 text-[13px]">
                <span>模板级阻断阈值</span>
                <Input aria-label="模板级阻断阈值" type="number" min={1} max={1000}
                  value={tplDraft.maxRegularFailBeforeBlock ?? 3} disabled={tplSaving}
                  onChange={e => setTplDraft({
                    ...tplDraft,
                    maxRegularFailBeforeBlock: positiveInt(e.target.value, tplDraft.maxRegularFailBeforeBlock ?? 3, 1000),
                  })} />
              </label>
            </div>

            <div className="grid gap-2">
              <h4 className="text-[13px] font-medium">允许发起评审</h4>
              <div className="rd-config-row">
                {([['allowAdmin', '管理员'], ['allowPmo', 'PMO'], ['allowLineOwner', '本产线负责人'],
                  ['allowProjectOwner', '本项目负责人']] as const).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2 text-[13px]">
                    <Switch aria-label={label + '可发起评审'} checked={initiators[key]} disabled={tplSaving}
                      onCheckedChange={value => setTplDraft({
                        ...tplDraft, reviewInitiatorPolicy: { ...initiators, [key]: value },
                      })} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <ReviewReferenceEditor key={selectedKey} template={tplDraft} disabled={busy || tplSaving || uploading}
              focused={configParam('focus') === 'review-references'}
              onBusy={setUploading} onSaved={(key, { referenceTemplate, lockVersion }) => {
                setTplMessage('');
                setTplError('');
                const apply = (t: IpdTemplate): IpdTemplate => t.templateKey !== selectedKey ? t : {
                  ...t, lockVersion, deliverables: t.deliverables.map(d => d.key === key
                    ? { ...d, referenceTemplate: referenceTemplate ?? undefined } : d),
                };
                setTemplates(prev => prev.map(apply));
                setTplDraft(prev => prev && apply(prev));
              }} />
            {documents.length > 0 && (
              <details className="min-w-0 text-[13px]">
                <summary className="cursor-pointer font-medium">交付时机 · {documents.filter(d =>
                  d.deliveryTiming === 'post_review_auto_archive').length} 项会后自动归档</summary>
                <p className="my-2 text-muted-foreground">开启后，评审结论落定时自动生成同名文档。关闭后需在评审前提交。</p>
                <div className="rd-config-scroll grid gap-2">
                  {documents.map(d => (
                    <label key={d.key} className="flex min-w-0 items-center gap-2">
                      <Switch aria-label={d.name + '会后自动归档'} disabled={tplSaving}
                        checked={d.deliveryTiming === 'post_review_auto_archive'}
                        onCheckedChange={checked => setTplDraft({
                          ...tplDraft, deliverables: tplDraft.deliverables.map(item => item.key === d.key
                            ? { ...item, deliveryTiming: checked ? 'post_review_auto_archive' : 'pre_review_required' }
                            : item),
                        })} />
                      <span className="min-w-0 break-words">{d.description || d.stage} · {d.name}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}
            <div className="grid gap-2">
              <h4 className="text-[13px] font-medium">阶段配置（{tplDraft.phases.length}）</h4>
              <CollectionView<IpdTemplate['phases'][number]>
                label="阶段配置"
                items={tplDraft.phases}
                getItemId={(phase) => phase.key}
                columns={phaseColumns}
                modes={['list']}
                defaultDisplayMode="list"
                tableEngine="grid"
                density="compact"
                searchable={false}
                exportable
                emptyTitle="暂无阶段配置"
              />
              {unusedPhases.length > 0 && (
                <div className="rd-config-row">
                  <RdSelect aria-label="新增阶段标识" value={effectivePhaseKey ?? ''} options={[...unusedPhases]}
                    onValueChange={v => setNewPhaseKey(v as IpdPhaseKey)} />
                  <Input aria-label="新增阶段名称" placeholder="输入阶段名称" value={newPhaseLabel}
                    onChange={e => setNewPhaseLabel(e.target.value)} />
                  <Button variant="outline" size="sm" disabled={!newPhaseLabel.trim()} onClick={addPhase}>新增阶段</Button>
                </div>
              )}
            </div>

            <div className="grid gap-2">
              <h4 className="text-[13px] font-medium">评审要素（{tplDraft.criteria.length}）</h4>
              <CollectionView<IpdPreReviewCriterionTemplate>
                label="评审要素"
                items={tplDraft.criteria}
                getItemId={(item) => item.itemKey}
                columns={criteriaColumns}
                modes={['list']}
                defaultDisplayMode="list"
                tableEngine="grid"
                density="compact"
                searchable={false}
                exportable
                emptyTitle="暂无评审要素"
              />
              <div className="rd-config-row">
                <RdSelect aria-label="新增要素阶段" value={newCritStage} options={[...STAGES]}
                  onValueChange={v => setNewCritStage(v as IpdPreReviewStage)} />
                <Input aria-label="新增要素标题" placeholder="输入评审要素名称" value={newCritTitle}
                  onChange={e => setNewCritTitle(e.target.value)} />
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <Switch aria-label="新增要素一票否决" checked={newCritVeto} onCheckedChange={setNewCritVeto} />
                  <span>一票否决</span>
                </label>
                <RdSelect aria-label="新增要素检查方式" value={newCritMode} options={[...CHECK_MODES]}
                  onValueChange={v => setNewCritMode(v as IpdPreReviewCheckMode)} />
                <Button variant="outline" size="sm" disabled={!newCritTitle.trim()} onClick={addCriterion}>新增要素</Button>
              </div>
            </div>
          </div>}
      </section>

      <section className="rd-config-panel grid gap-3" aria-label="催办分级提前期配置">
        <div className="rd-config-row">
          <h3 className="font-medium">催办分级提前期配置</h3>
          <span className="flex-1 text-[13px] text-muted-foreground">v{escalationVersion}</span>
          <Button variant="outline" disabled={busy} onClick={() => void onSavePolicy('escalation_policy', 'reset')}>
            恢复默认
          </Button>
          <Button disabled={busy} onClick={() => void onSavePolicy('escalation_policy', 'save', escDraft)}>
            保存催办策略
          </Button>
        </div>
        <CollectionView<(typeof ESCALATION_ENTITIES)[number]>
          label="催办分级提前期配置"
          items={ESCALATION_ENTITIES}
          getItemId={(row) => row.key}
          columns={escalationColumns}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
        />
      </section>

      <ReviewRolePolicyConfigSection
        busy={busy}
        autoCompleteNonGateNode={aiDraft.autoCompleteNonGateNodeOnDeliverablePass !== false}
        onToggleAutoCompleteNonGateNode={async (checked) => {
          const next: IpdAiPrereviewPolicy = {
            ...aiDraft,
            autoCompleteNonGateNodeOnDeliverablePass: checked,
          };
          setAiDraft(next);
          await onSavePolicy('ipd_ai_prereview_policy', 'save', next);
        }}
      />

      <PlanChangeRulesConfigSection busy={busy} />
    </div>
  );
}
