import React, { useEffect, useState } from 'react';
import { Button, Checkbox, DetailDrawer, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../../api/feedback';
import { RdSelect } from '../../ui/RdSelect';
import { createStandupActionApi } from './standupApi';
import {
  STANDUP_TASK_PRIORITIES,
  STANDUP_TASK_PRIORITY_LABELS,
  type StandupProjectCardData,
  type StandupTaskPriority,
} from './standupTypes';

export interface StandupQuickTaskDrawerProps {
  open: boolean;
  projects: StandupProjectCardData[];
  defaultProjectId?: string;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}

const PHASE_OPTIONS = ['概念', '计划', '开发', '验证', '发布', '生命周期'].map(v => ({ value: v, label: v }));

export function StandupQuickTaskDrawer({
  open,
  projects,
  defaultProjectId,
  onClose,
  onCreated,
}: StandupQuickTaskDrawerProps) {
  const [projectId, setProjectId] = useState(defaultProjectId ?? projects[0]?.projectId ?? '');
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState('开发');
  const [priority, setPriority] = useState<StandupTaskPriority>('P1');
  const [assigneeName, setAssigneeName] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [description, setDescription] = useState('');
  const [isMustTalk, setIsMustTalk] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setProjectId(defaultProjectId || projects[0]?.projectId || '');
    setTitle('');
    setPhase('开发');
    setPriority('P1');
    setAssigneeName('');
    setPlannedEnd('');
    setDescription('');
    setIsMustTalk(true);
    setError('');
    setBusy(false);
  }, [open, defaultProjectId, projects]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const trimmedTitle = title.trim();
    if (!projectId) {
      setError('请选择所属项目');
      return;
    }
    if (!trimmedTitle) {
      setError('请输入行动项标题');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await createStandupActionApi({
        projectId,
        title: trimmedTitle,
        phase,
        priority,
        taskType: 'dev',
        assigneeName: assigneeName.trim() || undefined,
        plannedEnd: plannedEnd.trim() || null,
        description: description.trim() || null,
        isMustTalk,
      });
      await onCreated();
      onClose();
    } catch (err) {
      setError(errorText(err, '创建早会行动项失败，请重试'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DetailDrawer
      open={open}
      onOpenChange={next => { if (!next) onClose(); }}
      title="记早会行动项"
      description="快速创建项目研发任务并同步至产线早会"
      busy={busy}
    >
      <form style={{ display: 'flex', flexDirection: 'column', gap: 14 }} onSubmit={handleSubmit}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>所属项目</span>
          <RdSelect
            aria-label="所属项目"
            disabled={busy || projects.length === 0}
            value={projectId}
            onValueChange={setProjectId}
            options={projects.map(p => ({ value: p.projectId, label: p.projectName }))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>行动项标题</span>
          <Input
            aria-label="行动项标题"
            disabled={busy}
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="例如：今天下午完成电源板复测并给出结论"
          />
        </label>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>优先级</span>
            <RdSelect
              aria-label="优先级"
              disabled={busy}
              value={priority}
              onValueChange={v => setPriority(v as StandupTaskPriority)}
              options={STANDUP_TASK_PRIORITIES.map(v => ({ value: v, label: STANDUP_TASK_PRIORITY_LABELS[v] }))}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>所属阶段</span>
            <RdSelect
              aria-label="所属阶段"
              disabled={busy}
              value={phase}
              onValueChange={setPhase}
              options={PHASE_OPTIONS}
            />
          </label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>责任人</span>
            <Input
              aria-label="行动项责任人"
              disabled={busy}
              value={assigneeName}
              onChange={e => setAssigneeName(e.target.value)}
              placeholder="留空则默认待分配"
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
            <span>计划完成日</span>
            <Input
              aria-label="计划完成日"
              type="date"
              disabled={busy}
              value={plannedEnd}
              onChange={e => setPlannedEnd(e.target.value)}
            />
          </label>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>补充说明</span>
          <Textarea
            aria-label="补充说明"
            rows={3}
            disabled={busy}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="可选，记录验收标准或关联背景"
          />
        </label>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
          <Checkbox
            aria-label="默认标为今日必聊"
            checked={isMustTalk}
            disabled={busy}
            onCheckedChange={checked => setIsMustTalk(checked === true)}
          />
          <span>默认标为今日必聊</span>
        </label>

        {error && <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--destructive)' }}>{error}</p>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={busy || projects.length === 0}>
            {busy ? '创建中…' : '创建行动项'}
          </Button>
        </div>
      </form>
    </DetailDrawer>
  );
}
