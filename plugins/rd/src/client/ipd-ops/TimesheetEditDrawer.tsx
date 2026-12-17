import React, { useState } from 'react';
import {
  IPD_TIMESHEET_CATEGORIES, IPD_TIMESHEET_CATEGORY_LABELS,
  IPD_TIMESHEET_WORK_TYPES, IPD_TIMESHEET_WORK_TYPE_LABELS,
  type IpdTimesheetCategory, type IpdTimesheetRecord, type IpdTimesheetWorkType,
} from '../../shared/ipd-ops';
import { errorText } from '../api/feedback';
import { Button, Input, Select } from '../ui/timesheetControls';
import { RightDrawer } from './sharedStyles';
import { updateIpdTimesheetApi } from './ipdOpsApi';
import type { ProjectOption } from './TimesheetView';

export function TimesheetEditDrawer({ row, projects, fixed, onSaved, onClose }: {
  row: IpdTimesheetRecord;
  projects: ProjectOption[];
  fixed: boolean;
  onSaved: (item: IpdTimesheetRecord) => void;
  onClose: () => void;
}) {
  const [projectId, setProject] = useState(row.projectId);
  const [entryDate, setDate] = useState(row.entryDate);
  const [hours, setHours] = useState(String(row.hours));
  const [workType, setType] = useState(row.workType);
  const [category, setCategory] = useState(row.category);
  const [summary, setSummary] = useState(row.summary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const project = projects.find(item => item.projectId === projectId);
      onSaved(await updateIpdTimesheetApi(row.id, {
        lockVersion: row.lockVersion, entryDate, hours: Number(hours), workType, category, summary,
        ...(project && projectId !== row.projectId && {
          projectId, projectName: project.projectName, taskId: null, taskCode: null,
        }),
      }));
    } catch (err) {
      setError(errorText(err, '更新工时失败'));
      setBusy(false);
    }
  };
  return <RightDrawer open title="编辑工时" drawerKey="timesheet-edit" onClose={() => !busy && onClose()}>
    <form className="grid gap-4" onSubmit={save}>
      {error && <div role="alert">{error}</div>}
      <Input label="发生日期" type="date" required value={entryDate} onChange={e => setDate(e.target.value)} />
      <Select label="关联项目" value={projectId} disabled={fixed} onValueChange={setProject}
        options={projects.map(p => ({ value: p.projectId, label: p.projectName }))} />
      <Input label="实际工时 (h)" type="number" required min={0.5} max={24 - row.transitHours}
        step={0.01} value={hours} onChange={e => setHours(e.target.value)} />
      <Select label="工作类型" value={workType} onValueChange={v => setType(v as IpdTimesheetWorkType)}
        options={IPD_TIMESHEET_WORK_TYPES.map(value => ({ value, label: IPD_TIMESHEET_WORK_TYPE_LABELS[value] }))} />
      <Select label="工时类别" value={category} onValueChange={v => setCategory(v as IpdTimesheetCategory)}
        options={IPD_TIMESHEET_CATEGORIES.map(value => ({ value, label: IPD_TIMESHEET_CATEGORY_LABELS[value] }))} />
      <Input label="工作内容摘要" required maxLength={600} value={summary} onChange={e => setSummary(e.target.value)} />
      <Button type="submit" loading={busy}>保存工时</Button>
    </form>
  </RightDrawer>;
}
