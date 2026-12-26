import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  Button, CollectionView, Input, StatusPill, Switch, WorkbenchTabs,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { ArrowDown, ArrowUp, Lock } from 'lucide-react';
import {
  dictionaries, systemDictionaries, headings, ledgers, locked, modules, PMO_MANAGEABLE_CONFIG_MODULES, tones, widths,
  type AdminData, type Column, type Config, type Dictionary, type Layout, type Ledger, type Module, type Option,
  type Policy, type PolicySettings, type RdDashboardPolicy,
} from '../../shared/adminConfig';
import { useHasAccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import { RdSelect } from '../ui/RdSelect';
import { configParam, setConfigParam } from './configQuery';
import { IpdGovernanceConfigPanel } from './IpdGovernanceConfigPanel';
import { PlmCategoryConfigPanel } from './PlmCategoryConfigPanel';
import { PolicyMatrixConfigPanel } from './PolicyMatrixConfigPanel';
import { PilotFieldPolicyConfigSection } from './PilotFieldPolicyConfigSection';
import { columnWidth, invalidateConfig } from './runtime';

const styles = `
.rd-config-center, .rd-config-center fieldset, .rd-config-columns, .rd-config-dictionary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: 16px;
}
.rd-config-center fieldset { padding: 0; border: 0; margin: 0; }
.rd-config-panel {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
}
.rd-config-scroll { overflow: auto; border: 1px solid var(--border); border-radius: 6px; }
.rd-config-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.rd-config-item { border-top: 1px solid var(--border); padding-block: 8px; }
.rd-config-grip { flex-shrink: 0; cursor: grab; color: var(--muted-foreground); }
.rd-config-column-name {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-grow: 1;
  min-width: 88px;
  white-space: nowrap;
  flex-shrink: 0;
}
.rd-config-code, .rd-config-count, .rd-config-center button {
  white-space: nowrap;
  flex-shrink: 0;
}
.rd-config-code { min-width: 112px; max-width: 100%; overflow-x: auto; }
.rd-config-count { flex-grow: 1; color: var(--muted-foreground); }
.rd-config-row input { width: 160px; min-width: 0; max-width: 100%; }
.rd-config-row [data-rd-select-trigger] { width: 176px; }
.rd-config-columns .rd-config-row [data-rd-select-trigger],
.rd-config-dictionary .rd-config-row [data-rd-select-trigger] { width: 96px; }
.rd-config-arrows { display: inline-flex; gap: 4px; flex-shrink: 0; }
.rd-config-arrows button { width: 32px; padding-inline: 0; }
.rd-config-dictionary aside button { width: 100%; justify-content: flex-start; }
@media (min-width: 1024px) {
  .rd-config-columns { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
  .rd-config-preview { position: sticky; top: 16px; align-self: start; }
  .rd-config-dictionary { grid-template-columns: 240px minmax(0, 1fr); }
}
`;
const panel = 'rd-config-panel';
const row = 'rd-config-row';

const dashboardInputs = {
  criticalIssueStayDays: ['致命问题升级天数', 365],
  majorIssueStayDays: ['严重问题升级天数', 365],
  reviewSignoffOverdueHours: ['评审会签超期小时数', 365 * 24],
  riskStaleDays: ['高风险未更新天数', 365],
  testExitPassRatePct: ['测试准出通过率（%）', 100],
  capacityIdlePct: ['空闲负载下限（%）', 100],
} satisfies Record<Exclude<keyof RdDashboardPolicy, 'planRateOnlyInProgress'>, [string, number]>;

function DashboardSettings({ value, save }: {
  value: RdDashboardPolicy;
  save: (action: 'save' | 'reset', value?: RdDashboardPolicy) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  return <section className={panel}>
    <h3 className="font-medium">{modules.rd_dashboard_policy}</h3>
    <label className={row + ' my-3'}>
      <Switch checked={draft.planRateOnlyInProgress}
        onCheckedChange={checked => setDraft({ ...draft, planRateOnlyInProgress: checked })} />
      计划完成率与预警仅统计进行中项目
    </label>
    {keys(dashboardInputs).map(key => <label className={row + ' my-2'} key={key}>
      {dashboardInputs[key][0]}
      <Input type="number" min={1} max={dashboardInputs[key][1]} step={1} value={draft[key] || ''}
        onChange={event => setDraft({ ...draft, [key]: Number(event.target.value) })} />
    </label>)}
    <div className={row}>
      <Button variant="outline" onClick={() => void save('reset')}>恢复看板默认值</Button>
      <Button disabled={keys(dashboardInputs).some(key => !Number.isInteger(draft[key]) ||
        draft[key] < 1 || draft[key] > dashboardInputs[key][1])}
        onClick={() => void save('save', draft)}>保存看板阈值</Button>
    </div>
  </section>;
}
const tabs = {
  columns: '台账列配置',
  dictionary: '下拉字典',
  history: '变更回退',
  categories: '物料分类',
  governance: '研发治理',
  policy: '策略矩阵',
  pilot: '试制权限',
};
const keys = <T extends object>(obj: T) => Object.keys(obj) as (keyof T & string)[];
const choices = (obj: Record<string, string>) => Object.entries(obj).map(([value, label]) => ({ value, label }));

function move<T>(list: T[], from: number, to: number) {
  const next = [...list];
  if (Number.isInteger(from) && from >= 0 && from < next.length) next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
function Arrows({ index, length, reorder, title }: {
  index: number; length: number; reorder: (position: number) => void; title: string;
}) {
  return <span className="rd-config-arrows">
    <Button size="sm" variant="ghost" aria-label={'上移' + title} disabled={!index} onClick={() => reorder(index - 1)}>
      <ArrowUp size={15} />
    </Button>
    <Button size="sm" variant="ghost" aria-label={'下移' + title} disabled={index === length - 1} onClick={() => reorder(index + 1)}>
      <ArrowDown size={15} />
    </Button>
  </span>;
}

const PREVIEW_ROWS = [1, 2, 3] as const;

function Columns({ name, draft, set }: { name: Ledger; draft: Layout; set: (next: Layout) => void }) {
  useLayoutEffect(() => { ensureKitRecordsStyles(); }, []);
  const { columns, filters } = draft;
  const labels = headings[name];
  const shown = columns.filter(c => c.visible);
  const previewColumns = useMemo<readonly CollectionColumnOption<number>[]>(() => shown.map((c, idx) => ({
    key: c.key,
    label: labels[c.key],
    primary: idx === 0,
    width: columnWidth(c.width),
    minWidth: columnWidth(c.width),
    filter: true,
    filterValueGetter: (n) => locked[name].includes(c.key)
      ? (['status', 'category'].includes(c.key)
        ? (n === 2 ? '已完成' : '进行中')
        : labels[c.key].split(' / ')[0] + ' ' + n)
      : '',
    render: (n) => locked[name].includes(c.key)
      ? <StatusPill tone={n === 2 ? 'ok' : 'info'}>{['status', 'category'].includes(c.key)
        ? n === 2 ? '已完成' : '进行中' : labels[c.key].split(' / ')[0] + ' ' + n}</StatusPill>
      : <div className="h-2 w-2/3 rounded bg-muted" />,
  })), [labels, name, shown]);
  function update(index: number, patch: Partial<Column>) {
    set({ filters, columns: columns.map((c, i) => i === index ? { ...c, ...patch } : c) });
  }
  return <div className="rd-config-columns">
    <div className={panel}>
      <label className={row}>
        <Switch checked={filters} onCheckedChange={filters => set({ columns, filters })} />
        默认展开筛选栏
      </label>
      <p className="my-3 text-[13px] text-muted-foreground">拖动或用箭头调整顺序。带锁的列始终显示。</p>
      {columns.map(({ key, visible, width }, i) => {
        const core = locked[name].includes(key);
        const reorder = (from: number, to: number) => set({ filters, columns: move(columns, from, to) });
        return <div key={key} className={row + ' rd-config-item'} draggable
          onDragStart={e => e.dataTransfer.setData('application/rd-column', key)}
          onDragOver={e => e.preventDefault()} onDrop={e => {
            e.preventDefault();
            const source = e.dataTransfer.getData('application/rd-column');
            reorder(columns.findIndex(c => c.key === source), i);
          }}>
          <svg className="rd-config-grip" aria-hidden="true" width="12" height="18" viewBox="0 0 12 18" fill="currentColor">
            <circle cx="3" cy="3" r="1.5" /><circle cx="9" cy="3" r="1.5" />
            <circle cx="3" cy="9" r="1.5" /><circle cx="9" cy="9" r="1.5" />
            <circle cx="3" cy="15" r="1.5" /><circle cx="9" cy="15" r="1.5" />
          </svg>
          <Switch aria-label={'显示' + labels[key]} checked={core || visible} disabled={core}
            onCheckedChange={visible => update(i, { visible })} />
          <span className="rd-config-column-name">{labels[key]}{core && <Lock size={13} />}</span>
          <RdSelect aria-label={labels[key] + '列宽'} value={width} options={choices(widths)}
            onValueChange={value => update(i, { width: value as Column['width'] })} />
          <Arrows title={labels[key]} index={i} length={columns.length} reorder={to => reorder(i, to)} />
        </div>;
      })}
    </div>
    <section className={panel + ' rd-config-preview'} aria-label="台账预览">
      <h3 className="font-medium">{ledgers[name]} · 实时预览</h3>
      <p className="my-3 text-[13px] text-muted-foreground">显示 {shown.length} / {columns.length} 列，个人视图优先。</p>
      {filters && <div className="mb-3 rounded-md border border-border px-3 py-2 text-[13px] text-muted-foreground">搜索与筛选</div>}
      <CollectionView<number>
        key={shown.map(c => c.key).join(',')}
        label={`${ledgers[name]}预览`}
        items={PREVIEW_ROWS}
        getItemId={(n) => String(n)}
        columns={previewColumns}
        modes={['list']}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        searchable={false}
        exportable
      />
    </section>
  </div>;
}

function DictionaryEditor({ items, counts, change }: {
  items: Option[]; counts: Record<string, number>; change: (next: Option[]) => void;
}) {
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [tone, setTone] = useState<Option['tone']>('info');
  const valid = /^[a-z][a-z0-9_]{0,31}$/.test(code) && !items.some(o => o.option_code === code) && /\p{Script=Han}/u.test(label);
  function patch(index: number, value: Partial<Option>) {
    change(items.map((o, i) => i === index ? { ...o, ...value } : o));
  }
  return <div className={panel}>
    <h3 className="font-medium">新增选项</h3>
    <p className="my-2 text-[13px] text-muted-foreground">编码以小写字母开头，可含数字和下划线。保存后只能停用，历史数据保留。</p>
    <div className={row + ' mb-4'}>
      <Input aria-label="选项编码" value={code} maxLength={32} placeholder="选项编码" onChange={e => setCode(e.target.value)} />
      <Input aria-label="中文显示名" value={label} maxLength={32} placeholder="中文显示名" onChange={e => setLabel(e.target.value)} />
      <RdSelect aria-label="新增色标" value={tone} options={choices(tones)}
        onValueChange={v => setTone(v as Option['tone'])} />
      <Button variant="outline" disabled={!valid} onClick={() => {
        change([...items, { option_code: code, label, tone, enabled: true }]);
        setCode(''); setLabel('');
      }}>添加到列表</Button>
    </div>
    {items.map((item, index) => {
      const code = item.option_code;
      return <div key={code} className={row + ' rd-config-item'}>
        <span className="rd-config-code">{code}</span>
        <Input aria-label={code + '显示名'} value={item.label} maxLength={32}
          onChange={e => patch(index, { label: e.target.value })} />
        <RdSelect aria-label={code + '色标'} value={item.tone} options={choices(tones)}
          onValueChange={tone => patch(index, { tone: tone as Option['tone'] })} />
        <StatusPill tone={item.tone}>{item.label}</StatusPill>
        <span className="rd-config-count">关联 {counts[code] ?? 0} 条</span>
        <Button variant="outline" size="sm" onClick={() => patch(index, { enabled: !item.enabled })}>
          {item.enabled ? '停用' : '启用'}
        </Button>
        <Arrows title={item.label} index={index} length={items.length}
          reorder={to => change(move(items, index, to))} />
      </div>;
    })}
  </div>;
}

export function ConfigCenter() {
  const hasAccessProvider = useHasAccessControlProvider();
  const { roles, standardRoles, isAdmin: capIsAdmin, loading: authLoading } = useWorkbenchCapabilities();
  const normalizedRoles = roles.map(r => String(r ?? '').trim().toLowerCase());
  const isSystemAdmin = hasAccessProvider
    ? (capIsAdmin || normalizedRoles.some(r => r === 'rd_builder' || r === 'admin' || r === 'root'))
    : true;
  const isPmo = hasAccessProvider
    ? (standardRoles.includes('rd_pmo') || normalizedRoles.includes('rd_pmo') || normalizedRoles.includes('pmo'))
    : false;
  const isPmoOnly = !isSystemAdmin && isPmo;
  const canAccess = isSystemAdmin || isPmo;
  const visibleTabs: (keyof typeof tabs)[] = isSystemAdmin
    ? keys(tabs)
    : isPmoOnly
      ? ['governance']
      : [];

  const [tab, setTab] = useState<keyof typeof tabs>(() =>
    isPmoOnly || configParam('section') === 'governance' ? 'governance'
      : configParam('section') === 'pilot' ? 'pilot' : 'columns');
  const [ledger, setLedger] = useState<Ledger>('projects');
  const [dict, setDict] = useState<Dictionary | keyof typeof systemDictionaries>('project_category');
  const [filter, setFilter] = useState('all');
  const [data, setData] = useState<AdminData>();
  const [draft, setDraft] = useState<Config>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  function clear() { setDraft(undefined); setMessage(''); setError(''); }
  async function load() {
    const next = await requestAccessControlAction<AdminData>('adminConfigList');
    if (!next?.settings || !next.versions) throw new Error('暂时无法读取配置');
    setData(next);
  }
  useEffect(() => {
    if (authLoading || !canAccess) return;
    void load().catch(() => setError('暂时无法读取配置，请刷新页面'));
  }, [authLoading, canAccess]);
  async function save(module: Module, action: 'reset' | 'save' | 'rollback', target?: number, explicitValue?: Config) {
    if (!data || busy) return;
    if (isPmoOnly && !(PMO_MANAGEABLE_CONFIG_MODULES as readonly string[]).includes(module)) {
      setError('无权修改此模块');
      return;
    }
    setBusy(true); setMessage(''); setError('');
    try {
      await requestAccessControlAction('adminConfigChange', { method: 'POST', data: {
        module, action, version: data.versions[module] ?? 0, ...(target && { target }),
        ...(action === 'save' && { value: explicitValue ?? draft ?? data.settings[module] }),
      } });
      invalidateConfig();
      setDraft(undefined);
      setMessage('已更新' + modules[module]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : '更新失败，请刷新后重试'); }
    finally { setBusy(false); }
  }
  async function savePolicy<K extends Policy>(module: K, action: 'save' | 'reset', value?: PolicySettings[K]) {
    await save(module, action, undefined, value);
  }

  if (hasAccessProvider && authLoading) {
    return <div className="rd-config-center text-foreground" aria-busy="true">
      <p className="text-[13px] text-muted-foreground">正在核验配置权限...</p>
    </div>;
  }
  if (!canAccess) {
    return <div className="rd-config-center text-foreground">
      <section className={panel} role="alert">
        <p className="text-[13px]">无配置管理权限，仅系统管理员与 PMO 治理可访问。</p>
      </section>
    </div>;
  }

  const activeTab = visibleTabs.includes(tab) ? tab : visibleTabs[0];
  const key = activeTab === 'columns' ? ledger : dict as Dictionary;
  const editable = Object.hasOwn(modules, key);
  const options = (draft as Option[] | undefined) ?? data?.settings[dict as Dictionary];
  const dictionaryReady = Array.isArray(options);
  return <div className="rd-config-center text-foreground" aria-busy={busy}>
    <style data-rd-config-center-styles="">{styles}</style>
    <WorkbenchTabs label="配置中心" items={visibleTabs.map(k => ({ key: k, label: tabs[k] }))} value={activeTab}
      onChange={next => {
        if (busy) return;
        clear();
        setTab(next);
        setConfigParam('section', next === 'governance' || next === 'pilot' ? next : null);
      }} />
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {message && <p role="status">{message}</p>}
    {activeTab === 'pilot' && isSystemAdmin ? <PilotFieldPolicyConfigSection busy={busy} />
      : activeTab === 'categories' ? <PlmCategoryConfigPanel /> : data && <fieldset disabled={busy}>
      {activeTab === 'governance' ? <IpdGovernanceConfigPanel
        aiPolicy={data.settings.ipd_ai_prereview_policy}
        aiVersion={data.versions.ipd_ai_prereview_policy ?? 0}
        escalationPolicy={data.settings.escalation_policy}
        escalationVersion={data.versions.escalation_policy ?? 0}
        busy={busy}
        onSavePolicy={savePolicy}
      /> : activeTab === 'policy' && isSystemAdmin ? <>
      {data.settings.rd_dashboard_policy && <DashboardSettings
        key={data.versions.rd_dashboard_policy} value={data.settings.rd_dashboard_policy}
        save={(action, value) => savePolicy('rd_dashboard_policy', action, value)} />}
      <PolicyMatrixConfigPanel
        mcpPolicy={data.settings.mcp_role_policy}
        mcpVersion={data.versions.mcp_role_policy ?? 0}
        sapTypes={data.settings.sap_material_types}
        sapVersion={data.versions.sap_material_types ?? 0}
        gtmPolicy={data.settings.gtm_policy}
        gtmVersion={data.versions.gtm_policy ?? 0}
        busy={busy}
        onSavePolicy={savePolicy}
      /></> : activeTab === 'history' ? <section className={panel}>
        <div className={row}>
          <RdSelect aria-label="按模块筛选" className="w-44" value={filter} onValueChange={setFilter}
            options={[{ value: 'all', label: '全部模块' }, ...choices(modules)]} />
          <span className="text-[13px] text-muted-foreground">回退至本次变更前的配置，并生成新快照。</span>
        </div>
        {!data.history.some(h => filter === 'all' || filter === h.module) && <p className="py-6">暂无变更记录</p>}
        {data.history.filter(h => filter === 'all' || filter === h.module).map(h =>
          <div key={h.module + h.version} className={row + ' mt-3 border-t border-border pt-3 text-[13px]'}>
            <strong>{modules[h.module]}</strong><span>v{h.version} · {h.operation}</span>
            <span className="flex-1 text-muted-foreground">{new Date(h.time).toLocaleString()} · 操作账号 {h.actor}</span>
            <Button variant="outline" size="sm" onClick={() => save(h.module, 'rollback', h.version)}>回退至 v{h.version - 1}</Button>
          </div>)}
      </section> : <>
        <div className={row}>
          {activeTab === 'columns' ? <RdSelect aria-label="选择台账" className="w-44" value={ledger}
            options={choices(ledgers)} onValueChange={v => { clear(); setLedger(v as Ledger); }} />
            : <h3 className="font-medium">{{ ...dictionaries, ...systemDictionaries }[dict]}</h3>}
          {editable && (activeTab === 'columns' || dictionaryReady) && <>
            <span className="flex-1 text-[13px] text-muted-foreground">v{data.versions[key]}{draft && ' · 未保存'}</span>
            <Button variant="outline" onClick={() => save(key, 'reset')}>恢复出厂默认</Button>
            <Button onClick={() => save(key, 'save')}>{activeTab === 'columns' ? '保存为全员默认' : '保存字典'}</Button>
          </>}
        </div>
        {activeTab === 'columns' ? <Columns name={ledger} draft={draft as Layout ?? data.settings[ledger]} set={setDraft} />
          : <div className="rd-config-dictionary">
            <aside className={panel}>
              {([dictionaries, systemDictionaries] as const).map((group, index) => <div key={index}>
                <h4 className="my-2 text-[13px] text-muted-foreground">{index ? '系统字典 · 只读' : '业务字典'}</h4>
                {Object.entries(group).map(([code, label]) => <Button key={code}
                  aria-pressed={code === dict} variant={code === dict ? 'outline' : 'ghost'}
                  onClick={() => { clear(); setDict(code as typeof dict); }}>
                  {index === 1 && <Lock size={14} />}{label}</Button>)}
              </div>)}
            </aside>
            {editable ? dictionaryReady
              ? <DictionaryEditor key={dict} items={options} counts={data.counts?.[dict as Dictionary] ?? {}} change={setDraft} />
              : <p role="status">字典尚未加载，请刷新后重试。</p>
              : <section className={panel}>
                <p className="mb-3 text-[13px] text-muted-foreground">系统字典由上游维护，仅供查看。</p>
                {Object.entries(data.protectedOptions?.[dict as keyof typeof systemDictionaries] ?? {}).map(([code, text]) =>
                  <div key={code} className={row + ' rd-config-item'}>
                    <span className="rd-config-code text-muted-foreground">{code}</span><span>{text}</span>
                  </div>)}
              </section>}
          </div>}
      </>}
    </fieldset>}
  </div>;
}
