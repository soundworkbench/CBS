import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { AtSign, MessageSquare, RefreshCw, Send, ShieldAlert, Trash2, X } from 'lucide-react';
import {
  COLLAB_ENTITY_LABELS,
  COMMENT_MAX_BODY_LENGTH,
  DELIVERY_MODE_LABELS,
  type CollabCommentRecord,
  type CollabEntityType,
  type CommentCreateRequest,
  type CommentCreateResponse,
  type CommentDeleteResponse,
  type CommentListResponse,
  type FeishuDispatchOutcome,
  type MentionCandidate,
} from '../../shared/collab-ops/index';
import {
  createCommentApi,
  deleteCommentApi,
  fetchCommentsApi,
  useCollabOpsAuth,
} from './collabOpsApi';
import {
  avatarCircleStyle,
  cardContainerStyle,
  COLLAB_BORDER,
  COLLAB_TOKENS,
  commentTextareaStyle,
  deliveryToneColor,
  formatCollabTime,
  mentionDropdownStyle,
  mentionOptionBtnStyle,
  pillStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  statusDotStyle,
} from './collabStyles';

export interface EntityCommentThreadProps {
  entityType: CollabEntityType;
  entityId: string;
  entityTitle?: string;
  projectId?: string;
  readOnly?: boolean;
  mentionCandidates?: MentionCandidate[];
  currentUserId?: string;
  canModerateDelete?: boolean;
  defaultDryRun?: boolean;
  apiClient?: APIClientLike | null;
  initialComments?: CollabCommentRecord[];
  onLoadComments?: (params: {
    entityType: CollabEntityType;
    entityId: string;
  }) => Promise<CommentListResponse>;
  onCreateComment?: (
    input: Omit<CommentCreateRequest, 'mentions'> & {
      mentions?: CommentCreateRequest['mentions'];
    },
  ) => Promise<CommentCreateResponse>;
  onDeleteComment?: (id: number) => Promise<CommentDeleteResponse>;
}

