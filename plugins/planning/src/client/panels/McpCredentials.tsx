import React, { useState } from 'react';
import { Checkbox, Input, WorkbenchPageHeader } from '../ui/page';
import { Badge, Button } from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import { useData, DataState, usePlanningApi, errorMessage } from '../api';
import { planningPath } from '../../shared/workbench';
const displayTime = (value: string) => new Date(value).toLocaleString('zh-CN');

export function McpCredentials() {
  const [activeOnly, setActiveOnly] = useState(false);
  const credentials = useData('mcpCredentials', undefined);
  const api = usePlanningApi();
  const [label, setLabel] = useState('');
  const [issued, setIssued] = useState('');
  const [revoke, setRevoke] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function change(operation: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    setError('');
    try { await operation(); credentials.reload(); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <>
    <WorkbenchPageHeader title="MCP 凭证管理" description="签发和撤销当前账号的个人凭证，最多同时保留 3 个有效凭证。"
      actions={<a href={planningPath}>返回年度计划</a>} />
    <DataState load={credentials}>{(items) => {
      const active = items.filter(({ revoked_at }) => !revoked_at);
      const visible = activeOnly ? active : items;
      return <>
        <Card title="接入 MCP" actions={<Badge variant="outline">有效凭证 {active.length} / 3</Badge>}>
          <p className="plan-muted">在支持 Streamable HTTP 的客户端中添加服务地址，在 Authorization 请求头填写 Bearer 和你的令牌。</p>
          <form onSubmit={(event) => {
            event.preventDefault();
            if (busy || issued || !label.trim() || active.length >= 3) return;
            void change(async () => {
              const result = await api('issueMcpCredential', { label: label.trim() });
              setLabel('');
              setIssued(result.token);
            });
          }}>
            <div className="plan-form-grid">
              <label>服务地址 <Input readOnly value={window.location.origin + '/api/data/mcp'} onFocus={(event) => event.target.select()} /></label>
              <label>凭证名称 <Input value={label} maxLength={80} required onChange={(event) => setLabel(event.target.value)} /></label>
            </div>
            <div className="plan-form-actions"><Button type="submit" disabled={busy || !label.trim() || !!issued || active.length >= 3}>签发新凭证</Button></div>
          </form>
          {issued && <section className="plan-issued-token">
            <p>令牌仅在本次签发后显示，请立即复制。</p>
            <label>新令牌 <Input type="text" readOnly autoComplete="off" spellCheck={false} value={issued} onFocus={(event) => event.target.select()} /></label>
            <Button variant="outline" onClick={async () => {
              try { await navigator.clipboard.writeText(issued); setNotice('已复制令牌'); }
              catch { setNotice('自动复制失败，请选中令牌后手动复制。'); }
            }}>复制令牌</Button>
            <Button variant="outline" onClick={() => { setIssued(''); setNotice(''); }}>完成</Button>
          </section>}
        </Card>
        <Card title="个人凭证" actions={<Checkbox label="仅看有效凭证" checked={activeOnly} onChange={setActiveOnly} />}>
          {visible.length ? <ul className="plan-mcp-list">{visible.map((item) => <li key={item.id}>
            <strong>{item.label || '未命名凭证'}</strong>
            <dl className="plan-fields">
              <dt>创建时间</dt><dd>{displayTime(item.created_at)}</dd>
              <dt>最后使用</dt><dd>{item.last_used_at ? displayTime(item.last_used_at) : '—'}</dd>
              <dt>撤销时间</dt><dd>{item.revoked_at ? displayTime(item.revoked_at) : '—'}</dd>
            </dl>
            {!item.revoked_at && (revoke === item.id ? <div className="plan-controls">
              <Button variant="outline" disabled={busy} onClick={() => setRevoke('')}>取消</Button>
              <Button disabled={busy} onClick={() => void change(async () => {
                await api('revokeMcpCredential', { id: item.id });
                setRevoke('');
                setIssued('');
                setNotice('凭证已撤销');
              })}>确认撤销</Button>
            </div> : <Button variant="outline" disabled={busy} onClick={() => setRevoke(item.id)}>撤销</Button>)}
          </li>)}</ul> : <p className="plan-message" role="status" data-state="empty">{activeOnly ? '暂无有效凭证。' : '暂无个人凭证。'}</p>}
        </Card>
      </>;
    }}</DataState>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
