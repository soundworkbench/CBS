import React, { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Button, Input, WorkbenchDataCard, WorkbenchEmpty, WorkbenchError, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';
import { COMMERCIAL_FINANCIAL_WRITE_ROLES } from '../../shared/commercial-loop/types';
import type { IpdRequirementRecord } from '../../shared/ipd-ops';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { useProductHubApi } from '../product-hub/productHubApi';
import type { ProjectOption } from './RecommendationCard';
import { REC_CARD_STYLE } from './insightActionsStyles';

type Source = { code: string; title: string; line?: string; apiClient?: APIClientLike | null };

export function PromoteCase({ code, title, line, apiClient }: Source) {
  const { capabilities, roles } = useWorkbenchCapabilities();
  const api = useProductHubApi(apiClient);
  const [state, setState] = useState<'ready' | 'saving' | 'done'>('ready');
  const [error, setError] = useState('');
  if (!capabilities.canViewBusinessFinancials || !COMMERCIAL_FINANCIAL_WRITE_ROLES.some(role => roles.includes(role))) return null;
  async function createDraft() {
    setState('saving');
    setError('');
    try {
      // The source key and base scenario are unique together on the server.
      await api.createBusinessCase({
        project_code: code, title: ('【待测算】' + title).slice(0, 255),
        product_line: line || '待归属', scenario: 'base', status: 'draft',
        rd_capex_k: 0, rd_opex_k: 0,
        yearly_plan_json: [1, 2, 3].map(year => ({ year, units: 0, asp: 0, unitCost: 0, opexK: 0 })),
      });
      invalidateSwr('plan:');
      setState('done');
    } catch (err) {
      setState('ready');
      setError(errorText(err, '创建商业论证草稿失败'));
    }
  }
  return <>
    <Button variant="default" size="sm" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} disabled={state !== 'ready'} onClick={createDraft}>
      {state === 'done' ? '已建待测算草稿 ' + code : state === 'saving' ? '创建中…' : '转商业论证'}
    </Button>
    {error && <span role="alert">{error}</span>}
  </>;
}

const fields = [
  ['reach', '覆盖人数 Reach'], ['impact', '影响 Impact'],
  ['confidence', '信心 Confidence (%)'], ['effort', '投入 Effort (人月)'],
] as const;
type Rice = Record<typeof fields[number][0], string>;

export function riceScore(values: Rice) {
  const [reach, impact, confidence, effort] = fields.map(([k]) => Number(values[k]));
  const score = reach * impact * (confidence / 100) / effort;
  return fields.every(([k]) => values[k].trim() && Number(values[k]) >= 0) &&
    confidence <= 100 && effort > 0 && Number.isFinite(score) ? score : null;
}

function Idea({ item, duplicate, apiClient, projects }: {
  item: IpdRequirementRecord; duplicate?: string; apiClient?: APIClientLike | null; projects?: ProjectOption[];
}) {
  const [values, setValues] = useState<Rice>({ reach: '', impact: '', confidence: '', effort: '' });
  const score = riceScore(values);
  return <article style={REC_CARD_STYLE}>
    <strong>{item.reqCode} · {item.title}</strong>
    <span>{item.source} · {item.priority} · {item.status}</span>
    {duplicate && <span role="status">疑似重复需求 · 请核对 {duplicate}</span>}
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }}>
      {fields.map(([key, label]) => <label key={key}>{label}
        <Input type="number" step="any" min={0} max={key === 'confidence' ? 100 : undefined}
          style={{ width: 138 }} value={values[key]} onChange={e => setValues({ ...values, [key]: e.target.value })} />
      </label>)}
      <strong>RICE {score === null ? '待评估' : score.toFixed(2)}</strong>
      <PromoteCase code={'REQ-' + item.id} title={item.title} apiClient={apiClient}
        line={projects?.find(p => p.id === item.projectId)?.productLine} />
    </div>
  </article>;
}

export function IdeaPool({ apiClient, projects }: { apiClient?: APIClientLike | null; projects?: ProjectOption[] }) {
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey(apiClient);
  const cacheKey = 'ipd:requirements:all';
  const initialCached = getCached<{ items?: IpdRequirementRecord[] }>(swrScopeKey, cacheKey);
  const [items, setItems] = useState<IpdRequirementRecord[] | undefined>(() => initialCached?.items);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    swrFetch(swrScopeKey, cacheKey, () => api.listIpdRequirements(), { forceRefresh: revision > 0 }).then(res => {
      if (active) setItems(res.items ?? []);
    }, err => { if (active) setError(errorText(err, '加载需求池失败')); });
    return () => { active = false; };
  }, [api, revision, swrScopeKey]);
  if (error) return <WorkbenchError message={error} retryLabel="重试" onRetry={() => setRevision(n => n + 1)} />;
  if (!items) return <WorkbenchLoading message="正在加载需求池…" />;
  const normalize = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
  const titles = new Map<string, string[]>();
  for (const item of items) {
    const key = normalize(item.title);
    const codes = titles.get(key) ?? [];
    codes.push(item.reqCode);
    titles.set(key, codes);
  }
  return <WorkbenchDataCard aria-label="创意需求池" style={{ minWidth: 0 }}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <strong>研发需求池 · {items.length} 项</strong>
      <span>RICE 试算仅在当前页有效。信心填写 0–100，投入需大于 0。</span>
      {!items.length && <WorkbenchEmpty message="暂无需求，可从行动建议采纳转入" />}
      {items.map(item => <Idea key={item.id} item={item} projects={projects} apiClient={apiClient}
        duplicate={titles.get(normalize(item.title))?.find(code => code !== item.reqCode)} />)}
    </div>
  </WorkbenchDataCard>;
}
