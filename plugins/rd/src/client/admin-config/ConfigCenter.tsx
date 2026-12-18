import React, { useEffect, useState } from 'react';
import { Button, Input, StatusPill, Switch, WorkbenchTabs, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { ArrowDown, ArrowUp, Lock } from 'lucide-react';
import {
  dictionaries, systemDictionaries, headings, ledgers, locked, modules, tones, widths,
  type AdminData, type Column, type Config, type Dictionary, type Layout, type Ledger, type Module, type Option,
} from '../../shared/adminConfig';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import { RdSelect } from '../ui/RdSelect';
import { columnWidth, invalidateConfig } from './runtime';

const panel = 'min-w-0 rounded-lg border border-border bg-card p-4';
const row = 'flex flex-wrap items-center gap-2';
const tabs = { columns: '台账列配置', dictionary: '下拉字典', history: '变更回退' };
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
  return <>
    <Button size="sm" variant="ghost" aria-label={'上移' + title} disabled={!index} onClick={() => reorder(index - 1)}>
      <ArrowUp size={15} />
    </Button>
    <Button size="sm" variant="ghost" aria-label={'下移' + title} disabled={index === length - 1} onClick={() => reorder(index + 1)}>
      <ArrowDown size={15} />
    </Button>
  </>;
}

