import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Plus, X } from 'lucide-react';
import {
  complaintExtras, complaintKeys, complaintLabels, complaintLines, complaintPeople, lineExtensions, maskCustomer, normalizeComplaintLine,
  type ComplaintDetail, type ComplaintFields,
  type ComplaintCard, type ComplaintRule, type ComplaintKey,
} from '../../shared/ipd-ops/complaints';
import {
  IPD_ISSUE_ALLOWED_TRANSITIONS, IPD_ISSUE_SEVERITIES, IPD_ISSUE_SEVERITY_LABELS, IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord, type IpdIssueStatus,
} from '../../shared/ipd-ops/types';
import { errorText } from '../api/feedback';
import type { IssueProjectOption } from './IssueDrawers';
import { RdSelect } from '../ui/RdSelect';
import { EntityCommentThread } from '../collab-ops/index';
import { complaintRequest, escalateIpdIssueToEcrApi } from './ipdOpsApi';
import { CARD_STYLE, CONTAINER_STYLE, DeleteRecordButton, RightDrawer } from './sharedStyles';

const fieldStyle: React.CSSProperties = { display: 'grid', gap: 5, minWidth: 0 };
const grid: React.CSSProperties = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit,minmax(min(175px,100%),1fr))' };
const sections: [string, ComplaintKey[]][] = [
  ['投诉信息', ['title', 'customerAlias', 'projectId', 'productCode', 'reportedOn', 'dueOn']],
  ['D1 – D2　团队与问题描述', ['team', 'batch', 'quantity', 'serialNumber', 'reproSteps']],
  ['D3 – D4　遏制与分析', ['containment', 'rootCause', 'escapeCause']],
  ['D5 – D6　纠正与验证', ['correctiveAction', 'implementation', 'validation']],
  ['D7 – D8　预防与结案', ['prevention', 'closure']],
];

function blank(projectId?: string) {
  return {
    ...Object.fromEntries(complaintKeys.map(key => [key, ''])), projectId: projectId ?? '',
    severity: 'S1', status: 'open', productLine: complaintLines[0],
  } as ComplaintFields;
}

