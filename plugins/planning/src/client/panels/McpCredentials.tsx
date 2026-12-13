import React, { useState } from 'react';
import { Input, WorkbenchPageHeader } from '../ui/page';
import { Label, Alert, EmptyState, Badge, Button, Checkbox, AlertDialog, AlertDialogTrigger, AlertDialogContent, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel, Toaster, toast } from '@soundworkbench/workbench-kit';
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
  const toasterId = React.useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function change(operation: () => Promise<void>) {
    setBusy(true);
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
              <Label>服务地址 <Input readOnly value={window.location.origin + '/api/data/mcp'} onFocus={(event) => event.target.select()} /></Label>
              <Label>凭证名称 <Input value={label} maxLength={80} required onChange={(event) => setLabel(event.target.value)} /></Label>
            </div>
            <div className="plan-form-actions"><Button type="submit" disabled={busy || !label.trim() || !!issued || active.length >= 3}>签发新凭证</Button></div>
          </form>
          {issued && <section className="plan-issued-token">
            <p>令牌仅在本次签发后显示，请立即复制。</p>
            <Label>新令牌 <Input type="text" readOnly autoComplete="off" spellCheck={false} value={issued} onFocus={(event) => event.target.select()} /></Label>
            <Button variant="outline" onClick={async () => {
              try { await navigator.clipboard.writeText(issued); toast.success('已复制令牌', { toasterId }); }
              catch { toast.error('自动复制失败，请选中令牌后手动复制。', { toasterId }); }
            }}>复制令牌</Button>
            <Button variant="outline" onClick={() => { setIssued(''); }}>完成</Button>
          </section>}
        </Card>
        <Card title="个人凭证" actions={<Label className="plan-choice">
          <Checkbox aria-label="仅看有效凭证" checked={activeOnly} onCheckedChange={value => setActiveOnly(value === true)} />仅看有效凭证
        </Label>}>
          {visible.length ? <ul className="plan-mcp-list">{visible.map((item) => <li key={item.id}>
            <strong>{item.label || '未命名凭证'}</strong>
            <dl className="plan-fields">
              <dt>创建时间</dt><dd>{displayTime(item.created_at)}</dd>
              <dt>最后使用</dt><dd>{item.last_used_at ? displayTime(item.last_used_at) : '—'}</dd>
              <dt>撤销时间</dt><dd>{item.revoked_at ? displayTime(item.revoked_at) : '—'}</dd>
            </dl>
            {!item.revoked_at && <AlertDialog>
              <AlertDialogTrigger asChild><Button variant="outline" disabled={busy}>撤销</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogTitle>撤销个人凭证</AlertDialogTitle>
                <AlertDialogDescription>撤销后，使用此凭证的客户端将无法继续连接。</AlertDialogDescription>
                <AlertDialogFooter>
                  <AlertDialogCancel>取消</AlertDialogCancel>
                  <AlertDialogAction disabled={busy} onClick={() => void change(async () => {
                    await api('revokeMcpCredential', { id: item.id });
                    setIssued('');
                    toast.success('凭证已撤销', { toasterId });
                  })}>确认撤销</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </li>)}</ul> : <EmptyState title={activeOnly ? '暂无有效凭证。' : '暂无个人凭证。'} />}
        </Card>
      </>;
    }}</DataState>
    <Toaster id={toasterId} />
    {error && <Alert variant="destructive">{error}</Alert>}
  </>;
}
