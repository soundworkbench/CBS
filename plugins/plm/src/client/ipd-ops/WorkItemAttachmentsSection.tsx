import React, { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Input } from '@soundworkbench/workbench-kit/patterns';
import { ExternalLink, Link2, Paperclip, Plus, Trash2, X } from 'lucide-react';
import type { WorkItemDocLink } from '../../shared/ipd-ops/index';
import { getIpdOpsAuthHeaders } from './ipdOpsApi';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';

const WORK_ITEM_ATTACHMENT_DOMAIN = 'rd_work_items';
const MAX_DOC_LINKS = 20;
const MAX_WORK_ITEM_ATTACHMENTS = 20;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export function isSafeClientDocUrl(value: string): boolean {
  if (/[\s\\\u0000-\u001f\u007f]/.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const { protocol, hostname, username, password } = new URL(value);
    return (protocol === 'https:' || protocol === 'http:') && Boolean(hostname) && !username && !password;
  } catch {
    return false;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

async function defaultUploadWorkItemImage(
  entityType: 'task' | 'issue',
  entityId: number,
  file: File,
): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  const contentBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const filename = (file.name || `image.${file.type.slice(6) || 'png'}`).slice(0, 180);
  const response = await fetch('/api/workbenchShell:attachmentsRegister', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...getIpdOpsAuthHeaders(),
    },
    body: JSON.stringify({
      domain: WORK_ITEM_ATTACHMENT_DOMAIN,
      entityType,
      entityId: String(entityId),
      filename,
      mimeType: file.type,
      contentBase64,
      visibility: 'domain',
    }),
  });
  if (!response.ok) {
    let msg = `上传图片失败 (${response.status})`;
    try {
      const payload = await response.json();
      const errMsg = payload?.error?.message || payload?.message;
      if (typeof errMsg === 'string' && errMsg) msg = errMsg;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(msg);
  }
  const body = await response.json();
  const id = body?.data?.id ?? body?.id;
  if (typeof id !== 'string' || !id) {
    throw new Error('附件上传返回无效编号');
  }
  return id;
}

