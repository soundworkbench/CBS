import { DeleteProject } from './DeleteProject';
import { projectLineNames } from '../../shared/product-lines';
import { useDictionary, usePlatformLines } from '../admin-config/runtime';
import React, { useEffect, useMemo, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { normalizeProjectStage, getProjectStagesForTemplate } from '../../shared/projectStages';
import type { RdProject, RoadmapItem } from '../../shared/types';
import {
  IPD_PROJECT_CATEGORIES,
  IPD_PROJECT_LEVELS,
  type IpdProjectCategory,
  type IpdProjectGrade,
  type IpdProjectLevel,
} from '../ipd/ipdClientTypes';
import { updateIpdProject, type IpdProjectDetailResponse } from '../ipd/ipdEngineApi';
import { ProjectManagerCombobox } from '../ipd/ProjectManagerCombobox';
import { Input, Sheet, SheetContent, SheetDescription, SheetTitle } from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';

const PROJECT_STATUS_OPTIONS: Array<{ value: 'open' | 'done' | 'archived'; label: string }> = [
  { value: 'open', label: '进行中' },
  { value: 'done', label: '已完成' },
  { value: 'archived', label: '已归档' },
];

const PROJECT_GRADE_OPTIONS: Array<{ value: IpdProjectGrade; label: string }> = [
  { value: 'S', label: 'S 级（全新平台/重点）' },
  { value: 'A', label: 'A 级（标准整机）' },
  { value: 'B', label: 'B 级（衍生/快迭代）' },
];

export function ProjectEditDrawer({
  open,
  project,
  roadmapItem,
  ipdDetail,
  fallbackMembers,
  onClose,
  onReloadLatest,
  onSaved, onDeleted,
}: {
  open: boolean;
  project: RdProject;
  roadmapItem?: RoadmapItem;
  ipdDetail: IpdProjectDetailResponse | null;
  fallbackMembers?: readonly string[];
  onClose: () => void;
  onReloadLatest: () => Promise<void>;
  onDeleted?: () => Promise<void>;
  onSaved: () => Promise<void>;
}) {
  const isNative = project.source === 'native';
  const currentLockVersion =
    project.lockVersion ?? roadmapItem?.lockVersion ?? ipdDetail?.project.lockVersion ?? 1;
  const initialStatus: 'open' | 'done' | 'archived' =
    project.status ?? ipdDetail?.project.status ?? (project.fin ? 'done' : 'open');

  const manualRelease = project.releaseSource === 'manual' || (isNative && !project.releaseSource);
  const initialRel = manualRelease ? project.rel ?? '' : '';
  const initialPvt = project.pvt ?? roadmapItem?.pvt ?? ipdDetail?.project.pvtDate ?? '';
  const initialMembers = (project.projectMembers ?? ipdDetail?.project.projectMembers ?? []).join('、');
  const [members, setMembers] = useState(initialMembers);
  const initialLpdt = project.lpdtRoleCode ?? ipdDetail?.project.lpdtRoleCode ?? '';
  const initialProdCode =
    project.planningProductCode ?? ipdDetail?.project.planningProductCode ?? '';
  const initialGrade: IpdProjectGrade = project.grade ?? ipdDetail?.project.grade ?? 'A';
  const initialTier: IpdProjectLevel = project.lv === '公司级' ? '公司级' : '部门级';
  const initialCategory: IpdProjectCategory =
    project.category ??
    ipdDetail?.project.projectCategory ??
    (project.fin || initialStatus === 'done' || initialStatus === 'archived' ? '已结项' : '进行中');

  const [name, setName] = useState(project.n);
  const [lineName, setLineName] = useState(project.ln);
  const [stage, setStage] = useState<string>(normalizeProjectStage(project.st, '', '', project.templateKey).shortLabel);
  const [status, setStatus] = useState<'open' | 'done' | 'archived'>(initialStatus);
  const [plannedReleaseDate, setPlannedReleaseDate] = useState(initialRel);
  const [pvtDate, setPvtDate] = useState(initialPvt);
  const [lpdtRoleCode, setLpdtRoleCode] = useState(initialLpdt);
  const [planningProductCode, setPlanningProductCode] = useState(initialProdCode);
  const [grade, setGrade] = useState<IpdProjectGrade>(initialGrade);
  const [projectTier, setProjectTier] = useState<IpdProjectLevel>(initialTier);
  const categories = useDictionary('project_category');
  const [projectCategory, setProjectCategory] = useState<IpdProjectCategory>(initialCategory);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isConflict, setIsConflict] = useState(false);

  const platformLines = usePlatformLines();
  const productLineOptions = useMemo(() => {
    const names = projectLineNames(platformLines);
    const base = names.map((line) => ({ value: line, label: line }));
    const legacy = project.ln?.trim();
    if (legacy && !names.includes(legacy)) {
      return [{ value: legacy, label: `${legacy}（历史值）` }, ...base];
    }
    return base;
  }, [project.ln, platformLines]);

  useEffect(() => {
    if (!open) return;
    setName(project.n);
    setLineName(project.ln);
    setStage(normalizeProjectStage(project.st, '', '', project.templateKey).shortLabel);
    setStatus(initialStatus);
    setPlannedReleaseDate(initialRel);
    setPvtDate(initialPvt);
    setMembers(initialMembers);
    setLpdtRoleCode(initialLpdt);
    setPlanningProductCode(initialProdCode);
    setGrade(initialGrade);
    setProjectTier(initialTier);
    setProjectCategory(initialCategory);
    setErrorMsg(null);
    setIsConflict(false);
  }, [
    open,
    project.n,
    project.ln,
    project.st,
    initialStatus,
    initialRel,
    initialPvt,
    initialMembers,
    initialLpdt,
    initialProdCode,
    initialGrade,
    initialTier,
    initialCategory,
  ]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const payload: Parameters<typeof updateIpdProject>[0] = {
      projectId: project.id,
      expectedLockVersion: currentLockVersion,
    };
    const nextName = name.trim();
    const nextLine = lineName.trim();
    const nextRel = plannedReleaseDate.trim() || null;
    const nextPvt = pvtDate.trim() || null;
    const nextLpdt = lpdtRoleCode.trim() || null;
    const nextProdCode = planningProductCode.trim() || null;

    if (nextName && nextName !== project.n) payload.name = nextName;
    if (nextLine && nextLine !== project.ln) payload.lineName = nextLine;
    if (stage !== (normalizeProjectStage(project.st, '', '', project.templateKey).shortLabel)) payload.stage = stage;
    if (status !== initialStatus) payload.status = status;
    if (nextRel !== (initialRel || null)) payload.plannedReleaseDate = nextRel;
    if (nextPvt !== (initialPvt || null)) payload.pvtDate = nextPvt;
    const names = [...new Set(members.split(/[、，,;；]/).map(name => name.trim()).filter(Boolean))];
    if (names.join('、') !== initialMembers) payload.projectMembers = names;
    if (nextLpdt !== (initialLpdt || null)) payload.lpdtRoleCode = nextLpdt;
    if (nextProdCode !== (initialProdCode || null)) payload.planningProductCode = nextProdCode;
    if (grade !== initialGrade) payload.grade = grade;
    if (projectTier !== initialTier) payload.isKeyProject = projectTier === '公司级';
    if (projectCategory !== initialCategory) payload.projectCategory = projectCategory;

    if (Object.keys(payload).length <= 2) {
      setErrorMsg('未检测到任何字段变更');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    setIsConflict(false);
    try {
      await updateIpdProject(payload);
      await onSaved();
    } catch (err: any) {
      setErrorMsg(errorText(err, '保存项目信息失败'));
      setIsConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <SheetContent
        side="right"
        className="rd-pd-node-sheet"
        data-project-edit-drawer="true"
        style={{
          width: 'min(520px, 94vw)',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxSizing: 'border-box',
        }}
      >
        <div
          data-project-edit-header="true"
          style={{
            padding: '20px 48px 16px 24px',
            borderBottom: '1px solid var(--border)',
            flexShrink: 0,
          }}
        >
          <SheetTitle>编辑项目 · {project.id}</SheetTitle>
          <SheetDescription style={{ marginTop: 4 }}>
            乐观锁版本 v{currentLockVersion}
            {!isNative && project.localEditedFields?.length
              ? ` · 已本地保留 ${project.localEditedFields.length} 项字段`
              : ''}
          </SheetDescription>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}
        >
          <div
            data-project-edit-body="true"
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '20px 24px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            {!isNative && (
              <div
                data-meegle-sync-hint="project"
                style={{
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius)',
                  background: 'var(--muted)',
                  color: 'var(--muted-foreground)',
                  fontSize: 12,
                  lineHeight: 1.5,
                }}
              >
                来自飞书项目同步：本地修改字段将在后续增量或全量同步时自动保留，不被覆盖。
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                data-project-edit-error="true"
                style={{
                  padding: '8px 10px',
                  borderRadius: 'var(--radius)',
                  border: '1px solid var(--destructive)',
                  color: 'var(--destructive)',
                  fontSize: 12.5,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span>{errorMsg}</span>
                {isConflict && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-action="reload-latest-project"
                    onClick={() => void onReloadLatest()}
                  >
                    刷新最新
                  </Button>
                )}
              </div>
            )}

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目名称</span>
              <Input
                aria-label="项目名称"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={160}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>IPD 阶段</span>
                <RdSelect
                  aria-label="IPD 阶段"
                  value={stage}
                  onValueChange={setStage}
                  options={getProjectStagesForTemplate(project.templateKey).map(({ shortLabel, label }) => ({ value: shortLabel, label }))}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目状态</span>
                <RdSelect
                  aria-label="项目状态"
                  value={status}
                  onValueChange={(v) => setStatus(v as 'open' | 'done' | 'archived')}
                  options={PROJECT_STATUS_OPTIONS}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>产品线</span>
                <RdSelect
                  aria-label="产品线"
                  value={lineName}
                  onValueChange={setLineName}
                  options={productLineOptions}
                />
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目经理</span>
                <ProjectManagerCombobox
                  aria-label="项目经理"
                  value={lpdtRoleCode}
                  onChange={setLpdtRoleCode}
                  fallbackMembers={fallbackMembers}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目等级</span>
                <RdSelect
                  aria-label="项目等级"
                  value={projectTier}
                  onValueChange={(v) => setProjectTier(v as IpdProjectLevel)}
                  options={IPD_PROJECT_LEVELS.map((lv) => ({ value: lv, label: lv }))}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目类别</span>
                <RdSelect
                  aria-label="项目类别"
                  value={projectCategory}
                  onValueChange={(v) => setProjectCategory(v as IpdProjectCategory)}
                  options={categories.choices(IPD_PROJECT_CATEGORIES.map(value => ({ value, label: value })), initialCategory)}
                />
              </label>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>项目成员</span>
              <Input aria-label="项目成员" value={members} onChange={e => setMembers(e.target.value)}
                placeholder="填写显示名，多人用顿号分隔" />
              <small>成员可访问本项目及关联数据。负责人和协作者也会自动获得项目访问权。</small>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>计划发布日</span>
                <Input
                  type="date"
                  aria-label="计划发布日"
                  value={plannedReleaseDate}
                  onChange={(e) => setPlannedReleaseDate(e.target.value)}
                />
                <small>{initialRel ? '清空后跟随发布评审排期' : `自动排期 · ${project.rel || '待排期'}，填写后优先使用手动日期`}</small>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>PVT 试产日</span>
                <Input
                  type="date"
                  aria-label="PVT 试产日"
                  value={pvtDate}
                  onChange={(e) => setPvtDate(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>流程裁剪等级</span>
                <RdSelect
                  aria-label="流程裁剪等级"
                  value={grade}
                  onValueChange={(v) => setGrade(v as IpdProjectGrade)}
                  options={PROJECT_GRADE_OPTIONS}
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>规划产品编码</span>
                <Input
                  aria-label="规划产品编码"
                  value={planningProductCode}
                  onChange={(e) => setPlanningProductCode(e.target.value)}
                  placeholder="例如：PRD-001"
                  maxLength={120}
                />
              </label>
            </div>
          </div>

          <div
            data-project-edit-footer="true"
            style={{
              padding: '16px 24px 20px',
              borderTop: '1px solid var(--border)',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 8,
              flexShrink: 0,
              background: 'var(--card)',
            }}
          >
            {open && isNative && onDeleted && <DeleteProject key={project.id} projectId={project.id}
              name={project.n} lockVersion={currentLockVersion} disabled={saving} onDeleted={onDeleted} />}
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button type="submit" data-project-edit-submit="true" disabled={saving}>
              {saving ? '保存中…' : '保存变更'}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
