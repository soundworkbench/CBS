/**
 * Node Agent Sections for EditableNodeDrawer:
 * - Deliverable Markdown preview & inline editor (text-only status capsules, safe external artifact links)
 * - Read-only AI Red-Team Review Findings panel (delegated to NodeRedTeamFindingsSection)
 * - Lightweight agent event trigger buttons (draft_requested / review_requested)
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, FileText, Pencil, Send } from 'lucide-react';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import { errorText } from '../api/feedback';
import { createIpdIssueApi } from '../ipd-ops/ipdOpsApi.js';
import type { IpdIssueCreateInput, IpdIssueRecord } from '../../shared/ipd-ops/types.js';
import { DeliverableActions, DeliverableAttachmentList, readDeliverable } from './DeliverableActions';
import { RdSelect } from '../ui/RdSelect';
import type {
  IpdAgentDeliverableRecord,
  IpdAgentDeliverableStatus,
  IpdNodeAgentDrawerResponse,
  IpdReviewFindingItem,
  SaveDeliverableContentInput,
  SaveDeliverableContentResult,
  TriggerNodeAgentEventInput,
  TriggerNodeAgentEventResult,
} from './ipdClientTypes.js';
import {
  downloadDeliverable,
  fetchIpdNodeAgentDrawer,
  saveIpdDeliverableContent,
  triggerIpdNodeAgentEvent,
} from './ipdEngineApi.js';
import {
  cardSurfaceStyle,
  compactButtonStyle,
  fieldControlStyle,
  IPD_TOKENS,
  primaryButtonStyle,
  sectionCardStyle,
  sectionHeaderStyle,
  sectionTitleStyle,
  subtleCardStyle,
} from './ipdStyles.js';
import {
  agentTextCapsuleStyle,
  buildIssueDraftFromFinding,
  NodeRedTeamFindingsSection,
} from './NodeRedTeamFindingsSection.js';
import { SafeMarkdownPreview } from './SafeMarkdownPreview.js';

export interface NodeAgentSectionsApi {
  loadAgentDrawer?: (params: { projectId: string; nodeKey: string }) => Promise<IpdNodeAgentDrawerResponse>;
  saveDeliverableContent?: (input: SaveDeliverableContentInput) => Promise<SaveDeliverableContentResult>;
  triggerAgentEvent?: (input: TriggerNodeAgentEventInput) => Promise<TriggerNodeAgentEventResult>;
  createIssue?: (input: IpdIssueCreateInput) => Promise<IpdIssueRecord>;
}

export interface NodeAgentSectionsProps {
  projectId: string;
  nodeKey: string;
  nodeName: string;
  isReadonly: boolean;
  deliverablesReadonly?: boolean;
  api?: NodeAgentSectionsApi;
  onDeliverableSaved?: () => Promise<void> | void;
  onConvertFindingToIssue?: (draft: IpdIssueCreateInput, finding: IpdReviewFindingItem) => Promise<void> | void;
}

const SAFE_HTTP_URL_RE = /^https?:\/\/\S+$/i;

function getDeliverableStatusBadge(item: IpdAgentDeliverableRecord): { label: string; color: string } {
  if (item.status === 'verified') return { label: '已确认', color: IPD_TOKENS.okText };
  if (item.status === 'submitted') return { label: '已提审', color: IPD_TOKENS.brand };
  if (item.status === 'blocked') return { label: '已阻塞', color: IPD_TOKENS.errText };
  if (item.status === 'draft') {
    return { label: item.aiDraftMeta ? 'AI 预填草稿' : '草稿', color: IPD_TOKENS.warnText };
  }
  return { label: '待起草', color: IPD_TOKENS.textMuted };
}

export function NodeAgentSections({
  projectId,
  nodeKey,
  nodeName,
  isReadonly,
  deliverablesReadonly = isReadonly,
  api,
  onDeliverableSaved,
  onConvertFindingToIssue,
}: NodeAgentSectionsProps) {
  const [drawerData, setDrawerData] = useState<IpdNodeAgentDrawerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [markdownDraft, setMarkdownDraft] = useState('');
  const [artifactUrlDraft, setArtifactUrlDraft] = useState('');
  const [statusDraft, setStatusDraft] = useState<IpdAgentDeliverableStatus>('draft');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [triggeringEvent, setTriggeringEvent] = useState<'draft_requested' | 'review_requested' | null>(null);
  const [convertingIdx, setConvertingIdx] = useState<number | null>(null);
  const [convertedMap, setConvertedMap] = useState<Record<number, string>>({});

  const activeScope = `${projectId}::${nodeKey}`;
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;
  const apiRef = useRef(api);
  apiRef.current = api;

  const loadData = useCallback(
    async (signal?: AbortSignal) => {
      if (!projectId || !nodeKey) return;
      const scopeAtStart = `${projectId}::${nodeKey}`;
      setDrawerData(null);
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = apiRef.current?.loadAgentDrawer
          ? await apiRef.current.loadAgentDrawer({ projectId, nodeKey })
          : await fetchIpdNodeAgentDrawer({ projectId, nodeKey }, signal);
        if (signal?.aborted || activeScopeRef.current !== scopeAtStart) return;
        if (res && res.projectId === projectId && res.nodeKey === nodeKey) {
          setDrawerData(res);
        } else {
          setDrawerData(null);
        }
      } catch (err) {
        if (signal?.aborted || activeScopeRef.current !== scopeAtStart) return;
        setDrawerData(null);
        setErrorMsg(errorText(err, '读取交付件文档与评审发现失败。'));
      } finally {
        if (!signal?.aborted && activeScopeRef.current === scopeAtStart) {
          setLoading(false);
        }
      }
    },
    [projectId, nodeKey],
  );

  useEffect(() => {
    setDrawerData(null);
    setEditingKey(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    setSavingKey(null);
    setTriggeringEvent(null);
    setConvertingIdx(null);
    setConvertedMap({});

    if (!projectId || !nodeKey) {
      setLoading(false);
      return;
    }

    const ctrl = new AbortController();
    void loadData(ctrl.signal);
    return () => ctrl.abort();
  }, [projectId, nodeKey, loadData]);

  const scopedDrawerData =
    drawerData && drawerData.projectId === projectId && drawerData.nodeKey === nodeKey
      ? drawerData
      : null;

  const effectiveReadonly = isReadonly || Boolean(scopedDrawerData?.nodeReadonly);
  const docsReadonly = deliverablesReadonly || !scopedDrawerData || scopedDrawerData.nodeReadonly;
  const deliverables = (scopedDrawerData?.deliverables ?? []).filter(
    (item) => item.projectId === projectId && item.nodeKey === nodeKey,
  );
  const latestFinding =
    scopedDrawerData?.latestReviewFinding &&
    scopedDrawerData.latestReviewFinding.projectId === projectId &&
    scopedDrawerData.latestReviewFinding.nodeKey === nodeKey
      ? scopedDrawerData.latestReviewFinding
      : null;

  const startEdit = (item: IpdAgentDeliverableRecord) => {
    const key = String(item.id ?? item.deliverableName);
    setEditingKey(key);
    setMarkdownDraft(item.contentMarkdown ?? '');
    setArtifactUrlDraft(item.artifactUrl ?? '');
    setStatusDraft(item.status === 'pending' ? 'draft' : item.status);
    setErrorMsg(null);
    setNoticeMsg(null);
  };

  const handleSaveDeliverable = async (
    item: IpdAgentDeliverableRecord,
    action?: 'submitted' | 'verified' | 'blocked' | File | { deleteAttachmentId: string },
  ) => {
    if (
      docsReadonly || savingKey || !scopedDrawerData ||
      scopedDrawerData.projectId !== projectId || scopedDrawerData.nodeKey !== nodeKey ||
      activeScopeRef.current !== activeScope
    ) return;
    const scopeAtStart = activeScope;
    const key = String(item.id ?? item.deliverableName);
    const deleting = Boolean(action && typeof action === 'object' && 'deleteAttachmentId' in action);
    if (deleting && !isReviewNodeKey(nodeKey)) return;
    const verifying = action === 'verified' || action === 'blocked';
    setSavingKey(key);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const changes = deleting
        ? (action as { deleteAttachmentId: string })
        : typeof action === 'object'
          ? await readDeliverable(action as File)
          : verifying
            ? { status: action }
            : { contentMarkdown: markdownDraft, artifactUrl: artifactUrlDraft.trim() || null, status: action ?? statusDraft };
      if (activeScopeRef.current !== scopeAtStart) return;
      const payload: SaveDeliverableContentInput = {
        projectId: scopedDrawerData.projectId,
        nodeKey: scopedDrawerData.nodeKey,
        ...(item.id != null ? { deliverableId: item.id } : { deliverableName: item.deliverableName }),
        ...changes,
        ...(item.lockVersion > 0 ? { expectedLockVersion: item.lockVersion } : {}),
      };
      const res = await (api?.saveDeliverableContent ?? saveIpdDeliverableContent)(payload);
      if (activeScopeRef.current !== scopeAtStart) return;
      setDrawerData((prev) => prev && prev.projectId === scopedDrawerData.projectId && prev.nodeKey === scopedDrawerData.nodeKey
        ? { ...prev, deliverables: prev.deliverables.map((entry) => String(entry.id ?? entry.deliverableName) === key ? res.deliverable : entry) }
        : prev);
      if (editingKey === key) setEditingKey(null);
      setNoticeMsg(deleting ? '附件已删除。' : res.eventEmitted ? '交付件已保存并提交评审。' : verifying
        ? action === 'verified' ? '交付件已核验通过。' : '交付件已退回。'
        : action ? '文件已上传。' : '交付件正文已保存。');
      await onDeliverableSaved?.();
    } catch (err) {
      if (activeScopeRef.current === scopeAtStart) {
        setErrorMsg(errorText(err, deleting ? '删除附件失败，请刷新后重试。' : '更新交付件失败，请刷新后重试。'));
      }
    } finally {
      if (activeScopeRef.current === scopeAtStart) setSavingKey(null);
    }
  };

  const uploadDocument = async (file: File) => {
    if (docsReadonly || savingKey || !scopedDrawerData) return;
    const name = file.name.trim();
    if (!/\.(md|markdown|txt)$/i.test(name) || name.length > 240 || file.size > 800_000) {
      setErrorMsg('请选择不超过 20 万字的 Markdown 或文本文件，文件名最多 240 字。');
      return;
    }
    if (deliverables.some(item => item.deliverableName === name)) {
      setErrorMsg('已有同名交付件，请编辑原件。');
      return;
    }
    setSavingKey(name);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const contentMarkdown = await file.text();
      if (activeScopeRef.current !== activeScope) return;
      if (contentMarkdown.length > 200_000 || contentMarkdown.includes('\0')) {
        setErrorMsg('请上传不超过 20 万字的纯文本正文。');
        return;
      }
      const { deliverable } = await (api?.saveDeliverableContent ?? saveIpdDeliverableContent)({
        projectId, nodeKey, deliverableName: name, contentMarkdown, status: 'draft',
      });
      if (activeScopeRef.current !== activeScope) return;
      setDrawerData(prev => prev && prev.projectId === projectId && prev.nodeKey === nodeKey
        ? { ...prev, deliverables: [...prev.deliverables, deliverable] } : prev);
      setNoticeMsg('交付件已保存到工作台。');
      void onDeliverableSaved?.();
    } catch (err) {
      if (activeScopeRef.current === activeScope) setErrorMsg(errorText(err, '上传交付件失败。'));
    } finally {
      if (activeScopeRef.current === activeScope) setSavingKey(null);
    }
  };

  const handleTriggerEvent = async (eventType: 'draft_requested' | 'review_requested') => {
    if (effectiveReadonly || triggeringEvent) return;
    const scopeAtStart = activeScope;
    setTriggeringEvent(eventType);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await (api?.triggerAgentEvent ?? triggerIpdNodeAgentEvent)({ projectId, nodeKey, eventType });
      if (activeScopeRef.current !== scopeAtStart) return;
      setNoticeMsg(eventType === 'draft_requested' ? '已发送 AI 预填初稿请求。' : '已发送 AI 评审请求。');
    } catch (err) {
      if (activeScopeRef.current === scopeAtStart) {
        setErrorMsg(errorText(err, '发送请求失败，请稍后重试。'));
      }
    } finally {
      if (activeScopeRef.current === scopeAtStart) setTriggeringEvent(null);
    }
  };

  const handleConvertFinding = async (finding: IpdReviewFindingItem, idx: number) => {
    if (
      convertingIdx !== null ||
      !scopedDrawerData ||
      scopedDrawerData.projectId !== projectId ||
      scopedDrawerData.nodeKey !== nodeKey ||
      !latestFinding ||
      latestFinding.projectId !== projectId ||
      latestFinding.nodeKey !== nodeKey ||
      activeScopeRef.current !== activeScope
    ) {
      return;
    }
    const scopeAtStart = activeScope;
    const draft = buildIssueDraftFromFinding(scopedDrawerData.projectId, nodeName, finding, idx);
    setConvertingIdx(idx);
    setErrorMsg(null);
    try {
      if (onConvertFindingToIssue) {
        await onConvertFindingToIssue(draft, finding);
        if (activeScopeRef.current === scopeAtStart) {
          setConvertedMap((prev) => ({ ...prev, [idx]: '已转建' }));
        }
      } else {
        const created = await (api?.createIssue ?? createIpdIssueApi)(draft);
        if (activeScopeRef.current === scopeAtStart) {
          setConvertedMap((prev) => ({ ...prev, [idx]: created.issueCode || '已转建' }));
        }
      }
    } catch (err) {
      if (activeScopeRef.current === scopeAtStart) {
        setErrorMsg(errorText(err, '转建问题单失败，请稍后重试。'));
      }
    } finally {
      if (activeScopeRef.current === scopeAtStart) setConvertingIdx(null);
    }
  };

  return (
    <div data-testid="node-agent-sections" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {errorMsg && (
        <div
          role="alert"
          data-testid="node-agent-error"
          style={{ ...cardSurfaceStyle, padding: '7px 10px', fontSize: '12px', color: IPD_TOKENS.errText }}
        >
          {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          data-testid="node-agent-notice"
          style={{ ...subtleCardStyle, padding: '7px 10px', fontSize: '12px', color: IPD_TOKENS.okText }}
        >
          {noticeMsg}
        </div>
      )}

      <section style={sectionCardStyle} data-testid="node-deliverable-docs-section">
        <div style={sectionHeaderStyle}>
          <span style={sectionTitleStyle}>交付件正文与提审</span>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {!effectiveReadonly && (
              <>
                <button
                  type="button"
                  className="cry-ipd-btn-secondary"
                  data-testid="btn-request-ai-draft"
                  disabled={triggeringEvent !== null}
                  onClick={() => void handleTriggerEvent('draft_requested')}
                  style={compactButtonStyle}
                >
                  {triggeringEvent === 'draft_requested' ? '发送中...' : '请求 AI 预填初稿'}
                </button>
                <button
                  type="button"
                  className="cry-ipd-btn-secondary"
                  data-testid="btn-request-ai-review"
                  disabled={triggeringEvent !== null}
                  onClick={() => void handleTriggerEvent('review_requested')}
                  style={compactButtonStyle}
                >
                  {triggeringEvent === 'review_requested' ? '发送中...' : '请求 AI 评审'}
                </button>
              </>
            )}
          </div>
        </div>

        {!docsReadonly && !deliverables.some(item => item.id == null) && (
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            新增其他文档 · 上传本地交付件（Markdown 或 TXT）
            <input type="file" accept=".md,.markdown,.txt" disabled={!!savingKey}
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void uploadDocument(file);
              }} />
          </label>
        )}
        {loading && !scopedDrawerData ? (
          <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>正在加载交付件内容...</div>
        ) : deliverables.length === 0 ? (
          <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>当前节点暂无可编辑交付件。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {deliverables.map((item) => {
              const itemKey = String(item.id ?? item.deliverableName);
              const isEditing = !docsReadonly && editingKey === itemKey;
              const badge = getDeliverableStatusBadge(item);
              const safeArtifactUrl =
                item.artifactUrl && SAFE_HTTP_URL_RE.test(item.artifactUrl) ? item.artifactUrl : null;

              return (
                <div
                  key={itemKey}
                  data-testid={`agent-deliverable-card-${itemKey}`}
                  style={{ ...cardSurfaceStyle, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: '7px' }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                      <FileText size={13} style={{ color: IPD_TOKENS.textMuted, flexShrink: 0 }} />
                      <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary }}>
                        {item.deliverableName}
                      </span>
                      <span
                        data-testid={`agent-deliverable-status-${itemKey}`}
                        style={agentTextCapsuleStyle(badge.color)}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {safeArtifactUrl && (
                        <a
                          href={safeArtifactUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid={`agent-deliverable-url-${itemKey}`}
                          style={{ ...compactButtonStyle, textDecoration: 'none', height: '24px', fontSize: '11.5px' }}
                        >
                          <ExternalLink size={11} />
                          打开产物链接
                        </a>
                      )}
                      {!docsReadonly && !isEditing && (
                        <DeliverableActions name={item.deliverableName} disabled={savingKey !== null || editingKey !== null}
                          onVerify={status => void handleSaveDeliverable(item, status)}
                          onUpload={file => void handleSaveDeliverable(item, file)} />
                      )}
                      {!docsReadonly && !isEditing && (
                        <button disabled={savingKey !== null || editingKey !== null}
                          type="button"
                          className="cry-ipd-btn-secondary"
                          data-testid={`agent-deliverable-edit-${itemKey}`}
                          onClick={() => startEdit(item)}
                          style={{ ...compactButtonStyle, height: '24px', fontSize: '11.5px' }}
                        >
                          <Pencil size={11} />
                          编辑正文
                        </button>
                      )}
                    </div>
                  </div>

                  <DeliverableAttachmentList
                    attachments={item.attachments}
                    canDelete={!docsReadonly && isReviewNodeKey(nodeKey)}
                    disabled={savingKey !== null || editingKey !== null}
                    onDownload={(id, filename) => void downloadDeliverable(id, filename).catch(() => {
                      if (activeScopeRef.current === activeScope) setErrorMsg('下载附件失败。');
                    })}
                    onDelete={(id) => void handleSaveDeliverable(item, { deleteAttachmentId: id })}
                  />
                  {isEditing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                      <textarea
                        data-testid={`agent-deliverable-textarea-${itemKey}`}
                        value={markdownDraft}
                        onChange={(e) => setMarkdownDraft(e.target.value)}
                        rows={6}
                        placeholder="输入 Markdown 交付件正文..."
                        style={{
                          width: '100%',
                          padding: '7px 9px',
                          border: `1px solid ${IPD_TOKENS.border}`,
                          borderRadius: IPD_TOKENS.radius,
                          backgroundColor: IPD_TOKENS.surface,
                          color: IPD_TOKENS.textPrimary,
                          fontSize: '12px',
                          lineHeight: 1.5,
                          resize: 'vertical',
                          boxSizing: 'border-box',
                          fontFamily: 'inherit',
                        }}
                      />
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 130px', gap: '8px' }}>
                        <input
                          type="url"
                          data-testid={`agent-deliverable-url-input-${itemKey}`}
                          value={artifactUrlDraft}
                          onChange={(e) => setArtifactUrlDraft(e.target.value)}
                          placeholder="产物链接（HTTPS 地址，可选）"
                          style={fieldControlStyle}
                        />
                        <RdSelect
                          data-testid={`agent-deliverable-status-select-${itemKey}`}
                          aria-label="交付件状态"
                          value={statusDraft}
                          onValueChange={(val) => setStatusDraft(val as IpdAgentDeliverableStatus)}
                          style={fieldControlStyle}
                          options={[
                            { value: 'draft', label: '草稿' },
                            { value: 'submitted', label: '已提审' },
                            { value: 'verified', label: '已确认' },
                            { value: 'blocked', label: '已退回' },
                          ]}
                        />
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                        <button
                          type="button"
                          className="cry-ipd-btn-secondary"
                          disabled={savingKey !== null}
                          onClick={() => setEditingKey(null)}
                          style={compactButtonStyle}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="cry-ipd-btn-secondary"
                          data-testid={`agent-deliverable-save-${itemKey}`}
                          disabled={savingKey !== null}
                          onClick={() => void handleSaveDeliverable(item)}
                          style={compactButtonStyle}
                        >
                          {savingKey === itemKey ? '保存中...' : '保存草稿'}
                        </button>
                        <button
                          type="button"
                          className="cry-ipd-btn-primary"
                          data-testid={`agent-deliverable-submit-${itemKey}`}
                          disabled={savingKey !== null}
                          onClick={() => void handleSaveDeliverable(item, 'submitted')}
                          style={{ ...primaryButtonStyle, height: '26px', padding: '0 10px', fontSize: '12px' }}
                        >
                          <Send size={11} />
                          保存并提审
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: '7px 9px',
                        border: `1px solid ${IPD_TOKENS.border}`,
                        borderRadius: IPD_TOKENS.radius,
                        backgroundColor: IPD_TOKENS.surfaceSubtle,
                      }}
                    >
                      <SafeMarkdownPreview
                        content={item.contentMarkdown}
                        emptyText="暂未填写交付件正文，可点击「编辑正文」补充或请求 AI 预填初稿。"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <NodeRedTeamFindingsSection
        latestFinding={latestFinding}
        convertingIdx={convertingIdx}
        convertedMap={convertedMap}
        onConvertFinding={(finding, idx) => void handleConvertFinding(finding, idx)}
      />
    </div>
  );
}