export function ComplaintDrawer({ id, projectId, projects, readOnly, onClose, onSaved, onDelete }: {
  id: number | 'new'; projectId?: string; projects: IssueProjectOption[]; readOnly: boolean;
  onDelete?: (issue: IpdIssueRecord) => Promise<void>;
  onClose: () => void; onSaved: (issue: IpdIssueRecord) => void;
}) {
  const [detail, setDetail] = useState<ComplaintDetail>();
  const [fields, setFields] = useState(() => {
    const line = normalizeComplaintLine(projects.find(p => p.projectId === projectId)?.productLine);
    return { ...blank(projectId), productLine: Object.hasOwn(lineExtensions, line) ? line : complaintLines[0] };
  });
  const [extras, setExtras] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<string[]>([]);
  const [owner, setOwner] = useState('');
  const [candidate, setCandidate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const creating = id === 'new';
  const disabled = busy || readOnly || (!creating && !detail?.canEdit);
  useEffect(() => {
    if (id === 'new') return;
    let active = true;
    complaintRequest<ComplaintDetail>('complaintGet', { id }).then(data => {
      if (!active) return;
      const fields = { ...data.fields, productLine: normalizeComplaintLine(data.fields.productLine),
        customerAlias: maskCustomer(data.fields.customerAlias) };
      setDetail({ ...data, fields });
      setFields(fields);
      setOwner(data.ownerUserId);
      setExtras(data.customFields);
      setPeople(data.collaborators);
    }).catch(err => { if (active) setError(errorText(err, '无法打开投诉')); });
    return () => { active = false; };
  }, [id]);

  function change(key: ComplaintKey, value: string) {
    setFields(prev => ({ ...prev, [key]: value }));
  }

  function add() {
    const value = candidate.trim();
    if (!/^[1-9]\d{0,15}$/.test(value) || value === owner || people.includes(value) || people.length >= 20) {
      setError('请填写未重复的成员 ID，最多 20 人');
      return;
    }
    setError('');
    setPeople([...people, value]);
    setCandidate('');
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    if (candidate.trim()) return setError('请先添加协同人员或清空待添加的 ID');
    setBusy(true);
    setError('');
    try {
      const result = await complaintRequest<ComplaintDetail>('complaintSave', {
        ...(detail && { id, lockVersion: detail.issue.lockVersion }),
        fields, customFields: savedExtras, collaborators: people, ownerUserId: owner.trim() || undefined,
      });
      onSaved(result.issue);
    } catch (err) {
      setError(errorText(err, '保存客诉失败'));
    } finally {
      setBusy(false);
    }
  }

  async function escalate() {
    if (!detail || disabled) return;
    setBusy(true);
    try {
      const result = await escalateIpdIssueToEcrApi(detail.issue.id, { lockVersion: detail.issue.lockVersion });
      onSaved(result.issue);
    } catch (err) {
      setError(errorText(err, '转 ECR 失败'));
    } finally {
      setBusy(false);
    }
  }

  const statuses = [detail?.issue.status ?? 'open', ...(detail ? IPD_ISSUE_ALLOWED_TRANSITIONS[detail.issue.status] ?? [] : [])];
  const extension: Record<string, string> = Object.hasOwn(lineExtensions, fields.productLine) ? lineExtensions[fields.productLine] : {};
  const activeExtras = complaintExtras(fields.productLine, extras);
  const savedExtras = detail && fields.productLine === detail.fields.productLine
    ? { ...detail.customFields, ...activeExtras } : activeExtras;
  const projectListId = React.useId();
  const followUp = detail && complaintPeople(detail.issue);
  const extraNames = [...new Set([...Object.keys(extension), ...Object.keys(activeExtras)])];
  return <RightDrawer open drawerKey="complaint" title={creating ? '登记客户投诉' : '客户投诉 · 8D 详情'}
    subtitle={detail ? detail.issue.issueCode : '仅填写客户代称，请勿录入个人联系方式'} onClose={onClose}>
    {!creating && !detail ? (error ? <p role="alert">{error}</p> : <p>正在加载投诉…</p>) : <>
      <form onSubmit={save} style={CONTAINER_STYLE}>
        {detail && <strong>{detail.issue.title}</strong>}
        <div style={grid}>
          <label style={fieldStyle}>产品线
            <RdSelect aria-label="产品线" disabled={disabled} value={fields.productLine}
              options={complaintLines.map(value => ({ value, label: value }))}
              onValueChange={value => change('productLine', value)} />
          </label>
          <label style={fieldStyle}>严重等级
            <RdSelect aria-label="严重等级" disabled={disabled} value={fields.severity}
              options={IPD_ISSUE_SEVERITIES.map(value => ({ value, label: IPD_ISSUE_SEVERITY_LABELS[value] }))}
              onValueChange={value => change('severity', value)} />
          </label>
          <label style={fieldStyle}>状态
            <RdSelect aria-label="投诉状态" disabled={disabled || creating} value={fields.status}
              options={statuses.map(value => ({ value, label: IPD_ISSUE_STATUS_LABELS[value as IpdIssueStatus] }))}
              onValueChange={value => change('status', value)} />
          </label>
          {followUp && <>
            <div style={fieldStyle}><strong>责任人</strong><span>{followUp.owner}</span></div>
            <div style={fieldStyle}><strong>协同人员</strong><span>{followUp.others.join('、') || '—'}</span></div>
          </>}
        </div>
        {(creating || (detail?.canEdit && !readOnly)) && <details open={creating || detail?.issue.followUpNames === undefined}>
          <summary>工作台成员设置</summary>
          <label style={fieldStyle}>责任人 ID
            <Input value={owner} disabled={disabled} onChange={e => setOwner(e.target.value)}
              placeholder="默认由我负责" inputMode="numeric" />
          </label>
          <div style={fieldStyle}>
            <strong>协同人员 ID</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {people.map(uid => <Button key={uid} type="button" variant="outline" size="sm"
                aria-label={'移除协同人员 ' + uid} disabled={disabled}
                onClick={() => setPeople(people.filter(item => item !== uid))}>
                成员 #{uid} {!disabled && <X size={14} />}
              </Button>)}
              {!people.length && <span>暂未添加</span>}
            </div>
            {!disabled && <div style={{ display: 'flex', gap: 8 }}>
              <Input aria-label="协同人员 ID" placeholder="输入工作台成员 ID" inputMode="numeric"
                value={candidate} onChange={e => setCandidate(e.target.value)} />
              <Button type="button" variant="outline" onClick={add}><Plus size={14} /> 添加</Button>
            </div>}
          </div>
        </details>}
        <datalist id={projectListId}>{projects.map(p =>
          <option key={p.projectId} value={p.projectId}>{p.projectName}</option>)}</datalist>
        {sections.map(([name, keys], index) => <React.Fragment key={name}>
          <strong>{name}</strong>
          <div style={grid}>
            {keys.map(key => {
              const long = ['reproSteps', 'containment', 'rootCause', 'escapeCause', 'correctiveAction',
                'implementation', 'validation', 'prevention', 'closure'].includes(key);
              const props = {
                'aria-label': complaintLabels[key], value: fields[key],
                disabled: disabled || (key === 'projectId' && !!projectId && creating),
                required: ['projectId', 'title', 'customerAlias'].includes(key),
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(key, e.target.value),
              };
              return <label key={key} style={{ ...fieldStyle, gridColumn: long || key === 'title' ? '1/-1' : undefined }}>
                {complaintLabels[key]}{props.required && ' *'}
                {long ? <Textarea rows={3} maxLength={4000} {...props} /> :
                  <Input list={key === 'projectId' ? projectListId : undefined} type={key.endsWith('On') ? 'date' : 'text'} {...props} />}
              </label>;
            })}
          </div>
          {index === 0 && extraNames.length > 0 && <>
            <strong>{fields.productLine}扩展信息</strong>
            <div style={grid}>
              {extraNames.map(key => <label key={key} style={fieldStyle}>{extension[key] || key}
                <Input disabled={disabled} maxLength={1000} value={extras[key] ?? ''}
                  onChange={e => setExtras({ ...extras, [key]: e.target.value })} />
              </label>)}
            </div>
          </>}
        </React.Fragment>)}
        {error && <p role="alert">{error}</p>}
        {(!readOnly && (creating || detail?.canEdit)) && <div style={{ display: 'flex', gap: 8 }}>
          {detail && onDelete && detail.issue.sourceSystem === 'native' && !detail.issue.syncedAt &&
            <DeleteRecordButton key={detail.issue.id} kind="问题" title={detail.issue.title} busy={busy} onDelete={async () => {
              setBusy(true);
              try { await onDelete(detail.issue); }
              catch (err) { setError(errorText(err, '删除问题失败')); }
              finally { setBusy(false); }
            }} />}
          <Button type="submit" disabled={busy || !fields.productLine}>{creating ? '提交投诉' : '保存 8D 进展'}</Button>
          {detail && !detail.issue.linkedEcrNo && detail.issue.status !== 'closed' &&
            <Button type="button" variant="outline" disabled={busy || JSON.stringify([fields, savedExtras, people, owner]) !==
              JSON.stringify([detail.fields, detail.customFields, detail.collaborators, detail.ownerUserId])}
              onClick={escalate}>转 ECR</Button>}
        </div>}
      </form>
      {detail && <EntityCommentThread entityType="issue" entityId={String(detail.issue.id)}
        entityTitle={detail.issue.title} projectId={detail.issue.projectId} readOnly={readOnly} />}
    </>}
  </RightDrawer>;
}

export function ComplaintRuleDrawer({ onClose }: { onClose: () => void }) {
  const [rule, setRule] = useState<ComplaintRule>();
  const [cards, setCards] = useState<ComplaintCard[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([complaintRequest<ComplaintRule>('complaintRule'),
      complaintRequest<{ cards: ComplaintCard[] }>('complaintScan', { dryRun: true })])
      .then(([settings, preview]) => {
        if (active) { setRule(settings); setCards(preview.cards); }
      }).catch(err => { if (active) setError(errorText(err, '无法读取规则')); });
    return () => { active = false; };
  }, []);
  async function save() {
    setBusy(true);
    try {
      await complaintRequest('complaintConfigure', rule);
      onClose();
    } catch (err) {
      setError(errorText(err, '规则保存失败'));
    } finally {
      setBusy(false);
    }
  }
  return <RightDrawer open drawerKey="complaint-rule" title="每日提醒规则" subtitle="北京时间周一至周五提醒未关闭的多维表及网页客诉" onClose={onClose}>
    <div style={CONTAINER_STYLE}>
      {error && <p role="alert">{error}</p>}
      {!rule && !error && <p>正在读取提醒规则…</p>}
      {rule && <>
        {(['enabled', 'dryRun', 'writeback'] as const).map(key => {
          const label = { enabled: '启用每日提醒', dryRun: '仅干跑，不发送', writeback: '允许宿主机写回多维表' }[key];
          return <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Checkbox aria-label={label} checked={rule[key]} onCheckedChange={v => setRule({ ...rule, [key]: v === true })} />
            {label}
          </label>;
        })}
        <label style={fieldStyle}>每日提醒时间（北京时间）
          <RdSelect aria-label="每日提醒时间" value={rule.hour}
            options={Array.from({ length: 24 }, (_, value) => ({ value, label: String(value).padStart(2, '0') + ':30' }))}
            onValueChange={v => setRule({ ...rule, hour: Number(v) })} />
        </label>
        <small>由宿主机定时扫描与发送。写回还需启用宿主环境开关。</small>
        <Button disabled={busy} onClick={save}>保存规则</Button>
        <strong>飞书提醒卡片预览 · {cards.length} 条</strong>
        {!cards.length && <p>暂无未关闭的客户投诉</p>}
        {cards.map(card => <article key={card.id} style={{ ...CARD_STYLE, padding: 16 }}>
          <strong>客户投诉 #{card.id} · {card.severity}</strong>
          <p>客户 {card.customer} 的投诉仍未关闭，请更新 8D 进展。</p>
          <Button onClick={() => window.location.assign(card.href)}>查看投诉详情</Button>
        </article>)}
      </>}
    </div>
  </RightDrawer>;
}
