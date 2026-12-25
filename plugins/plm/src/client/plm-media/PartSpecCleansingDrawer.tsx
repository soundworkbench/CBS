import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { Button, Table, TableBody, TableHeader, TableRow, TableCell, TableHead } from '@soundworkbench/workbench-kit/patterns';
import type { PlmPart } from '../../shared/plm';
import { requestAction } from '../api/workbenchApi';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import style from './media.css?raw';

const labels = { digikey_v4: 'Digi-Key v4', mouser: 'Mouser', lcsc: 'LCSC', rule: '本地规则', manual: '手工' };
const TAXONOMY_STANDARD_LABELS: Record<string, string> = {
  digikey_v4: '电子器件标准',
  gb_iso_mech: '机械国标 / ISO',
  whole_machine: '整机标准',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  Active: '在用',
  NRND: '慎用',
  Obsolete: '已停产',
  LastTimeBuy: '末次采购',
};
const formatTaxonomyStandard = (standard: string) => TAXONOMY_STANDARD_LABELS[standard] ?? standard;
const formatLifecycleStatus = (status: string) => LIFECYCLE_LABELS[status] ?? status;
type Source = keyof typeof labels;
interface Item {
  own?: boolean; id: number; lock_version: number; cleansing_source: Source; provider_part_id: string; category_path: string;
  manufacturer: string; mpn: string; package_case: string; mounting_type: string; rohs_status: string;
  datasheet_url?: string; operating_temp: string; lifecycle_status: string; spec_normalized: string; taxonomy_standard: string;
  parameters_json: {parameterText: string; valueText: string}[]; conflicts_json: string[]; cleansing_confidence: number;
}
type Summary = Pick<Item,'id' | 'lock_version' | 'spec_normalized' | 'cleansing_source'> & { sap_code: string; own: boolean };
type Result = {
  revision: number; query: string; statuses: { provider: Source; providerStatus: string }[];
  items: Item[]; draft: Item | null; providerStatus: string; photoStatus: string;
};
function Details({ item }: { item: Item }) {
  const fields = [
    ['分类标准',formatTaxonomyStandard(item.taxonomy_standard)],['分类路径',item.category_path],['制造商',item.manufacturer],['MPN',item.mpn],
    ['封装',item.package_case],['安装方式',item.mounting_type],['RoHS',item.rohs_status],
    ['生命周期',formatLifecycleStatus(item.lifecycle_status)],['工作温度',item.operating_temp],['规格',item.spec_normalized],
    ...item.parameters_json.map(p => [p.parameterText,p.valueText]),
  ];
  return <>
    <strong>{labels[item.cleansing_source]} · 置信度 {Math.round(item.cleansing_confidence * 100)}%</strong>
    {item.datasheet_url && <a href={item.datasheet_url} target="_blank" rel="noopener noreferrer">PDF 规格书</a>}
    {['NRND','Obsolete','LastTimeBuy'].includes(item.lifecycle_status) &&
      <div role="alert">生命周期预警 · {formatLifecycleStatus(item.lifecycle_status)}</div>}
    {item.conflicts_json.map(conflict => <div key={conflict} role="alert">{conflict}</div>)}
    <Table aria-label="标准字段"><TableBody>{fields.map(([label,value],i) =>
      <TableRow key={i}><TableHead>{label}</TableHead><TableCell>{value || '—'}</TableCell></TableRow>)}</TableBody></Table>
  </>;
}
export function PartSpecCleansingDrawer({ parts, onClose, onChanged, onOpenPartDetail }: {
  parts: PlmPart[]; onClose: () => void; onChanged: () => void; onOpenPartDetail?: (sap: string) => void;
}) {
  const part = parts[0], batch = parts.length > 1;
  const [result, setResult] = useState<Result>();
  const [drafts, setDrafts] = useState<Summary[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [photos, setPhotos] = useState(true);
  const [manual, setManual] = useState(false);
  const [index, select] = useState(-1);
  const current = index === -1 ? result?.draft : result?.items[index];

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  async function run(task: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await task(); } catch (e) { setMessage(e instanceof Error ? e.message : '操作失败'); }
    finally { setBusy(false); }
  }
  function lookup(provider?: Source) {
    return run(async () => {
      const { data } = await requestAction<Result>({ action: 'plmPartCatalogLookup', method: 'POST',
        data: { sap_code: part.sap, provider, cachePhoto: photos } });
      setResult(data); setManual(false);
      select(!provider && data.draft ? -1 : 0);
      if (data.photoStatus === 'created') onChanged();
      if (data.photoStatus === 'unavailable') setMessage('目录图片未能缓存，仍可核对规格。');
      if (provider && !data.items.length) setMessage(data.providerStatus === 'unavailable'
        ? '目录暂不可用，请稍后再试。' : '未找到可用候选，可手工录入。');
    });
  }
  useEffect(() => {
    if (!batch) { void lookup(); return; }
    void run(async () => {
      const { data } = await requestAction<{drafts: Summary[]}>({ action: 'plmPartCatalogLookup', method: 'POST',
        data: { draftIds: parts.map(p => p.specDraft?.id) } });
      if (parts.some(p => !data.drafts.some(d => d.id === p.specDraft?.id && d.sap_code === p.sap
        && d.lock_version === p.specDraft.expected_lock_version))) throw new Error('草稿已变更，请刷新列表');
      setDrafts(data.drafts);
      if (data.drafts.some(d => d.own)) setMessage('包含本人提交的草稿，请交由另一位工程师核准。');
    });
  }, [part.sap, batch]);
  async function save(fields?: FormData) {
    await run(async () => {
      const values = fields && Object.fromEntries(fields);
      const parameters = String(values?.parameters ?? '').split('\n').filter(Boolean).map(line => {
        const [label,...rest] = line.split('=');
        return { label, value: rest.join('=') };
      });
      await requestAction({ action: 'plmPartSpecSaveDraft', method: 'POST', data: {
        sap_code: part.sap, expected_revision: result?.revision, source: fields ? 'manual' : current?.cleansing_source,
        provider_part_id: fields ? '' : current?.provider_part_id,
        manual: values ? { ...values, parameters } : undefined,
      } });
      onChanged(); onClose();
    });
  }
  function approve() {
    return run(async () => {
      const data = batch ? { items: parts.map(p => ({ sap_code: p.sap, id: p.specDraft?.id,
        expected_lock_version: p.specDraft?.expected_lock_version })) }
        : { sap_code: part.sap, id: current?.id, expected_lock_version: current?.lock_version };
      await requestAction({ action: batch ? 'plmPartSpecBatchApprove' : 'plmPartSpecApprove', method: 'POST', data });
      onChanged(); onClose();
    });
  }
  const drawerSubtitle = batch ? '批量规格清洗' : `${part.sap} · 规格清洗`;
  const drawerTitle = batch ? `批量核准规格（${parts.length} 项）` : (part.name || part.sap);
  return <DetailDrawer
    open
    onOpenChange={(next) => { if (!next && !busy) onClose(); }}
    recordKey={batch ? `cleanse-batch:${parts.map(p => p.sap).join(',')}` : `cleanse:${part.sap}`}
    title={drawerTitle}
    description={drawerSubtitle}
    size="md"
    busy={busy}
    onOpenFullDetail={!batch && onOpenPartDetail ? () => onOpenPartDetail(part.sap) : undefined}
  >
    <style>{style}</style>
    <section className="rd-part-panel" style={{ border: 0, padding: 0, background: 'transparent' }}>
      {batch ? <>
        <p>仅核准置信度至少 95% 且无冲突的草稿。任一项未通过时整批撤回。</p>
        <Table><TableHeader><TableRow><TableHead>料号</TableHead><TableHead>名称</TableHead><TableHead>待核准规格</TableHead><TableHead>置信度</TableHead></TableRow></TableHeader><TableBody>
          {parts.map(p => <TableRow key={p.sap}><TableCell>{p.sap}</TableCell><TableCell>{p.name}</TableCell><TableCell>{drafts.find(d => d.sap_code === p.sap)?.spec_normalized}</TableCell>
            <TableCell>{Math.round((p.specDraft?.confidence ?? 0) * 100)}%</TableCell></TableRow>)}</TableBody></Table>
        <Button disabled={busy || drafts.length !== parts.length || drafts.some(d => d.own)} onClick={approve}>一键核准 {parts.length} 项</Button>
      </> : <>
        <div>原始名称 · {part.name}<br />原规格 · {part.spec || '—'}<br />当前核准 · {part.specNormalized || '—'}</div>
        {result && <>
          <div>查询词 · {result.query || '未识别'}</div>
          <div className="rd-part-row">{result.statuses.map(s => <Button key={s.provider} size="sm" variant="outline"
            disabled={busy || s.providerStatus !== 'ready'} onClick={() => lookup(s.provider)}>
            {labels[s.provider]}{s.providerStatus !== 'ready' && ' · 未配置'}</Button>)}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => lookup('rule')}>本地规则</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setManual(!manual)}>手工录入</Button>
          </div>
          <div><input type="checkbox" id="rd-cache-photo" checked={photos} onChange={e => setPhotos(e.target.checked)} /> 仅在唯一精确匹配时缓存官方图片</div>
          {manual ? <form onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
            <div className="rd-part-fields">
              <label>标准<RdSelect name="taxonomy_standard" aria-label="标准" defaultValue="digikey_v4"
                options={['digikey_v4','gb_iso_mech','whole_machine'].map(value => ({value,label:formatTaxonomyStandard(value)}))} /></label>
              <label>分类路径<input name="category_path" required defaultValue={current?.category_path} /></label>
              <label>制造商<input name="manufacturer" defaultValue={current?.manufacturer} /></label>
              <label>MPN<input name="mpn" defaultValue={current?.mpn} /></label>
            </div>
            <label>规格<input name="spec_normalized" required defaultValue={current?.spec_normalized} /></label>
            <label>参数，每行填写 参数名=值<textarea name="parameters" rows={6} required
              defaultValue={current?.parameters_json.map(p => p.parameterText + '=' + p.valueText).join('\n')} /></label>
            <Button type="submit" disabled={busy}>保存手工草稿</Button>
          </form> : <>
            <div className="rd-part-row">
              {result.draft && <Button size="sm" variant={index === -1 ? 'secondary' : 'ghost'} onClick={() => select(-1)}>当前草稿</Button>}
              {result.items.map((i,n) => <Button key={n} size="sm" variant={index === n ? 'secondary' : 'ghost'}
                onClick={() => select(n)}>{i.provider_part_id || '规则候选'}</Button>)}
            </div>
            {current && <>
              <Details item={current} />
              {index === -1 && current.own && <span>请由另一位工程师核准。</span>}
              {index === -1 ? <Button disabled={busy || current.own || !!current.conflicts_json.length || current.cleansing_confidence < 0.95}
                onClick={approve}>核准规格</Button> : <Button disabled={busy} onClick={() => save()}>保存候选为草稿</Button>}
            </>}
          </>}
        </>}
      </>}
      {busy && <div role="status">处理中…</div>}
      {message && <div role="alert">{message}</div>}
    </section>
  </DetailDrawer>;
}
