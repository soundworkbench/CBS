import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { Input } from '@soundworkbench/workbench-kit/patterns';
import { ExternalLink, Eye, Link2, Plus, Trash2, Upload, X } from 'lucide-react';
import type { WorkItemDocLink } from '../../shared/ipd-ops/index';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';
import {
  ALLOWED_WORK_ITEM_IMAGE_TYPES,
  deleteWorkItemAttachmentBestEffort,
  fetchWorkItemImageUrl,
  isSafeClientDocUrl,
  MAX_DOC_LINKS,
  MAX_WORK_ITEM_ATTACHMENTS,
  uploadWorkItemImage,
} from './workItemCollaborationApi';

export interface WorkItemImageGalleryProps {
  attachmentIds: readonly string[];
  readOnly?: boolean;
  previewOverrides?: Readonly<Record<string, string>>;
  onRemove?: (id: string) => void;
  onLoadImageUrl?: (id: string, signal?: AbortSignal) => Promise<{ url: string; revoke: boolean }>;
}

function WorkItemImageThumb({
  id,
  index,
  readOnly,
  previewOverride,
  onRemove,
  onPreview,
  onLoadImageUrl = fetchWorkItemImageUrl,
}: {
  id: string;
  index: number;
  readOnly?: boolean;
  previewOverride?: string;
  onRemove?: (id: string) => void;
  onPreview: (url: string, label: string) => void;
  onLoadImageUrl?: (id: string, signal?: AbortSignal) => Promise<{ url: string; revoke: boolean }>;
}) {
  const [src, setSrc] = useState<string | null>(previewOverride ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (previewOverride) {
      setSrc(previewOverride);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    setFailed(false);
    void onLoadImageUrl(id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) {
          if (res.revoke) URL.revokeObjectURL(res.url);
          return;
        }
        if (res.revoke) createdObjectUrl = res.url;
        setSrc(res.url);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [id, onLoadImageUrl, previewOverride]);

  const label = `图片附件 ${index + 1}`;
  return (
    <div
      data-work-item-attachment={id}
      style={{
        position: 'relative', width: 72, height: 72, borderRadius: 6,
        border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted,
        overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}
    >
      {src ? (
        <button
          type="button"
          aria-label={`预览${label}`}
          onClick={() => onPreview(src, label)}
          style={{ border: 0, padding: 0, margin: 0, width: '100%', height: '100%', background: 'transparent', cursor: 'pointer', display: 'block' }}
        >
          <img src={src} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        </button>
      ) : (
        <span style={{ fontSize: 11, color: IPD_OPS_TOKENS.textSecondary, padding: 4, textAlign: 'center' }}>
          {failed ? '加载失败' : '加载中'}
        </span>
      )}
      {src ? (
        <span
          aria-hidden
          style={{
            position: 'absolute', left: 4, bottom: 4, width: 18, height: 18, borderRadius: 4,
            background: 'rgba(15, 23, 42, 0.65)', color: 'var(--primary-foreground)',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none',
          }}
        >
          <Eye size={11} />
        </span>
      ) : null}
      {!readOnly && onRemove ? (
        <button
          type="button"
          aria-label={`移除${label}`}
          onClick={() => onRemove(id)}
          style={{
            position: 'absolute', top: 3, right: 3, width: 18, height: 18, borderRadius: 4, border: 0,
            background: 'rgba(15, 23, 42, 0.7)', color: 'var(--primary-foreground)',
            cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0,
          }}
        >
          <X size={11} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export function WorkItemImageGallery({
  attachmentIds,
  readOnly = false,
  previewOverrides,
  onRemove,
  onLoadImageUrl,
}: WorkItemImageGalleryProps) {
  const [preview, setPreview] = useState<{ url: string; label: string } | null>(null);

  if (!attachmentIds.length) return null;

  return (
    <>
      <div
        data-work-item-attachments-grid="true"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}
      >
        {attachmentIds.map((id, idx) => (
          <WorkItemImageThumb
            key={id}
            id={id}
            index={idx}
            readOnly={readOnly}
            previewOverride={previewOverrides?.[id]}
            onRemove={onRemove}
            onPreview={(url, label) => setPreview({ url, label })}
            onLoadImageUrl={onLoadImageUrl}
          />
        ))}
      </div>
      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent style={{ maxWidth: '90vw', width: 'auto' }}>
          <DialogHeader>
            <DialogTitle>图片附件预览</DialogTitle>
          </DialogHeader>
          {preview ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <img
                src={preview.url}
                alt={preview.label}
                style={{ maxWidth: '82vw', maxHeight: '72vh', objectFit: 'contain', borderRadius: 6 }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 12.5, color: IPD_OPS_TOKENS.textSecondary }}>{preview.label}</span>
                <button
                  type="button"
                  aria-label="关闭图片预览"
                  onClick={() => setPreview(null)}
                  style={{ ...SECONDARY_BTN_STYLE, height: 28, padding: '0 8px' }}
                >
                  <X size={13} aria-hidden />
                  关闭
                </button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

export interface WorkItemResourcesSectionProps {
  entityType: 'task' | 'issue';
  entityId?: number;
  docLinks: WorkItemDocLink[];
  onDocLinksChange?: (next: WorkItemDocLink[]) => void;
  attachmentIds?: string[];
  onAttachmentIdsChange?: (next: string[]) => void;
  readOnly?: boolean;
  title?: string;
  hint?: string;
  onUploadImage?: (
    entityType: 'task' | 'issue',
    entityId: number,
    file: File,
  ) => Promise<{ id: string; previewUrl: string }>;
  onLoadImageUrl?: (id: string, signal?: AbortSignal) => Promise<{ url: string; revoke: boolean }>;
}

export function WorkItemResourcesSection({
  entityType,
  entityId,
  docLinks,
  onDocLinksChange,
  attachmentIds = [],
  onAttachmentIdsChange,
  readOnly = false,
  title = '文档链接与图片附件',
  hint,
  onUploadImage = uploadWorkItemImage,
  onLoadImageUrl = fetchWorkItemImageUrl,
}: WorkItemResourcesSectionProps) {
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewMap, setPreviewMap] = useState<Record<string, string>>({});
  const unsavedUploadsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentIdsRef = useRef<string[]>(attachmentIds);
  attachmentIdsRef.current = attachmentIds;
  const activeTargetRef = useRef<{
    mounted: boolean;
    entityType: 'task' | 'issue';
    entityId?: number;
    session: number;
  }>({
    mounted: true,
    entityType,
    entityId,
    session: 0,
  });

  useEffect(() => {
    activeTargetRef.current.mounted = true;
    return () => {
      activeTargetRef.current.mounted = false;
      activeTargetRef.current.session += 1;
    };
  }, []);

  useEffect(() => {
    activeTargetRef.current.session += 1;
    activeTargetRef.current.entityType = entityType;
    activeTargetRef.current.entityId = entityId;
    setLinkTitle('');
    setLinkUrl('');
    setLinkError(null);
    setUploading(false);
    setUploadError(null);
    setPreviewMap({});
    unsavedUploadsRef.current.clear();
  }, [entityType, entityId]);

  const canEditLinks = !readOnly && Boolean(onDocLinksChange);
  const canEditImages = !readOnly && Boolean(onAttachmentIdsChange) && typeof entityId === 'number' && entityId > 0;

  const handleAddLink = () => {
    if (!canEditLinks || !onDocLinksChange) return;
    const trimmedTitle = linkTitle.trim();
    const trimmedUrl = linkUrl.trim();
    if (!trimmedTitle) {
      setLinkError('请填写文档链接标题');
      return;
    }
    if (trimmedTitle.length > 120) {
      setLinkError('文档链接标题最多 120 字');
      return;
    }
    if (!isSafeClientDocUrl(trimmedUrl) || trimmedUrl.length > 2048) {
      setLinkError('文档链接仅支持不含账号信息的 http(s) 地址');
      return;
    }
    if (docLinks.length >= MAX_DOC_LINKS) {
      setLinkError(`最多添加 ${MAX_DOC_LINKS} 条文档链接`);
      return;
    }
    setLinkError(null);
    onDocLinksChange([...docLinks, { title: trimmedTitle, url: trimmedUrl }]);
    setLinkTitle('');
    setLinkUrl('');
  };

  const handleRemoveLink = (index: number) => {
    if (!canEditLinks || !onDocLinksChange) return;
    onDocLinksChange(docLinks.filter((_, idx) => idx !== index));
  };

  const handleSelectFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || !canEditImages || !onAttachmentIdsChange || !entityId) return;

    if (attachmentIdsRef.current.length + files.length > MAX_WORK_ITEM_ATTACHMENTS) {
      setUploadError(`最多上传 ${MAX_WORK_ITEM_ATTACHMENTS} 张图片附件`);
      return;
    }

    const targetType = entityType;
    const targetId = entityId;
    const session = activeTargetRef.current.session;
    const isStale = () =>
      !activeTargetRef.current.mounted ||
      activeTargetRef.current.session !== session ||
      activeTargetRef.current.entityType !== targetType ||
      activeTargetRef.current.entityId !== targetId;

    setUploading(true);
    setUploadError(null);
    const uploadedIds: string[] = [];
    const nextPreviews: Record<string, string> = {};
    const discardUploaded = () => {
      for (const id of uploadedIds) {
        unsavedUploadsRef.current.delete(id);
        void deleteWorkItemAttachmentBestEffort(id);
      }
    };
    const commitUploaded = () => {
      if (!uploadedIds.length) return;
      if (isStale()) {
        discardUploaded();
        return;
      }
      const merged = [...attachmentIdsRef.current];
      for (const id of uploadedIds) {
        if (!merged.includes(id)) merged.push(id);
      }
      setPreviewMap((prev) => ({ ...prev, ...nextPreviews }));
      onAttachmentIdsChange(merged);
    };

    try {
      for (const file of files) {
        if (isStale()) break;
        const res = await onUploadImage(targetType, targetId, file);
        if (isStale()) {
          void deleteWorkItemAttachmentBestEffort(res.id);
          break;
        }
        if (!uploadedIds.includes(res.id)) uploadedIds.push(res.id);
        nextPreviews[res.id] = res.previewUrl;
        unsavedUploadsRef.current.add(res.id);
      }
      commitUploaded();
    } catch (err: any) {
      if (isStale()) {
        discardUploaded();
        return;
      }
      setUploadError(err?.message || '图片上传失败，请重试');
      commitUploaded();
    } finally {
      if (!isStale()) setUploading(false);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    if (!onAttachmentIdsChange) return;
    onAttachmentIdsChange(attachmentIds.filter((item) => item !== id));
    if (unsavedUploadsRef.current.has(id)) {
      unsavedUploadsRef.current.delete(id);
      void deleteWorkItemAttachmentBestEffort(id);
    }
  };

  return (
    <section
      data-work-item-resources={entityType}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        border: NEUTRAL_BORDER,
        borderRadius: 8,
        background: IPD_OPS_TOKENS.surfaceMuted,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500 }}>
          <Link2 size={14} aria-hidden />
          <span>{title}</span>
        </div>
        {hint ? (
          <span style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>{hint}</span>
        ) : null}
      </div>

      {/* Document links */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 500, color: IPD_OPS_TOKENS.textSecondary }}>
          文档链接（{docLinks.length}/{MAX_DOC_LINKS}）
        </div>
        {docLinks.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {docLinks.map((link, index) => (
              <div
                key={`${link.url}-${index}`}
                data-doc-link-item="true"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 9px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 6,
                  background: IPD_OPS_TOKENS.surface,
                  fontSize: 12.5,
                }}
              >
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    color: IPD_OPS_TOKENS.brand,
                    textDecoration: 'none',
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={link.url}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{link.title}</span>
                  <ExternalLink size={12} aria-hidden style={{ flexShrink: 0 }} />
                </a>
                {canEditLinks ? (
                  <button
                    type="button"
                    aria-label={`删除文档链接 ${link.title}`}
                    onClick={() => handleRemoveLink(index)}
                    style={{
                      ...SECONDARY_BTN_STYLE,
                      height: 24,
                      padding: '0 6px',
                      fontSize: 11.5,
                      flexShrink: 0,
                    }}
                  >
                    <Trash2 size={12} aria-hidden />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无文档链接</div>
        )}

        {canEditLinks ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 2 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <Input
                type="text"
                aria-label="文档链接标题"
                placeholder="链接标题（如 设计评审纪要）"
                value={linkTitle}
                maxLength={120}
                onChange={(e) => {
                  setLinkTitle(e.target.value);
                  if (linkError) setLinkError(null);
                }}
                style={{ ...INPUT_STYLE, flex: '1 1 130px', minWidth: 120 }}
              />
              <Input
                type="url"
                aria-label="文档链接地址"
                placeholder="输入 http(s) 文档地址"
                value={linkUrl}
                maxLength={2048}
                onChange={(e) => {
                  setLinkUrl(e.target.value);
                  if (linkError) setLinkError(null);
                }}
                style={{ ...INPUT_STYLE, flex: '2 1 180px', minWidth: 160 }}
              />
              <button
                type="button"
                data-action="add-doc-link"
                onClick={handleAddLink}
                style={{ ...SECONDARY_BTN_STYLE, flexShrink: 0 }}
              >
                <Plus size={13} aria-hidden />
                添加链接
              </button>
            </div>
            {linkError ? (
              <div role="alert" style={{ fontSize: 12, color: IPD_OPS_TOKENS.danger }}>
                {linkError}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Image attachments */}
      {onAttachmentIdsChange || attachmentIds.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: NEUTRAL_BORDER }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: IPD_OPS_TOKENS.textSecondary }}>
              图片附件（{attachmentIds.length}/{MAX_WORK_ITEM_ATTACHMENTS}）
            </span>
            {canEditImages ? (
              <>
                <Input
                  ref={fileInputRef}
                  type="file"
                  accept={ALLOWED_WORK_ITEM_IMAGE_TYPES.join(',')}
                  multiple
                  aria-label="上传图片附件"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleSelectFiles(e)}
                />
                <button
                  type="button"
                  data-action="upload-work-item-image"
                  disabled={uploading || attachmentIds.length >= MAX_WORK_ITEM_ATTACHMENTS}
                  onClick={() => fileInputRef.current?.click()}
                  style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12 }}
                >
                  <Upload size={12} aria-hidden />
                  {uploading ? '上传中…' : '上传图片'}
                </button>
              </>
            ) : null}
          </div>
          {!entityId && !readOnly && onAttachmentIdsChange ? (
            <div style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
              登记后可在详情抽屉中上传并预览图片附件。
            </div>
          ) : null}
          {uploadError ? (
            <div role="alert" style={{ fontSize: 12, color: IPD_OPS_TOKENS.danger }}>
              {uploadError}
            </div>
          ) : null}
          {attachmentIds.length > 0 ? (
            <WorkItemImageGallery
              attachmentIds={attachmentIds}
              readOnly={!canEditImages}
              previewOverrides={previewMap}
              onRemove={handleRemoveAttachment}
              onLoadImageUrl={onLoadImageUrl}
            />
          ) : entityId ? (
            <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无图片附件</div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