function Columns({ name, draft, set }: { name: Ledger; draft: Layout; set: (next: Layout) => void }) {
  const { columns, filters } = draft;
  const labels = headings[name];
  const shown = columns.filter(c => c.visible);
  function update(index: number, patch: Partial<Column>) {
    set({ filters, columns: columns.map((c, i) => i === index ? { ...c, ...patch } : c) });
  }
  return <div className="grid min-w-0 gap-4 lg:grid-cols-2">
    <div className={panel}>
      <label className={row}>
        <Switch checked={filters} onCheckedChange={filters => set({ columns, filters })} />
        默认展开筛选栏
      </label>
      <p className="my-3 text-sm text-muted-foreground">拖动或用箭头调整顺序。带锁的列始终显示。</p>
      {columns.map(({ key, visible, width }, i) => {
        const core = locked[name].includes(key);
        const reorder = (from: number, to: number) => set({ filters, columns: move(columns, from, to) });
        return <div key={key} className={row + ' border-t border-border py-2'} draggable
          onDragStart={e => e.dataTransfer.setData('application/rd-column', key)}
          onDragOver={e => e.preventDefault()} onDrop={e => {
            e.preventDefault();
            const source = e.dataTransfer.getData('application/rd-column');
            reorder(columns.findIndex(c => c.key === source), i);
          }}>
          <span aria-hidden className="cursor-grab text-muted-foreground">⠿</span>
          <Switch aria-label={'显示' + labels[key]} checked={core || visible} disabled={core}
            onCheckedChange={visible => update(i, { visible })} />
          <span className="flex flex-1 items-center gap-1 text-sm">{labels[key]}{core && <Lock size={13} />}</span>
          <RdSelect aria-label={labels[key] + '列宽'} value={width} className="w-24" options={choices(widths)}
            onValueChange={value => update(i, { width: value as Column['width'] })} />
          <Arrows title={labels[key]} index={i} length={columns.length} reorder={to => reorder(i, to)} />
        </div>;
      })}
    </div>
    <section className={panel + ' sticky top-4 self-start'} aria-label="台账预览">
      <h3 className="font-medium">{ledgers[name]} · 实时预览</h3>
      <p className="my-3 text-sm text-muted-foreground">显示 {shown.length} / {columns.length} 列，个人视图优先。</p>
      {filters && <div className="mb-3 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">搜索与筛选</div>}
      <div className="overflow-auto rounded-md border border-border">
        <Table className="w-full text-left text-sm">
          <TableHeader className="bg-muted"><TableRow>{shown.map(c => <TableHead key={c.key} className="p-2 font-medium"
            style={{ minWidth: columnWidth(c.width) }}>{labels[c.key]}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{[1, 2, 3].map(n => <TableRow key={n} className="border-t border-border">{shown.map(c =>
            <TableCell key={c.key} className="p-2">{locked[name].includes(c.key)
              ? <StatusPill tone={n === 2 ? 'ok' : 'info'}>{['status', 'category'].includes(c.key)
                ? n === 2 ? '已完成' : '进行中' : labels[c.key].split(' / ')[0] + ' ' + n}</StatusPill>
              : <div className="h-2 w-2/3 rounded bg-muted" />}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
      </div>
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
    <p className="my-2 text-sm text-muted-foreground">编码以小写字母开头，可含数字和下划线。保存后只能停用，历史数据保留。</p>
    <div className={row + ' mb-4'}>
      <Input aria-label="选项编码" className="w-40" value={code} maxLength={32} placeholder="选项编码" onChange={e => setCode(e.target.value)} />
      <Input aria-label="中文显示名" className="w-40" value={label} maxLength={32} placeholder="中文显示名" onChange={e => setLabel(e.target.value)} />
      <RdSelect aria-label="新增色标" className="w-24" value={tone} options={choices(tones)}
        onValueChange={v => setTone(v as Option['tone'])} />
      <Button variant="outline" disabled={!valid} onClick={() => {
        change([...items, { option_code: code, label, tone, enabled: true }]);
        setCode(''); setLabel('');
      }}>添加到列表</Button>
    </div>
    {items.map((item, index) => {
      const code = item.option_code;
      return <div key={code} className={row + ' border-t border-border py-3'}>
        <span className="w-36 break-all text-sm">{code}</span>
        <Input aria-label={code + '显示名'} className="w-40" value={item.label} maxLength={32}
          onChange={e => patch(index, { label: e.target.value })} />
        <RdSelect aria-label={code + '色标'} className="w-20" value={item.tone} options={choices(tones)}
          onValueChange={tone => patch(index, { tone: tone as Option['tone'] })} />
        <StatusPill tone={item.tone}>{item.label}</StatusPill>
        <span className="flex-1 text-sm text-muted-foreground">关联 {counts[code] ?? 0} 条</span>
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
  const [tab, setTab] = useState<keyof typeof tabs>('columns');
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
  useEffect(() => { void load().catch(() => setError('暂时无法读取配置，请刷新页面')); }, []);
  async function save(module: Module, action: 'reset' | 'save' | 'rollback', target?: number) {
    if (!data || busy) return;
    setBusy(true); setMessage(''); setError('');
    try {
      await requestAccessControlAction('adminConfigChange', { method: 'POST', data: {
        module, action, version: data.versions[module], ...(target && { target }),
        ...(action === 'save' && { value: draft ?? data.settings[module] }),
      } });
      invalidateConfig();
      setDraft(undefined);
      setMessage('已更新' + modules[module]);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : '更新失败，请刷新后重试'); }
    finally { setBusy(false); }
  }
  const key = tab === 'columns' ? ledger : dict as Dictionary;
  const editable = Object.hasOwn(modules, key);
  return <div className="grid min-w-0 gap-4 text-foreground" aria-busy={busy}>
    <WorkbenchTabs label="配置中心" items={keys(tabs).map(key => ({ key, label: tabs[key] }))} value={tab}
      onChange={next => { if (!busy) { clear(); setTab(next); } }} />
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {message && <p role="status">{message}</p>}
    {data && <fieldset disabled={busy} className="grid min-w-0 gap-4">
      {tab === 'history' ? <section className={panel}>
        <div className={row}>
          <RdSelect aria-label="按模块筛选" className="w-44" value={filter} onValueChange={setFilter}
            options={[{ value: 'all', label: '全部模块' }, ...choices(modules)]} />
          <span className="text-sm text-muted-foreground">回退至本次变更前的配置，并生成新快照。</span>
        </div>
        {!data.history.some(h => filter === 'all' || filter === h.module) && <p className="py-6">暂无变更记录</p>}
        {data.history.filter(h => filter === 'all' || filter === h.module).map(h =>
          <div key={h.module + h.version} className={row + ' mt-3 border-t border-border pt-3 text-sm'}>
            <strong>{modules[h.module]}</strong><span>v{h.version} · {h.operation}</span>
            <span className="flex-1 text-muted-foreground">{new Date(h.time).toLocaleString()} · 操作账号 {h.actor}</span>
            <Button variant="outline" size="sm" onClick={() => save(h.module, 'rollback', h.version)}>回退至 v{h.version - 1}</Button>
          </div>)}
      </section> : <>
        <div className={row}>
          {tab === 'columns' ? <RdSelect aria-label="选择台账" className="w-44" value={ledger}
            options={choices(ledgers)} onValueChange={v => { clear(); setLedger(v as Ledger); }} />
            : <h3 className="font-medium">{{ ...dictionaries, ...systemDictionaries }[dict]}</h3>}
          {editable && <>
            <span className="flex-1 text-sm text-muted-foreground">v{data.versions[key]}{draft && ' · 未保存'}</span>
            <Button variant="outline" onClick={() => save(key, 'reset')}>恢复出厂默认</Button>
            <Button onClick={() => save(key, 'save')}>{tab === 'columns' ? '保存为全员默认' : '保存字典'}</Button>
          </>}
        </div>
        {tab === 'columns' ? <Columns name={ledger} draft={draft as Layout ?? data.settings[ledger]} set={setDraft} />
          : <div className="grid min-w-0 gap-4 md:grid-cols-[12rem_minmax(0,1fr)]">
            <aside className={panel}>
              {([dictionaries, systemDictionaries] as const).map((group, index) => <div key={index}>
                <h4 className="my-2 text-sm text-muted-foreground">{index ? '系统字典 · 只读' : '业务字典'}</h4>
                {Object.entries(group).map(([code, label]) => <Button key={code} className="w-full justify-start"
                  aria-pressed={code === dict} variant={code === dict ? 'outline' : 'ghost'}
                  onClick={() => { clear(); setDict(code as typeof dict); }}>
                  {index === 1 && <Lock size={14} />}{label}</Button>)}
              </div>)}
            </aside>
            {editable ? <DictionaryEditor key={dict} items={draft as Option[] ?? data.settings[dict as Dictionary]}
              counts={data.counts[dict as Dictionary]} change={setDraft} />
              : <section className={panel}>
                <p className="mb-3 text-sm text-muted-foreground">系统字典由上游维护，仅供查看。</p>
                {Object.entries(data.protectedOptions[dict as keyof typeof systemDictionaries]).map(([code, text]) =>
                  <div key={code} className={row + ' border-t border-border py-3'}>
                    <span className="w-40 text-muted-foreground">{code}</span><span>{text}</span>
                  </div>)}
              </section>}
          </div>}
      </>}
    </fieldset>}
  </div>;
}
