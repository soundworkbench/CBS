import React, { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@soundworkbench/workbench-kit';
import { Button, ConfirmDangerDialog, Input, Select } from '@soundworkbench/workbench-kit/patterns';
import { EXIT_REASONS, type LeadDisposition } from '../../shared/lead-domain';

export type LeadDispositionKind = LeadDisposition | 'delete';

const OTHER_REASON = '其他原因';
const REASON_OPTIONS = [
  { value: '', label: '请选择原因' },
  ...[...EXIT_REASONS, OTHER_REASON].map(reason => ({ value: reason, label: reason })),
];

const COPY: Record<LeadDispositionKind, { menu: string; title: string; confirm: string; impact: string }> = {
  nurturing: {
    menu: '暂缓跟进',
    title: '确认暂缓跟进',
    confirm: '确认暂缓',
    impact: '暂缓后停止首通超时提醒，之后可随时恢复跟进。',
  },
  invalid: {
    menu: '标为无效',
    title: '标为无效线索',
    confirm: '确认标为无效',
    impact: '标为无效后不可再推进，记录保留并计入渠道有效率核算。',
  },
  voided: {
    menu: '作废',
    title: '作废线索',
    confirm: '确认作废',
    impact: '作废后不可再推进，默认列表不再显示，且不计入渠道有效率。',
  },
  delete: {
    menu: '软删除',
    title: '确认软删除线索',
    confirm: '确认删除',
    impact: '删除后所有成员均无法在工作台查看，数据与审计记录仍会保留。',
  },
};

export function LeadDispositionMenu({ label, trigger, kinds, disabled, onSelect }: {
  label: string;
  trigger: React.ReactNode;
  kinds: readonly LeadDispositionKind[];
  disabled?: boolean;
  onSelect(kind: LeadDispositionKind): void;
}) {
  if (!kinds.length) return null;
  return (
    // Not modal, so that a dialog opened from the menu can take over the focus.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild data-slot="button">
        <Button size="sm" variant="outline" aria-label={label} disabled={disabled}>
          {trigger}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={label}>
        {kinds.map(kind => (
          <React.Fragment key={kind}>
            {kind === 'delete' && kinds.length > 1 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              variant={kind === 'delete' ? 'destructive' : 'default'}
              onSelect={() => onSelect(kind)}
            >
              {COPY[kind].menu}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function LeadDispositionDialog({ kind, count, subject, onCancel, onConfirm }: {
  kind: LeadDispositionKind | null;
  count: number;
  /** Names a single lead. Several leads are described by their count. */
  subject?: string;
  onCancel(): void;
  onConfirm(kind: LeadDispositionKind, reason?: string): void;
}) {
  const [preset, setPreset] = useState('');
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  // The shared dialog closes after every confirmation. Keep it open while the reason is missing.
  const keepOpenRef = useRef(false);

  useEffect(() => {
    setPreset('');
    setNote('');
    setMissing(false);
    keepOpenRef.current = false;
  }, [kind]);

  const needsReason = kind === 'invalid' || kind === 'voided';
  const copy = kind ? COPY[kind] : null;

  function handleConfirm() {
    if (!kind) return;
    const reason = preset === OTHER_REASON ? note.trim() : preset;
    if (needsReason && !reason) {
      keepOpenRef.current = true;
      setMissing(true);
      return;
    }
    onConfirm(kind, needsReason ? reason : undefined);
  }

  return (
    <ConfirmDangerDialog
      open={kind !== null}
      onOpenChange={next => {
        if (next) return;
        if (keepOpenRef.current) {
          keepOpenRef.current = false;
          return;
        }
        onCancel();
      }}
      title={copy?.title ?? ''}
      description={
        needsReason ? (
          <div className="sw-crm-field">
            <span className="sw-crm-field-label">原因（必选）</span>
            <Select
              label="处置原因"
              value={preset}
              options={REASON_OPTIONS}
              aria-invalid={missing || undefined}
              onValueChange={value => {
                setPreset(value);
                setMissing(false);
              }}
            />
            {preset === OTHER_REASON && (
              <Input
                aria-label="补充原因"
                placeholder="请说明具体原因"
                maxLength={100}
                value={note}
                onChange={e => {
                  setNote(e.target.value);
                  setMissing(false);
                }}
              />
            )}
            {missing && <span role="alert">请先选择或填写原因</span>}
          </div>
        ) : undefined
      }
      impactSummary={`将影响 ${count} 条线索${subject ? `（${subject}）` : ''}。${copy?.impact ?? ''}`}
      confirmLabel={copy?.confirm}
      onConfirm={handleConfirm}
    />
  );
}
