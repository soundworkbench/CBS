import React, { useEffect, useRef, useState } from 'react';
import { MessageSquarePlus, Plus, X } from 'lucide-react';
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import {
  Badge, Button, Textarea, WorkbenchEmpty, WorkbenchError, WorkbenchLoading, WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { FEEDBACK_CATEGORIES, type FeedbackItem } from '../shared/feedback';
import type { WorkbenchDomain } from '../shared/registration';
import { collectFeedbackContext } from './feedback-diagnostics';
import { formatDateTime, shellFallbackFetch } from './shell-fetch';

type Props = {
  currentDomain: WorkbenchDomain; theme: string; chinese: boolean;
  close: () => void; trigger: React.RefObject<HTMLButtonElement>;
};
type Shot = { key: number; name: string; preview?: string; id?: string };
const formats = ['image/png', 'image/jpeg', 'image/webp'];
const categories = {
  bug: ['功能缺陷', 'Bug'], suggestion: ['体验建议', 'Suggestion'], data_issue: ['数据异常', 'Data issue'],
};
const statuses = {
  open: ['待处理', 'Pending'], in_progress: ['处理中', 'In progress'],
  resolved: ['已解决', 'Resolved'], closed: ['已关闭', 'Closed'],
};

function MyFeedback({ chinese }: { chinese: boolean }) {
  const lang = chinese ? 0 : 1;
  const [items, setItems] = useState<FeedbackItem[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setItems(undefined);
    shellFallbackFetch<{ items: FeedbackItem[] }>('feedbackListMine', 'GET', { limit: 20 }, signal)
      .then(data => {
        if (!signal.aborted) setItems([...data.items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)));
      })
      .catch(() => { if (!signal.aborted) setItems(null); });
    return () => controller.abort();
  }, [attempt]);

  if (items === undefined) return <WorkbenchLoading message={chinese ? '正在加载反馈…' : 'Loading feedback…'} />;
  if (!items) return <WorkbenchError message={chinese ? '加载反馈失败' : 'Could not load feedback'}
    retryLabel={chinese ? '重试' : 'Retry'} onRetry={() => setAttempt(attempt + 1)} />;
  if (!items.length) return <WorkbenchEmpty message={chinese ? '暂无反馈' : 'No feedback yet'} />;
  return <div className="sw-mcp-section">
    {items.map(item => <article key={item.id} className="sw-feedback-item">
      <div className="sw-mcp-ttl-group">
        <strong>{item.code}</strong>
        <span>{categories[item.category][lang]}</span>
        <Badge variant={item.status === 'in_progress' ? 'default' : 'secondary'}>{statuses[item.status][lang]}</Badge>
        <time className="sw-mcp-label" dateTime={item.createdAt}>{formatDateTime(item.createdAt, chinese, '—')}</time>
      </div>
      <p>{item.description}</p>
      {item.resolutionNote && <p className="sw-feedback-reply">
        <strong>{chinese ? '管理员回复' : 'Admin reply'}</strong> {item.resolutionNote}
      </p>}
    </article>)}
  </div>;
}

function readImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function newDraftId() {
  return 'draft-' + (crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'));
}

export function FeedbackDialog({ currentDomain, theme, chinese, close, trigger }: Props) {
  const lang = chinese ? 0 : 1;
  const title = chinese ? '问题反馈' : 'Feedback';
  const submitLabel = chinese ? '提交反馈' : 'Submit feedback';
  const mine = chinese ? '我的反馈' : 'My feedback';
  const add = chinese ? '添加截图' : 'Add screenshots';
  const limits = chinese ? '最多 3 张 PNG、JPEG 或 WebP，每张不超过 5 MB' : 'Up to 3 PNG, JPEG or WebP files, 5 MB each';
  const [tab, setTab] = useState<'submit' | 'mine'>('submit');
  const [category, setCategory] = useState<FeedbackItem['category']>('bug');
  const [description, setDescription] = useState('');
  const [draftId, setDraftId] = useState(newDraftId);
  const [shots, setShots] = useState<Shot[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const uploads = useRef(new Map<number, AbortController>());
  useEffect(() => {
    const active = uploads.current;
    return () => active.forEach(controller => controller.abort());
  }, []);
  const uploading = shots.some(shot => !shot.id);
  const disabled = uploading || saving || !description.trim();

  function remove(key: number) {
    uploads.current.get(key)?.abort();
    setShots(prev => prev.filter(shot => shot.key !== key));
  }

  async function upload(file: File) {
    const key = ++sequence.current;
    const controller = new AbortController();
    uploads.current.set(key, controller);
    const { signal } = controller;
    const filename = file.name || 'screenshot.' + file.type.slice(6);
    const update = (change: Partial<Shot>) =>
      setShots(prev => prev.map(shot => shot.key === key ? { ...shot, ...change } : shot));
    setShots(prev => [...prev, { key, name: filename }]);
    try {
      const preview = await readImage(file);
      if (signal.aborted) return;
      update({ preview });
      const { id } = await shellFallbackFetch<{ id: string }>('attachmentsRegister', 'POST', {
        domain: 'feedback', entityType: 'feedback_item', entityId: draftId, filename,
        mimeType: file.type, contentBase64: preview.slice(preview.indexOf(',') + 1), visibility: 'domain',
      }, signal);
      if (!id) throw new Error();
      if (!signal.aborted) update({ id });
    } catch {
      if (!signal.aborted) {
        remove(key);
        setError(chinese ? '截图上传失败，请重新添加' : 'Upload failed. Add the screenshot again.');
      }
    } finally {
      uploads.current.delete(key);
    }
  }

  function attach(files: File[]) {
    if (saving || confirm || !files.length) return;
    if (shots.length + files.length > 3 || files.some(file =>
      !formats.includes(file.type) || !file.size || file.size > 5 * 1024 * 1024)) {
      setError(limits);
      return;
    }
    setError('');
    files.forEach(file => void upload(file));
  }

  async function submit() {
    if (disabled || confirm) return;
    setSaving(true);
    setError('');
    try {
      const result = await shellFallbackFetch<FeedbackItem>('feedbackCreate', 'POST', {
        domainId: currentDomain.id, category, description: description.trim(),
        context: collectFeedbackContext(currentDomain, theme), attachmentIds: shots.map(shot => shot.id),
      });
      if (!result.code) throw new Error();
      setCode(result.code);
      setDescription('');
      setShots([]);
      setCategory('bug');
      setDraftId(newDraftId());
    } catch {
      setError(chinese ? '提交失败，请重试' : 'Could not submit feedback. Please retry.');
    } finally {
      setSaving(false);
    }
  }

  function changeTab(next: typeof tab) {
    setTab(next);
    setCode('');
  }

  return <Dialog open onOpenChange={open => {
    if (open || saving) return;
    if (shots.length || description.trim() || category !== 'bug') setConfirm(true);
    else close();
  }}>
    <DialogContent className="sw-mcp-dialog sw-feedback-dialog" showCloseButton={false} aria-describedby={undefined}
      onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      <DialogHeader className="sw-mcp-header">
        <div className="sw-mcp-title-row">
          <MessageSquarePlus size={18} aria-hidden />
          <DialogTitle>{title}</DialogTitle>
        </div>
      </DialogHeader>
      <DialogClose className="sw-modal-close" aria-label={chinese ? '关闭' : 'Close'} disabled={saving}>
        <X size={16} aria-hidden />
      </DialogClose>
      <WorkbenchTabs label={title} items={[{ key: 'submit', label: submitLabel }, { key: 'mine', label: mine }]}
        value={tab} onChange={changeTab} disabled={saving || confirm} />
      {confirm ? <div className="sw-mcp-section">
        <strong role="alert">{chinese ? '有未提交的反馈，放弃草稿吗？' : 'Discard your unsent feedback?'}</strong>
        <div className="sw-mcp-ttl-group">
          <Button autoFocus onClick={() => setConfirm(false)}>{chinese ? '继续编辑' : 'Keep editing'}</Button>
          <Button variant="outline" onClick={close}>{chinese ? '放弃草稿' : 'Discard draft'}</Button>
        </div>
      </div> : <div className="sw-mcp-body">
        {tab === 'mine' ? <MyFeedback chinese={chinese} /> : code ? <div className="sw-mcp-field-row">
          <strong role="status">{chinese ? '反馈已提交' : 'Feedback submitted'} · {code}</strong>
          <Button onClick={() => changeTab('mine')}>{chinese ? '查看我的反馈' : 'View my feedback'}</Button>
        </div> : <div className="sw-mcp-section" onPaste={event => {
          const data = event.clipboardData;
          const files = data.files?.length ? Array.from(data.files) :
            Array.from(data.items ?? []).flatMap(item => item.kind === 'file' ? item.getAsFile() ?? [] : []);
          if (files.length) {
            event.preventDefault();
            attach(files);
          }
        }}>
          <div className="sw-mcp-ttl-group" role="group" aria-label={chinese ? '反馈类型' : 'Category'}>
            {FEEDBACK_CATEGORIES.map(key => <Button key={key} size="sm" aria-pressed={category === key}
              variant={category === key ? 'default' : 'outline'} disabled={saving} onClick={() => setCategory(key)}>
              {categories[key][lang]}
            </Button>)}
          </div>
          <Textarea rows={5} maxLength={4000} disabled={saving} value={description}
            aria-label={chinese ? '反馈描述' : 'Description'} aria-keyshortcuts="Control+Enter Meta+Enter"
            placeholder={chinese ? '描述遇到的问题或建议，可直接粘贴截图' : 'Describe your issue or suggestion. Paste screenshots here.'}
            onChange={event => setDescription(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submit();
              }
            }} />
          <div className="sw-mcp-ttl-group">
            <input hidden type="file" ref={picker} multiple accept={formats.join(',')} aria-label={add}
              onChange={event => { attach(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
            <Button size="sm" variant="outline" disabled={saving || shots.length === 3} onClick={() => picker.current?.click()}>
              <Plus size={14} aria-hidden />{add}
            </Button>
            <span className="sw-mcp-label">{limits}</span>
          </div>
          {!!shots.length && <div className="sw-mcp-ttl-group">
            {shots.map(shot => <div key={shot.key} className="sw-feedback-shot">
              {shot.preview && <img src={shot.preview} alt={shot.name} />}
              <button type="button" disabled={saving} aria-label={(chinese ? '移除 ' : 'Remove ') + shot.name}
                onClick={() => { remove(shot.key); setError(''); }}><X size={14} aria-hidden /></button>
            </div>)}
          </div>}
          {error && <div role="alert" className="sw-mcp-inline-error">{error}</div>}
          <div className="sw-mcp-field-row">
            <span className="sw-mcp-label truncate">
              {chinese ? '已自动附带：' : 'Included automatically — '}{currentDomain.displayTitle || currentDomain.shortName}
              {chinese ? ' · 当前页面与诊断信息' : ' · Current page and diagnostics'}
            </span>
            <Button disabled={disabled} onClick={() => void submit()}>
              {saving ? (chinese ? '提交中…' : 'Submitting…') : uploading ? (chinese ? '上传中…' : 'Uploading…') : submitLabel}
            </Button>
          </div>
        </div>}
      </div>}
    </DialogContent>
  </Dialog>;
}
