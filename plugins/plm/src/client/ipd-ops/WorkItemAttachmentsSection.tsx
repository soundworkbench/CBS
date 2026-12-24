import React, { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Alert, Input } from '@soundworkbench/workbench-kit/patterns';
import { ExternalLink, Eye, Link2, Plus, Trash2, Upload, X } from 'lucide-react';
import type { WorkItemDocLink } from '../../shared/ipd-ops/index';
import {
  ALLOWED_WORK_ITEM_IMAGE_TYPES,
  fetchWorkItemAttachmentBlobUrl,
  isSafeWorkItemDocUrl,
  MAX_WORK_ITEM_ATTACHMENTS,
  MAX_WORK_ITEM_DOC_LINKS,
  MAX_WORK_ITEM_IMAGE_BYTES,
  uploadWorkItemAttachment,
  type WorkItemAttachmentEntityType,
} from './workItemAttachmentApi';
import { INPUT_STYLE, IPD_OPS_TOKENS, NEUTRAL_BORDER, SECONDARY_BTN_STYLE } from './sharedStyles';

export interface WorkItemAttachmentThumbProps {
  id: string;
  previewUrl?: string;
  readOnly?: boolean;
  onRemove?: () => void;
  onOpenPreview?: (src: string, id: string) => void;
}