export function EntityCommentThread({
  entityType,
  entityId,
  entityTitle,
  projectId,
  readOnly = false,
  mentionCandidates: providedCandidates,
  currentUserId,
  canModerateDelete = false,
  defaultDryRun = false,
  apiClient,
  initialComments,
  onLoadComments,
  onCreateComment,
  onDeleteComment,
}: EntityCommentThreadProps) {
  useCollabOpsAuth(apiClient);

  const [directory, setDirectory] = useState<MentionCandidate[]>([]);
  const mentionCandidates = providedCandidates ?? directory;
  const [comments, setComments] = useState<CollabCommentRecord[]>(initialComments ?? []);
  const [loading, setLoading] = useState<boolean>(initialComments === undefined);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [selectedMentions, setSelectedMentions] = useState<MentionCandidate[]>([]);
  const [mentionPickerOpen, setMentionPickerOpen] = useState<boolean>(false);
  const [mentionQuery, setMentionQuery] = useState<string>('');
  const [lastDispatches, setLastDispatches] = useState<FeishuDispatchOutcome[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const loader = onLoadComments ?? fetchCommentsApi;
      const res = await loader({ entityType, entityId });
      setComments(res.items);
      setDirectory(res.mentionCandidates ?? []);
    } catch (err) {
      setErrorMsg(errorText(err, '加载评论列表失败'));
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType, onLoadComments]);

  useEffect(() => {
    if (initialComments !== undefined) {
      setComments(initialComments);
      setLoading(false);
      return;
    }
    void loadList();
  }, [initialComments, loadList]);

  const filteredCandidates = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    return mentionCandidates.filter((cand) => {
      if (!q) return true;
      return (
        cand.displayName.toLowerCase().includes(q) ||
        (cand.roleTitle ?? '').toLowerCase().includes(q)
      );
    });
  }, [mentionCandidates, mentionQuery]);

  const handleDraftChange = useCallback(
    (nextValue: string) => {
      setDraft(nextValue);
      setErrorMsg(null);
      const match = /(?:^|\s)@([^\s@]{0,30})$/.exec(nextValue);
      if (match) {
        setMentionQuery(match[1] ?? '');
        setMentionPickerOpen(true);
      } else {
        setMentionPickerOpen(false);
      }
    },
    [],
  );

  const handleSelectCandidate = useCallback((cand: MentionCandidate) => {
    setSelectedMentions((prev) =>
      prev.some((m) => m.userId === cand.userId) ? prev : [...prev, cand],
    );
    setDraft((prev) => {
      if (/(?:^|\s)@[^\s@]{0,30}$/.test(prev)) {
        return prev.replace(/@[^\s@]{0,30}$/, `@${cand.displayName} `);
      }
      const sep = prev.length > 0 && !/\s$/.test(prev) ? ' ' : '';
      return `${prev}${sep}@${cand.displayName} `;
    });
    setMentionPickerOpen(false);
    setMentionQuery('');
    textareaRef.current?.focus();
  }, []);

  const handleRemoveMention = useCallback((userId: string) => {
    setSelectedMentions((prev) => prev.filter((m) => m.userId !== userId));
  }, []);

  const handleSubmit = useCallback(async () => {
    const trimmed = draft.trim();
    if (readOnly || !trimmed || submitting) return;
    if (trimmed.length > COMMENT_MAX_BODY_LENGTH) {
      setErrorMsg(`评论内容不得超过 ${COMMENT_MAX_BODY_LENGTH} 字`);
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const creator = onCreateComment ?? createCommentApi;
      const res = await creator({
        entityType,
        entityId,
        entityTitle,
        projectId,
        body: trimmed,
        mentions: selectedMentions.map((m) => ({
          userId: m.userId,
          displayName: m.displayName,
          feishuOpenId: m.feishuOpenId ?? null,
        })),
        dryRun: defaultDryRun || undefined,
      });
      setComments((prev) => [...prev, res.comment]);
      setLastDispatches(res.dispatches);
      setDraft('');
      setSelectedMentions([]);
      setMentionPickerOpen(false);
    } catch (err) {
      setErrorMsg(errorText(err, '发表评论失败，请稍后重试'));
    } finally {
      setSubmitting(false);
    }
  }, [
    defaultDryRun,
    draft,
    entityId,
    entityTitle,
    entityType,
    onCreateComment,
    projectId,
    readOnly,
    selectedMentions,
    submitting,
  ]);

  const handleDelete = useCallback(
    async (commentId: number) => {
      if (readOnly || deletingId !== null) return;
      setDeletingId(commentId);
      setErrorMsg(null);
      try {
        const deleter = onDeleteComment ?? deleteCommentApi;
        const res = await deleter(commentId);
        setComments((prev) => prev.map((c) => (c.id === commentId ? res.comment : c)));
      } catch (err) {
        setErrorMsg(errorText(err, '撤回评论失败'));
      } finally {
        setDeletingId(null);
      }
    },
    [deletingId, onDeleteComment, readOnly],
  );

  const overLimit = draft.trim().length > COMMENT_MAX_BODY_LENGTH;

  return (
    <section
      aria-label="全对象协同评论区"
      data-testid="entity-comment-thread"
      style={cardContainerStyle}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingBottom: 8,
          borderBottom: COLLAB_BORDER,
        }}
      >
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
          <MessageSquare size={15} strokeWidth={1.8} color={COLLAB_TOKENS.brand} />
          <span>协同讨论 · {COLLAB_ENTITY_LABELS[entityType]}</span>
          <span
            data-testid="comment-count-badge"
            style={{ ...pillStyle, color: COLLAB_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}
          >
            {comments.length}
          </span>
        </div>

        <button
          type="button"
          data-testid="comment-refresh-btn"
          onClick={() => void loadList()}
          disabled={loading}
          style={{ ...secondaryBtnStyle(loading), height: 28 }}
        >
          <RefreshCw size={12.5} strokeWidth={1.8} />
          <span>刷新</span>
        </button>
      </header>

      <div data-testid="comment-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {loading ? (
          <div style={{ color: COLLAB_TOKENS.textSecondary, fontSize: 12.5, padding: '8px 0' }}>
            正在加载讨论记录…
          </div>
        ) : comments.length === 0 ? (
          <div
            data-testid="comment-empty"
            style={{
              padding: '16px 12px',
              border: COLLAB_BORDER,
              borderRadius: 8,
              background: COLLAB_TOKENS.surfaceMuted,
              color: COLLAB_TOKENS.textSecondary,
              fontSize: 12.5,
              textAlign: 'center',
            }}
          >
            {readOnly ? '暂无协同评论。' : '暂无协同评论，可输入 @ 提及相关研发角色直达飞书通知。'}
          </div>
        ) : (
          comments.map((item) => {
            const canRetract =
              !readOnly && !item.isDeleted &&
              (canModerateDelete ||
                (Boolean(currentUserId) && String(currentUserId) === String(item.authorUserId)));
            return (
              <article
                key={item.id}
                data-testid={`comment-item-${item.id}`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '10px 12px',
                  border: COLLAB_BORDER,
                  borderRadius: 8,
                  background: item.isDeleted ? COLLAB_TOKENS.surfaceMuted : COLLAB_TOKENS.surface,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span style={avatarCircleStyle}>{item.authorName.slice(0, 1)}</span>
                    <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{item.authorName}</strong>
                    <span style={{ fontSize: 11.5, color: COLLAB_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                      {formatCollabTime(item.createdAt)}
                    </span>
                  </div>

                  {canRetract ? (
                    <button
                      type="button"
                      data-testid={`comment-retract-${item.id}`}
                      disabled={deletingId === item.id}
                      onClick={() => void handleDelete(item.id)}
                      style={{ ...secondaryBtnStyle(deletingId === item.id), height: 24, padding: '0 7px', fontSize: 11.5 }}
                    >
                      <Trash2 size={11.5} strokeWidth={1.8} />
                      <span>{deletingId === item.id ? '撤回中…' : '撤回'}</span>
                    </button>
                  ) : null}
                </div>

                <p
                  data-testid={`comment-body-${item.id}`}
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    lineHeight: 1.55,
                    color: item.isDeleted ? COLLAB_TOKENS.textSecondary : COLLAB_TOKENS.textPrimary,
                    fontStyle: item.isDeleted ? 'italic' : 'normal',
                  }}
                >
                  {item.body}
                </p>

                {!item.isDeleted && item.mentions.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {item.mentions.map((m) => (
                      <span key={`${item.id}-${m.userId}`} style={{ ...pillStyle, color: COLLAB_TOKENS.brand }}>
                        @{m.displayName}
                      </span>
                    ))}
                  </div>
                ) : null}
              </article>
            );
          })
        )}
      </div>

      {lastDispatches.length > 0 ? (
        <div
          data-testid="comment-dispatch-badges"
          role="status"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            padding: '8px 10px',
            border: COLLAB_BORDER,
            borderRadius: 8,
            background: COLLAB_TOKENS.surfaceMuted,
            fontSize: 12,
          }}
        >
          <span style={{ color: COLLAB_TOKENS.textSecondary, fontWeight: 500 }}>飞书触达状态：</span>
          {lastDispatches.map((d) => (
            <span
              key={d.dedupeKey}
              data-testid={`dispatch-badge-${d.deliveryMode}`}
              style={{ ...pillStyle, background: COLLAB_TOKENS.surface }}
            >
              <span aria-hidden="true" style={statusDotStyle(deliveryToneColor(d.deliveryMode))} />
              <span>@{d.recipientName}</span>
              <span style={{ color: COLLAB_TOKENS.textSecondary }}>{DELIVERY_MODE_LABELS[d.deliveryMode]}</span>
            </span>
          ))}
        </div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          data-testid="comment-error"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '7px 10px',
            border: COLLAB_BORDER,
            borderRadius: 7,
            background: COLLAB_TOKENS.surfaceMuted,
            color: COLLAB_TOKENS.danger,
            fontSize: 12,
          }}
        >
          <ShieldAlert size={14} strokeWidth={1.8} />
          <span>{errorMsg}</span>
        </div>
      ) : null}

      {!readOnly && <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {selectedMentions.length > 0 ? (
          <div data-testid="selected-mentions" style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {selectedMentions.map((m) => (
              <span key={m.userId} style={{ ...pillStyle, color: COLLAB_TOKENS.brand }}>
                <span>@{m.displayName}</span>
                <button
                  type="button"
                  aria-label={`移除提及 ${m.displayName}`}
                  onClick={() => handleRemoveMention(m.userId)}
                  style={{ border: 'none', background: 'transparent', padding: 0, display: 'inline-flex', cursor: 'pointer', color: COLLAB_TOKENS.textSecondary }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {mentionPickerOpen && filteredCandidates.length > 0 ? (
          <div role="listbox" data-testid="mention-dropdown" style={mentionDropdownStyle}>
            {filteredCandidates.map((cand) => (
              <button
                key={cand.userId}
                type="button"
                role="option"
                data-testid={`mention-option-${cand.userId}`}
                onClick={() => handleSelectCandidate(cand)}
                style={mentionOptionBtnStyle}
              >
                <span style={{ fontWeight: 500 }}>@{cand.displayName}</span>
                {cand.roleTitle ? (
                  <span style={{ fontSize: 11.5, color: COLLAB_TOKENS.textSecondary }}>{cand.roleTitle}</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : null}

        <Textarea
          ref={textareaRef}
          data-testid="comment-input"
          aria-label="发表评论内容"
          rows={3}
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder="输入讨论内容，键入 @ 选择需要飞书通知的研发角色（Cmd/Ctrl + Enter 发送）…"
          style={commentTextareaStyle(overLimit)}
        />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
            {mentionCandidates.length > 0 ? (
              <button
                type="button"
                data-testid="mention-toggle-btn"
                onClick={() => setMentionPickerOpen((prev) => !prev)}
                style={{ ...secondaryBtnStyle(false), height: 28, background: COLLAB_TOKENS.surfaceMuted }}
              >
                <AtSign size={13} strokeWidth={1.8} />
                <span>提及同事</span>
              </button>
            ) : null}
            <span
              data-testid="comment-char-counter"
              style={{ fontSize: 11.5, color: overLimit ? COLLAB_TOKENS.danger : COLLAB_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}
            >
              {draft.trim().length} / {COMMENT_MAX_BODY_LENGTH}
            </span>
          </div>

          <button
            type="button"
            data-testid="comment-submit-btn"
            disabled={submitting || !draft.trim() || overLimit}
            onClick={() => void handleSubmit()}
            style={primaryBtnStyle(submitting || !draft.trim() || overLimit)}
          >
            <Send size={13} strokeWidth={1.8} />
            <span>{submitting ? '发送中…' : '发送评论'}</span>
          </button>
        </div>
      </div>}
    </section>
  );
}
