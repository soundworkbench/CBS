import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import React, { type FormEvent } from 'react';
import { CheckCircle2, Trash2 } from 'lucide-react';
import type {
  PlmFileMarkup,
  PlmMarkupCategory,
  PlmMarkupStatus,
} from '../../../shared/plm/index.js';
import type { PendingMarkupDraft } from './sceneEngine.js';

const MARKUP_CATEGORIES: PlmMarkupCategory[] = [
  '设计问题',
  '尺寸核对',
  '装配干涉',
  '工艺建议',
];

export interface ModelAnnotationsProps {
  markups: PlmFileMarkup[];
  filteredMarkups: PlmFileMarkup[];
  markupsLoading: boolean;
  openMarkupsCount: number;
  markupFilter: 'all' | PlmMarkupStatus;
  selectedMarkupNo: string | null;
  addMarkupMode: boolean;
  pendingDraft: PendingMarkupDraft | null;
  draftCategory: PlmMarkupCategory;
  draftTitle: string;
  draftComment: string;
  savingMarkup: boolean;
  busyMarkupNo: string | null;
  confirmDeleteNo: string | null;
  onToggleAddMode: () => void;
  onFilterChange: (filter: 'all' | PlmMarkupStatus) => void;
  onDraftCategoryChange: (cat: PlmMarkupCategory) => void;
  onDraftTitleChange: (val: string) => void;
  onDraftCommentChange: (val: string) => void;
  onCancelDraft: () => void;
  onSaveMarkup: (e: FormEvent) => void;
  onFocusMarkup: (markup: PlmFileMarkup) => void;
  onToggleMarkupStatus: (markup: PlmFileMarkup) => void;
  onConvertMarkupToIssue: (markup: PlmFileMarkup) => void;
  onJumpToQualityIssue?: (issueNo: string) => void;
  onConfirmDeleteNoChange: (markupNo: string | null) => void;
  onDeleteMarkup: (markup: PlmFileMarkup) => void;
}