export function WorkItemAttachmentThumb({
  id,
  previewUrl,
  readOnly = true,
  onRemove,
  onOpenPreview,
}: WorkItemAttachmentThumbProps) {
  const [src, setSrc] = useState<string | null>(previewUrl ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (previewUrl) {
      setSrc(previewUrl);
      setFailed(false);
      return;
    }
    const controller = new AbortController();
    let createdUrl: string | undefined;
    setFailed(false);
    fetchWorkItemAttachmentBlobUrl(id, controller.signal)
      .then((url) => {
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSrc(null);
          setFailed(true);
        }
      });
    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [id, previewUrl]);

  return (
    <div
      data-work-item-attachment={id}
      style={{
        position: 'relative',
        width: 84,
        height: 84,
        borderRadius: 6,
        border: NEUTRAL_BORDER,
        background: IPD_OPS_TOKENS.surfaceMuted,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {src ? (
        <button
          type="button"
          aria-label={`预览图片附件 ${id.slice(0, 8)}`}
          data-action="preview-attachment"
          onClick={() => onOpenPreview?.(src, id)}
          style={{
            border: 0,
            padding: 0,
            margin: 0,
            width: '100%',
            height: '100%',
            background: 'transparent',
            cursor: 'pointer',
            display: 'block',
          }}
        >
          <img
            src={src}
            alt={`附件图片 ${id.slice(0, 8)}`}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        </button>
      ) : (
        <span style={{ fontSize: 11, color: IPD_OPS_TOKENS.textSecondary, textAlign: 'center', padding: 4 }}>
          {failed ? '加载失败' : '加载中…'}
        </span>
      )}
      {src && onOpenPreview ? (
        <span
          aria-hidden
          style={{
            position: 'absolute',
            left: 4,
            bottom: 4,
            padding: '2px 4px',
            borderRadius: 4,
            background: 'rgba(0, 0, 0, 0.55)',
            color: 'var(--primary-foreground)',
            display: 'inline-flex',
            alignItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <Eye size={11} />
        </span>
      ) : null}
      {!readOnly && onRemove ? (
        <button
          type="button"
          aria-label={`移除图片附件 ${id.slice(0, 8)}`}
          data-action="remove-attachment"
          onClick={onRemove}
          style={{
            position: 'absolute',
            top: 4,
            right: 4,
            width: 20,
            height: 20,
            borderRadius: 4,
            border: 0,
            background: 'rgba(0, 0, 0, 0.65)',
            color: 'var(--primary-foreground)',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
          }}
        >
          <Trash2 size={11} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export function AttachmentImageLightbox({
  preview,
  onClose,
}: {
  preview: { src: string; id: string } | null;
  onClose: () => void;
}) {
  if (!preview) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        aria-label="图片附件预览"
        data-attachment-lightbox="true"
        style={{ maxWidth: 'min(90vw, 760px)', padding: 16 }}
      >
        <DialogHeader>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <DialogTitle style={{ fontSize: 13 }}>
              图片预览 · {preview.id.slice(0, 8)}
            </DialogTitle>
            <button
              type="button"
              aria-label="关闭图片预览"
              onClick={onClose}
              style={{ ...SECONDARY_BTN_STYLE, height: 26, padding: '0 8px' }}
            >
              <X size={13} aria-hidden />
              关闭
            </button>
          </div>
        </DialogHeader>
        <img
          src={preview.src}
          alt={`图片附件预览 ${preview.id.slice(0, 8)}`}
          style={{ maxWidth: '100%', maxHeight: '70vh', objectFit: 'contain', borderRadius: 4 }}
        />
      </DialogContent>
    </Dialog>
  );
}

export interface WorkItemAttachmentsSectionProps {
  entityType: WorkItemAttachmentEntityType;
  entityId?: number;
  docLinks: WorkItemDocLink[];
  attachmentIds: string[];
  onDocLinksChange: (links: WorkItemDocLink[]) => void;
  onAttachmentIdsChange?: (ids: string[]) => void;
  readOnly?: boolean;
  allowAttachments?: boolean;
  title?: string;
  hint?: string;
  onUploadFile?: (
    entityType: WorkItemAttachmentEntityType,
    entityId: number,
    file: File,
  ) => Promise<{ id: string; dataUrl?: string }>;
}

export function WorkItemAttachmentsSection({
  entityType,
  entityId,
  docLinks,
  attachmentIds,
  onDocLinksChange,
  onAttachmentIdsChange,
  readOnly = false,
  allowAttachments = true,
  title = '文档链接与图片附件',
  hint,
  onUploadFile = uploadWorkItemAttachment,
}: WorkItemAttachmentsSectionProps) {
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ src: string; id: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canUpload = !readOnly && allowAttachments && typeof entityId === 'number' && entityId > 0 && Boolean(onAttachmentIdsChange);

  const handleAddLink = () => {
    const trimmedTitle = linkTitle.trim();
    const trimmedUrl = linkUrl.trim();
    if (!trimmedTitle) {
      setErrorMsg('请填写文档链接标题');
      return;
    }
    if (trimmedTitle.length > 120) {
      setErrorMsg('文档链接标题不能超过 120 个字符');
      return;
    }
    if (!isSafeWorkItemDocUrl(trimmedUrl)) {
      setErrorMsg('文档链接仅支持不含账号信息的 http(s) 地址');
      return;
    }
    if (docLinks.length >= MAX_WORK_ITEM_DOC_LINKS) {
      setErrorMsg(`最多支持添加 ${MAX_WORK_ITEM_DOC_LINKS} 条文档链接`);
      return;
    }
    setErrorMsg(null);
    onDocLinksChange([...docLinks, { title: trimmedTitle, url: trimmedUrl }]);
    setLinkTitle('');
    setLinkUrl('');
  };

  const handleRemoveLink = (index: number) => {
    setErrorMsg(null);
    onDocLinksChange(docLinks.filter((_, idx) => idx !== index));
  };

  const handleFilesSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || !canUpload || !entityId || !onAttachmentIdsChange) return;

    if (attachmentIds.length + files.length > MAX_WORK_ITEM_ATTACHMENTS) {
      setErrorMsg(`最多支持上传 ${MAX_WORK_ITEM_ATTACHMENTS} 张图片附件`);
      return;
    }
    for (const file of files) {
      if (!ALLOWED_WORK_ITEM_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_WORK_ITEM_IMAGE_TYPES)[number])) {
        setErrorMsg('仅支持 PNG、JPEG、WebP 格式图片');
        return;
      }
      if (!file.size || file.size > MAX_WORK_ITEM_IMAGE_BYTES) {
        setErrorMsg('单张图片大小须在 5 MB 以内');
        return;
      }
    }

    setErrorMsg(null);
    setUploading(true);
    try {
      const addedIds: string[] = [];
      const nextPreviews: Record<string, string> = {};
      for (const file of files) {
        const uploaded = await onUploadFile(entityType, entityId, file);
        addedIds.push(uploaded.id);
        if (uploaded.dataUrl) {
          nextPreviews[uploaded.id] = uploaded.dataUrl;
        }
      }
      if (Object.keys(nextPreviews).length > 0) {
        setLocalPreviews((prev) => ({ ...prev, ...nextPreviews }));
      }
      const deduped = Array.from(new Set([...attachmentIds, ...addedIds]));
      onAttachmentIdsChange(deduped);
    } catch (err: any) {
      setErrorMsg(err?.message || '图片附件上传失败，请重试');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveAttachment = (id: string) => {
    if (!onAttachmentIdsChange) return;
    setErrorMsg(null);
    onAttachmentIdsChange(attachmentIds.filter((item) => item !== id));
  };

  return (
    <section
      data-work-item-attachments={entityType}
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
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500, fontSize: 13 }}>
          <Link2 size={14} aria-hidden />
          <span>{title}</span>
        </div>
        {canUpload ? (
          <>
            <Input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              aria-label="选择图片附件"
              data-input="attachment-file"
              onChange={(e) => void handleFilesSelected(e)}
              style={{ display: 'none' }}
            />
            <button
              type="button"
              disabled={uploading}
              data-action="upload-attachment"
              onClick={() => fileInputRef.current?.click()}
              style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12 }}
            >
              <Upload size={13} aria-hidden />
              {uploading ? '上传中…' : '上传图片'}
            </button>
          </>
        ) : null}
      </div>

      {hint ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>{hint}</div>
      ) : null}

      {errorMsg ? (
        <div data-attachments-error="true">
          <Alert variant="destructive">{errorMsg}</Alert>
        </div>
      ) : null}

      {docLinks.length > 0 ? (
        <div data-doc-links-list="true" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {docLinks.map((link, index) => (
            <div
              key={`${link.url}-${index}`}
              data-doc-link-item={index}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '6px 10px',
                border: NEUTRAL_BORDER,
                borderRadius: 6,
                background: IPD_OPS_TOKENS.surface,
                fontSize: 12.5,
              }}
            >
              {isSafeWorkItemDocUrl(link.url) ? (
                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    color: IPD_OPS_TOKENS.textPrimary,
                    textDecoration: 'none',
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <ExternalLink size={12} aria-hidden style={{ color: IPD_OPS_TOKENS.textSecondary, flexShrink: 0 }} />
                  <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {link.title}
                  </span>
                </a>
              ) : (
                <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{link.title}</span>
              )}
              {!readOnly ? (
                <button
                  type="button"
                  aria-label={`删除文档链接 ${link.title}`}
                  data-action="remove-doc-link"
                  onClick={() => handleRemoveLink(index)}
                  style={{ ...SECONDARY_BTN_STYLE, height: 24, padding: '0 6px', fontSize: 11.5 }}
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

      {!readOnly ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <Input
            type="text"
            aria-label="文档链接标题"
            placeholder="文档标题（如：测试报告）"
            maxLength={120}
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
            style={{ ...INPUT_STYLE, flex: '1 1 140px', minWidth: 120 }}
          />
          <Input
            type="url"
            aria-label="文档链接地址"
            placeholder="输入文档链接地址（以 https 或 http 开头）"
            maxLength={2048}
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            style={{ ...INPUT_STYLE, flex: '2 1 200px', minWidth: 160 }}
          />
          <button
            type="button"
            data-action="add-doc-link"
            onClick={handleAddLink}
            style={{ ...SECONDARY_BTN_STYLE, height: 32, flexShrink: 0 }}
          >
            <Plus size={13} aria-hidden />
            添加链接
          </button>
        </div>
      ) : null}

      {allowAttachments && attachmentIds.length > 0 ? (
        <div data-attachment-thumbs="true" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {attachmentIds.map((id) => (
            <WorkItemAttachmentThumb
              key={id}
              id={id}
              previewUrl={localPreviews[id]}
              readOnly={readOnly}
              onRemove={() => handleRemoveAttachment(id)}
              onOpenPreview={(src, targetId) => setLightbox({ src, id: targetId })}
            />
          ))}
        </div>
      ) : null}

      <AttachmentImageLightbox preview={lightbox} onClose={() => setLightbox(null)} />
    </section>
  );
}
