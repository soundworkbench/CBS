import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { PlmAvlSupplier } from '../../shared/plm/parts.js';
import {
  PART_COMPLIANCE_TAG_PRESETS,
  PART_PREFERRED_GRADES,
  type PartPreferredGrade,
} from '../../shared/part-master/index.js';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  PREFERRED_GRADE_DOT_COLOR,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './partMasterShared.js';

export interface PartEngineeringAvlAndTagsProps {
  readOnly: boolean;
  preferredGrade: PartPreferredGrade | '';
  complianceTags: string[];
  avlList: PlmAvlSupplier[];
  onChangeGrade: (next: PartPreferredGrade | '') => void;
  onChangeTags: (next: string[]) => void;
  onChangeAvl: (next: PlmAvlSupplier[]) => void;
}

export function PartEngineeringAvlAndTags({
  readOnly,
  preferredGrade,
  complianceTags,
  avlList,
  onChangeGrade,
  onChangeTags,
  onChangeAvl,
}: PartEngineeringAvlAndTagsProps) {
  const [customTag, setCustomTag] = useState('');

  const toggleTag = (tag: string) => {
    if (readOnly) return;
    onChangeTags(
      complianceTags.includes(tag)
        ? complianceTags.filter((t) => t !== tag)
        : [...complianceTags, tag],
    );
  };

  const addCustomTag = () => {
    const clean = customTag.trim();
    if (!clean || readOnly) return;
    if (!complianceTags.includes(clean)) {
      onChangeTags([...complianceTags, clean]);
    }
    setCustomTag('');
  };

  const addAvlRow = () => {
    if (readOnly) return;
    onChangeAvl([...avlList, { vendor: '', role: '备', mpn: '', status: 'approved' }]);
  };

  const updateAvlRow = (index: number, patch: Partial<PlmAvlSupplier>) => {
    onChangeAvl(avlList.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  const removeAvlRow = (index: number) => {
    onChangeAvl(avlList.filter((_, idx) => idx !== index));
  };

  return (
    <>
      <div>
        <span style={LABEL_STYLE}>优选等级</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {PART_PREFERRED_GRADES.map((grade) => {
            const selected = preferredGrade === grade;
            return (
              <button
                key={grade}
                type="button"
                data-pm-grade={grade}
                aria-pressed={selected}
                disabled={readOnly}
                onClick={() => onChangeGrade(preferredGrade === grade ? '' : grade)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: selected ? `1px solid ${TEXT_PRIMARY}` : BORDER_SUBTLE,
                  backgroundColor: selected ? SURFACE_MUTED : SURFACE_BASE,
                  color: TEXT_PRIMARY,
                  fontSize: 12,
                  fontWeight: selected ? 600 : 400,
                  cursor: readOnly ? 'default' : 'pointer',
                }}
              >
                <StatusDot color={PREFERRED_GRADE_DOT_COLOR[grade]} />
                {grade}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <span style={LABEL_STYLE}>合规与特性标签</span>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
          {Array.from(new Set([...PART_COMPLIANCE_TAG_PRESETS, ...complianceTags])).map((tag) => {
            const active = complianceTags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                data-pm-tag={tag}
                aria-pressed={active}
                disabled={readOnly}
                onClick={() => toggleTag(tag)}
                style={{
                  padding: '3px 9px',
                  borderRadius: 999,
                  border: active ? `1px solid ${TEXT_PRIMARY}` : BORDER_SUBTLE,
                  backgroundColor: active ? TEXT_PRIMARY : SURFACE_BASE,
                  color: active ? 'var(--primary-foreground)' : TEXT_SECONDARY,
                  fontSize: 11,
                  cursor: readOnly ? 'default' : 'pointer',
                }}
              >
                {tag}
              </button>
            );
          })}
        </div>
        {!readOnly && (
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              aria-label="自定义合规标签"
              style={{ ...INPUT_STYLE, flex: 1 }}
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustomTag();
                }
              }}
              placeholder="输入其他标签后点击添加"
            />
            <button type="button" onClick={addCustomTag} style={BTN_SECONDARY_STYLE}>
              添加
            </button>
          </div>
        )}
      </div>

      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 4,
          }}
        >
          <span style={{ ...LABEL_STYLE, marginBottom: 0 }}>
            AVL 优选供应商 / 替代料（{avlList.length}）
          </span>
          {!readOnly && (
            <button
              type="button"
              data-pm-avl-add="true"
              onClick={addAvlRow}
              style={{ ...BTN_SECONDARY_STYLE, padding: '3px 8px', fontSize: 11 }}
            >
              <Plus size={12} />
              新增供应商
            </button>
          )}
        </div>
        {avlList.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {avlList.map((sup, idx) => (
              <div
                key={idx}
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1.3fr 0.7fr 1.1fr auto',
                  gap: 6,
                  alignItems: 'center',
                }}
              >
                <input
                  aria-label={`AVL 供应商 ${idx + 1}`}
                  disabled={readOnly}
                  style={INPUT_STYLE}
                  placeholder="供应商/原厂"
                  value={sup.vendor}
                  onChange={(e) => updateAvlRow(idx, { vendor: e.target.value })}
                />
                <RdSelect
                  aria-label={`AVL 角色 ${idx + 1}`}
                  disabled={readOnly}
                  style={INPUT_STYLE}
                  value={sup.role}
                  onValueChange={(nextValue) => updateAvlRow(idx, { role: nextValue as PlmAvlSupplier['role'] })}
                  options={[
                    { value: '主', label: '主' },
                    { value: '备', label: '备' },
                    { value: '优选', label: '优选' },
                    { value: '内部', label: '内部' },
                  ]}
                />
                <input
                  aria-label={`AVL 型号 ${idx + 1}`}
                  disabled={readOnly}
                  style={INPUT_STYLE}
                  placeholder="替代型号 MPN"
                  value={sup.mpn ?? ''}
                  onChange={(e) => updateAvlRow(idx, { mpn: e.target.value })}
                />
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`删除 AVL 行 ${idx + 1}`}
                    onClick={() => removeAvlRow(idx)}
                    style={{ ...BTN_SECONDARY_STYLE, padding: 6 }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
