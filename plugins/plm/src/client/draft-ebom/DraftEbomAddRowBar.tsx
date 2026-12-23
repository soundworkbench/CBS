import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useRef, useState } from 'react';
import {
  DRAFT_BOM_ROW_CATEGORIES,
  type DraftBomRowCategory,
  type DraftBomRowCreateInput,
} from '../../shared/draft-ebom/index';
import {
  DRAFT_EBOM_TOKENS,
  INPUT_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
} from './styles';

import type { DraftEbomSubmitResult } from './DraftEbomSidebar';

function isRowSubmitSucceeded(res: DraftEbomSubmitResult): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') return res.ok || Boolean(res.saved);
  return true;
}

export interface DraftEbomAddRowBarProps {
  parentRowId: number | null;
  busy: boolean;
  onSubmit: (input: DraftBomRowCreateInput) => Promise<DraftEbomSubmitResult>;
  onCancel: () => void;
}

export function DraftEbomAddRowBar({
  parentRowId,
  busy,
  onSubmit,
  onCancel,
}: DraftEbomAddRowBarProps) {
  const [partName, setPartName] = useState('');
  const [sapCode, setSapCode] = useState('');
  const [tempPartCode, setTempPartCode] = useState('');
  const [spec, setSpec] = useState('');
  const [qty, setQty] = useState('1');
  const [unit, setUnit] = useState('PCS');
  const [refDes, setRefDes] = useState('');
  const [category, setCategory] = useState<DraftBomRowCategory>('器件');
  const partNameInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!busy && pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.isConnected && !target.hasAttribute('disabled')) {
        target.focus();
      } else {
        partNameInputRef.current?.focus();
      }
    }
  }, [busy]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const qtyNum = Number(qty);
    if (busy || !partName.trim() || !Number.isFinite(qtyNum) || qtyNum === 0) return;
    const formEl = e.currentTarget;
    const activeBefore =
      document.activeElement instanceof HTMLElement && formEl.contains(document.activeElement)
        ? document.activeElement
        : null;
    const restoreFocus = () => {
      const target =
        activeBefore && activeBefore.isConnected && formEl.contains(activeBefore)
          ? activeBefore
          : partNameInputRef.current;
      if (!target) return;
      if (!target.hasAttribute('disabled')) {
        target.focus();
      } else {
        pendingFocusRef.current = target;
      }
    };
    try {
      const res = await onSubmit({
        parentRowId,
        partName: partName.trim(),
        sapCode: sapCode.trim() || null,
        tempPartCode: tempPartCode.trim() || null,
        spec: spec.trim(),
        qty: qtyNum,
        unit: unit.trim() || 'PCS',
        refDes: refDes.trim(),
        category,
      });
      if (!isRowSubmitSucceeded(res)) {
        restoreFocus();
        return;
      }
      setPartName('');
      setSapCode('');
      setTempPartCode('');
      setSpec('');
      setQty('1');
      setUnit('PCS');
      setRefDes('');
    } catch {
      restoreFocus();
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      data-form="add-draft-row"
      style={{
        padding: '12px 16px',
        borderBottom: NEUTRAL_BORDER,
        background: DRAFT_EBOM_TOKENS.surfaceMuted,
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))',
        gap: 8,
        alignItems: 'center',
      }}
    >
      <input
        ref={partNameInputRef}
        aria-label="新增物料名称"
        placeholder="物料名称 *"
        value={partName}
        onChange={(e) => setPartName(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增 SAP 料号"
        placeholder="SAP 料号（新料留空）"
        value={sapCode}
        onChange={(e) => setSapCode(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增临时料号"
        placeholder="临时料号（可选）"
        value={tempPartCode}
        onChange={(e) => setTempPartCode(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增规格"
        placeholder="规格型号"
        value={spec}
        onChange={(e) => setSpec(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增用量"
        type="number"
        step="any"
        placeholder="用量"
        value={qty}
        onChange={(e) => setQty(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增单位"
        placeholder="单位"
        value={unit}
        onChange={(e) => setUnit(e.target.value)}
        style={INPUT_STYLE}
      />
      <input
        aria-label="新增位号"
        placeholder="位号如 R1,R2,C10-C15"
        value={refDes}
        onChange={(e) => setRefDes(e.target.value)}
        style={INPUT_STYLE}
      />
      <RdSelect
        aria-label="新增分类"
        value={category}
        onValueChange={(nextValue) => setCategory(nextValue as DraftBomRowCategory)}
        style={INPUT_STYLE}
        options={DRAFT_BOM_ROW_CATEGORIES.map((c) => ({ value: c, label: c }))}
      />
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="submit" style={PRIMARY_BTN_STYLE} disabled={busy || !partName.trim()}>
          添加{parentRowId ? '子项' : ''}
        </button>
        <button type="button" style={SECONDARY_BTN_STYLE} onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}
