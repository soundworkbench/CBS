import React, { useEffect, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import type { TestSuiteRecord } from './testMgmtApi';

export interface TestCaseBatchMoveDialogProps {
  open: boolean;
  count: number;
  suites: TestSuiteRecord[];
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (targetSuiteId: number | string | null) => Promise<void> | void;
}

export function TestCaseBatchMoveDialog({
  open,
  count,
  suites,
  busy,
  onOpenChange,
  onConfirm,
}: TestCaseBatchMoveDialogProps) {
  const [targetSuiteId, setTargetSuiteId] = useState<string>('');

  useEffect(() => {
    if (open) setTargetSuiteId('');
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent data-batch-move-dialog="true">
        <DialogHeader>
          <DialogTitle>批量移动目录</DialogTitle>
          <DialogDescription>
            将已选中的 {count} 条测试用例移动到指定目录或设为未分组
          </DialogDescription>
        </DialogHeader>

        <div className="rd-tm-field">
          <label className="rd-tm-field-label" htmlFor="tm-batch-move-suite">
            目标目录
          </label>
          <RdSelect
            id="tm-batch-move-suite"
            aria-label="选择目标目录"
            value={targetSuiteId}
            onValueChange={setTargetSuiteId}
            options={[
              { value: '', label: '未分组' },
              ...suites.map((s) => ({ value: String(s.id), label: s.name })),
            ]}
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            className="cs-btn--primary"
            disabled={busy}
            data-confirm-batch-move="true"
            onClick={() => void onConfirm(targetSuiteId ? targetSuiteId : null)}
          >
            {busy ? '移动中…' : '确认移动'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface TestCaseBatchDeleteDialogProps {
  open: boolean;
  count: number;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | void;
}

export function TestCaseBatchDeleteDialog({
  open,
  count,
  busy,
  onOpenChange,
  onConfirm,
}: TestCaseBatchDeleteDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <AlertDialogContent data-batch-delete-dialog="true">
        <AlertDialogTitle>确认删除 {count} 条测试用例？</AlertDialogTitle>
        <AlertDialogDescription>
          本次操作将软删除已选中的 {count} 条测试用例，删除后不再展示于用例库，但已生成的历史执行记录会保留。
        </AlertDialogDescription>
        <div className="rd-tm-dialog-actions">
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            data-confirm-batch-delete="true"
            onClick={() => void onConfirm()}
          >
            {busy ? '删除中…' : `确认删除（${count}）`}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