export function WorkItemAttachmentThumb({
  id,
  alt,
  removable = false,
  onRemove,
  onPreview,
}: {
  id: string;
  alt: string;
  removable?: boolean;
  onRemove?: () => void;
  onPreview?: (src: string, alt: string) => void;
}) {
  const [src, setSrc] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setSrc(undefined);
    fetch(`/api/workbenchShell:attachmentsGet?id=${encodeURIComponent(id)}`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: getIpdOpsAuthHeaders(),
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error('图片加载失败');
        return res.blob();
      })
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSrc(null);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  return (
    <div
      data-work-item-attachment={id}
      style={{
        position: 'relative',
        width: 84,
        height: 68,
        border: NEUTRAL_BORDER,
        borderRadius: 6,
        overflow: 'hidden',
        background: IPD_OPS_TOKENS.surfaceMuted,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {src ? (
        <button
          type="button"
          aria-label={`预览${alt}`}
          onClick={() => onPreview?.(src, alt)}
          style={{
            width: '100%',
            height: '100%',
            padding: 0,
            border: 0,
            background: 'transparent',
            cursor: 'pointer',
          }}
        >
          <img
            src={src}
            alt={alt}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        </button>
      ) : (
        <span style={{ fontSize: 11, color: IPD_OPS_TOKENS.textSecondary, padding: 4, textAlign: 'center' }}>
          {src === null ? '图片不可用' : '加载中…'}
        </span>
      )}
      {removable && onRemove ? (
        <button
          type="button"
          aria-label={`移除${alt}`}
          onClick={onRemove}
          style={{
            position: 'absolute',
            top: 2,
            right: 2,
            width: 20,
            height: 20,
            borderRadius: 4,
            border: NEUTRAL_BORDER,
            background: IPD_OPS_TOKENS.surface,
            color: IPD_OPS_TOKENS.textSecondary,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <X size={12} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

export interface WorkItemAttachmentsSectionProps {
  entityType: 'task' | 'issue';
  entityId?: number;
  docLinks: WorkItemDocLink[];
  onDocLinksChange: (next: WorkItemDocLink[]) => void;
  attachmentIds: string[];
  onAttachmentIdsChange?: (next: string[]) => void;
  readOnly?: boolean;
  allowImages?: boolean;
  title?: string;
  hint?: string;
  onUploadImage?: (file: File) => Promise<string>;
}

export function WorkItemAttachmentsSection({
  entityType,
  entityId,
  docLinks,
  onDocLinksChange,
  attachmentIds,
  onAttachmentIdsChange,
  readOnly = false,
  allowImages = true,
  title = '文档链接与图片附件',
  hint,
  onUploadImage,
}: WorkItemAttachmentsSectionProps) {
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canUploadImages = allowImages && !readOnly && Boolean(entityId) && Boolean(onAttachmentIdsChange);

  const handleAddLink = () => {
    const cleanTitle = linkTitle.trim();
    const cleanUrl = linkUrl.trim();
    if (!cleanTitle) {
      setErrorMsg('请填写文档链接标题');
      return;
    }
    if (cleanTitle.length > 120) {
      setErrorMsg('文档链接标题不能超过 120 个字符');
      return;
    }
    if (!isSafeClientDocUrl(cleanUrl) || cleanUrl.length > 2048) {
      setErrorMsg('文档链接仅支持不含账号信息的 http(s):// 地址');
      return;
    }
    if (docLinks.length >= MAX_DOC_LINKS) {
      setErrorMsg(`最多添加 ${MAX_DOC_LINKS} 条文档链接`);
      return;
    }
    setErrorMsg(null);
    onDocLinksChange([...docLinks, { title: cleanTitle, url: cleanUrl }]);
    setLinkTitle('');
    setLinkUrl('');
  };

  const handleRemoveLink = (index: number) => {
    onDocLinksChange(docLinks.filter((_, i) => i !== index));
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || !files.length || !entityId || !onAttachmentIdsChange) return;
    setErrorMsg(null);
    const remaining = MAX_WORK_ITEM_ATTACHMENTS - attachmentIds.length;
    if (remaining <= 0) {
      setErrorMsg(`最多上传 ${MAX_WORK_ITEM_ATTACHMENTS} 张图片附件`);
      return;
    }
    const queue = Array.from(files).slice(0, remaining);
    const nextIds = [...attachmentIds];
    setUploading(true);
    try {
      for (const file of queue) {
        if (!ALLOWED_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
          setErrorMsg('仅支持上传 PNG、JPEG 或 WebP 格式图片');
          continue;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          setErrorMsg('单张图片大小不能超过 5 MB');
          continue;
        }
        const id = onUploadImage
          ? await onUploadImage(file)
          : await defaultUploadWorkItemImage(entityType, entityId, file);
        if (!nextIds.includes(id)) nextIds.push(id);
      }
      onAttachmentIdsChange(nextIds);
    } catch (err: any) {
      setErrorMsg(err?.message || '上传图片附件失败');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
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
        background: IPD_OPS_TOKENS.surface,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <Link2 size={14} aria-hidden />
          <span>{title}</span>
        </div>
        {canUploadImages ? (
          <>
            <Input
              ref={fileInputRef}
              type="file"
              aria-label="选择图片附件"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              onChange={(e) => void handleFilesSelected(e.target.files)}
            />
            <button
              type="button"
              data-action="upload-work-item-image"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12 }}
            >
              <Paperclip size={13} aria-hidden />
              {uploading ? '上传中…' : '上传图片'}
            </button>
          </>
        ) : null}
      </div>

      {hint ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>{hint}</div>
      ) : null}

      {errorMsg ? (
        <div
          role="alert"
          data-attachments-error={entityType}
          style={{
            padding: '8px 10px',
            border: NEUTRAL_BORDER,
            borderRadius: 6,
            background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
            color: IPD_OPS_TOKENS.danger,
            fontSize: 12,
          }}
        >
          {errorMsg}
        </div>
      ) : null}

      {docLinks.length > 0 ? (
        <div data-doc-links-list={entityType} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {docLinks.map((link, idx) => (
            <div
              key={`${link.url}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '6px 10px',
                border: NEUTRAL_BORDER,
                borderRadius: 6,
                background: IPD_OPS_TOKENS.surfaceMuted,
                fontSize: 12.5,
              }}
            >
              {isSafeClientDocUrl(link.url) ? (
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
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Link2 size={12} aria-hidden style={{ flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{link.title}</span>
                  <ExternalLink size={12} aria-hidden style={{ color: IPD_OPS_TOKENS.textSecondary, flexShrink: 0 }} />
                </a>
              ) : (
                <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{link.title}</span>
              )}
              {!readOnly ? (
                <button
                  type="button"
                  aria-label={`删除文档链接 ${link.title}`}
                  onClick={() => handleRemoveLink(idx)}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: IPD_OPS_TOKENS.textSecondary,
                    cursor: 'pointer',
                    padding: 2,
                    display: 'inline-flex',
                    alignItems: 'center',
                  }}
                >
                  <Trash2 size={13} aria-hidden />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无文档链接</div>
      )}

      {!readOnly ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 1fr) minmax(150px, 1.6fr) auto', gap: 6 }}>
          <Input
            type="text"
            aria-label="文档链接标题"
            placeholder="文档标题"
            maxLength={120}
            value={linkTitle}
            onChange={(e) => setLinkTitle(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%' }}
          />
          <Input
            type="url"
            aria-label="文档链接地址"
            placeholder="输入文档网址（支持 http 或 https）"
            maxLength={2048}
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%' }}
          />
          <button
            type="button"
            data-action="add-doc-link"
            onClick={handleAddLink}
            style={{ ...SECONDARY_BTN_STYLE, height: 32, fontSize: 12 }}
          >
            <Plus size={13} aria-hidden />
            添加链接
          </button>
        </div>
      ) : null}

      {allowImages ? (
        attachmentIds.length > 0 ? (
          <div data-image-attachments-list={entityType} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {attachmentIds.map((id, idx) => (
              <WorkItemAttachmentThumb
                key={id}
                id={id}
                alt={`图片附件 ${idx + 1}`}
                removable={!readOnly && Boolean(onAttachmentIdsChange)}
                onRemove={() => onAttachmentIdsChange?.(attachmentIds.filter((item) => item !== id))}
                onPreview={(src, alt) => setPreview({ src, alt })}
              />
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
            {entityId ? '暂无图片附件（支持 PNG/JPEG/WebP，单张不超过 5 MB）' : '保存单据后可上传图片附件'}
          </div>
        )
      ) : null}

      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent style={{ maxWidth: '88vw' }}>
          <DialogHeader>
            <DialogTitle>{preview?.alt ?? '图片预览'}</DialogTitle>
          </DialogHeader>
          {preview ? (
            <img
              src={preview.src}
              alt={preview.alt}
              style={{ maxWidth: '82vw', maxHeight: '72vh', objectFit: 'contain', borderRadius: 6 }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