export function ModelAnnotations({
  markups,
  filteredMarkups,
  markupsLoading,
  openMarkupsCount,
  markupFilter,
  selectedMarkupNo,
  addMarkupMode,
  pendingDraft,
  draftCategory,
  draftTitle,
  draftComment,
  savingMarkup,
  busyMarkupNo,
  confirmDeleteNo,
  onToggleAddMode,
  onFilterChange,
  onDraftCategoryChange,
  onDraftTitleChange,
  onDraftCommentChange,
  onCancelDraft,
  onSaveMarkup,
  onFocusMarkup,
  onToggleMarkupStatus,
  onConvertMarkupToIssue,
  onJumpToQualityIssue,
  onConfirmDeleteNoChange,
  onDeleteMarkup,
}: ModelAnnotationsProps) {
  return (
    <aside aria-label="模型批注" className="plm-3d-side plm-3d-side--right" data-plm-3d-markups-panel="true">
      <div className="plm-3d-side-head">
        <strong>3D 批注评审（{markups.length}）</strong>
        <button
          type="button"
          className={`cs-btn plm-btn-xs ${
            addMarkupMode ? 'cs-btn--primary' : 'cs-btn--secondary'
          }`}
          data-plm-3d-add-markup="true"
          onClick={onToggleAddMode}
        >
          {addMarkupMode ? '点击模型表面…' : '+ 添加 3D 批注'}
        </button>
      </div>

      <div className="plm-3d-filter-bar">
        {(
          [
            { key: 'all', label: `全部 ${markups.length}` },
            { key: 'open', label: `待处理 ${openMarkupsCount}` },
            {
              key: 'resolved',
              label: `已解决 ${markups.length - openMarkupsCount}`,
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`plm-3d-filter-btn ${markupFilter === tab.key ? 'is-active' : ''}`}
            onClick={() => onFilterChange(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {pendingDraft && (
        <form
          className="plm-3d-draft-card"
          onSubmit={onSaveMarkup}
          data-plm-3d-markup-form="true"
        >
          <div className="plm-3d-draft-head">
            <strong>新建 3D 批注</strong>
            <span className="plm-code" style={{ fontSize: 10.5 }}>
              ({pendingDraft.anchor.x}, {pendingDraft.anchor.y}, {pendingDraft.anchor.z})
            </span>
          </div>
          <div className="plm-chip-group">
            {MARKUP_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`plm-choice-chip ${draftCategory === cat ? 'is-active' : ''}`}
                onClick={() => onDraftCategoryChange(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="plm-input"
            required
            placeholder="批注标题（如：密封槽公差核对）"
            value={draftTitle}
            onChange={(e) => onDraftTitleChange(e.target.value)}
          />
          <Textarea
            className="plm-textarea"
            rows={3}
            placeholder="评审意见、核验结论或修改建议（可选）"
            value={draftComment}
            onChange={(e) => onDraftCommentChange(e.target.value)}
          />
          <div className="plm-3d-draft-actions">
            <button
              type="submit"
              className="cs-btn cs-btn--primary plm-btn-xs"
              disabled={savingMarkup || !draftTitle.trim()}
            >
              {savingMarkup ? '保存中…' : '保存批注'}
            </button>
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-xs"
              onClick={onCancelDraft}
            >
              取消
            </button>
          </div>
        </form>
      )}

      <div className="plm-3d-markup-list">
        {markupsLoading ? (
          <div className="plm-3d-side-empty">正在加载批注记录…</div>
        ) : filteredMarkups.length === 0 ? (
          <div className="plm-3d-side-empty">
            暂无批注，点击上方「+ 添加 3D 批注」在模型表面标记评审点。
          </div>
        ) : (
          filteredMarkups.map((mkp) => {
            const globalIdx = markups.findIndex((x) => x.markupNo === mkp.markupNo) + 1;
            const isSelected = selectedMarkupNo === mkp.markupNo;
            const isBusy = busyMarkupNo === mkp.markupNo;
            const isResolved = mkp.status === 'resolved';
            return (
              <div
                key={mkp.markupNo}
                className={`plm-3d-markup-card ${isSelected ? 'is-selected' : ''} ${
                  isResolved ? 'is-resolved' : ''
                }`}
                data-plm-3d-markup-card={mkp.markupNo}
              >
                <div
                  className="plm-3d-markup-top"
                  onClick={() => onFocusMarkup(mkp)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onFocusMarkup(mkp);
                    }
                  }}
                >
                  <span className={`plm-3d-markup-num ${isResolved ? 'is-resolved' : ''}`}>
                    {globalIdx}
                  </span>
                  <div className="plm-3d-markup-head-text">
                    <div className="plm-3d-markup-title">{mkp.title}</div>
                    <div className="plm-3d-markup-meta">
                      <span className="plm-3d-cat-tag">{mkp.category}</span>
                      <span>{mkp.authorName}</span>
                      <span className="plm-code">{mkp.markupNo}</span>
                    </div>
                  </div>
                </div>

                {mkp.comment && <p className="plm-3d-markup-comment">{mkp.comment}</p>}

                <div className="plm-3d-markup-foot">
                  <button
                    type="button"
                    className="plm-3d-mini-btn"
                    disabled={isBusy}
                    onClick={() => void onToggleMarkupStatus(mkp)}
                  >
                    <CheckCircle2 size={12} />
                    <span>{isResolved ? '重新打开' : '标记已解决'}</span>
                  </button>

                  {mkp.linkedIssueNo ? (
                    <button
                      type="button"
                      className="plm-3d-issue-chip"
                      onClick={() => onJumpToQualityIssue?.(mkp.linkedIssueNo!)}
                      title="已关联 DVT 质量缺陷"
                    >
                      {mkp.linkedIssueNo}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="plm-3d-mini-btn"
                      disabled={isBusy}
                      onClick={() => void onConvertMarkupToIssue(mkp)}
                    >
                      转为 DVT 质量缺陷
                    </button>
                  )}

                  {confirmDeleteNo === mkp.markupNo ? (
                    <button
                      type="button"
                      className="plm-3d-mini-btn plm-3d-mini-btn--danger"
                      disabled={isBusy}
                      onClick={() => void onDeleteMarkup(mkp)}
                    >
                      确认删除
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="plm-3d-icon-del"
                      disabled={isBusy}
                      aria-label={`删除批注 ${mkp.markupNo}`}
                      title="删除批注（仅创建人或管理员）"
                      onClick={() => onConfirmDeleteNoChange(mkp.markupNo)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

export { ModelAnnotations as MarkupsSidebar };
