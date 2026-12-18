import { errorText } from '../api/feedback';
import { formatFileSize } from '../ui/formatFileSize';
import React, { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import plmPart3dCardCss from '../styles/plm-part-3d-card.css?raw';
import { Box, Upload } from 'lucide-react';
import type { PlmPart, PlmVaultFile } from '../../shared/plm/index.js';
import {
  completePlmVaultChunkUpload,
  initPlmVaultChunkUpload,
  uploadPlmVaultChunk,
  uploadPlmVaultFile,
} from './plmApi.js';
import { is3dViewableFileName } from './viewer3d/fileTypes';
import type { Plm3dViewerFileRef } from './Plm3dViewerModal.js';

const DRAWER_DIRECT_3D_UPLOAD_LIMIT = 8 * 1024 * 1024;
const DRAWER_MAX_3D_UPLOAD_BYTES = 200 * 1024 * 1024;
const DRAWER_CHUNK_SIZE_BYTES = 2 * 1024 * 1024;
const PART_3D_CARD_STYLE_ID = 'swb-rd-plm-part-3d-card-styles';

function ensurePart3dCardStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(PART_3D_CARD_STYLE_ID);
  if (existing) {
    if (existing.textContent !== plmPart3dCardCss) existing.textContent = plmPart3dCardCss;
    return;
  }
  const style = document.createElement('style');
  style.id = PART_3D_CARD_STYLE_ID;
  style.textContent = plmPart3dCardCss;
  document.head.appendChild(style);
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('文件读取失败'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('读取本地 3D 文件失败'));
    reader.readAsDataURL(blob);
  });
}

function formatCompactBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return formatFileSize(bytes);
}

export function extract3dFormatTag(fileName: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  const ext = (m?.[1] ?? '3D').toUpperCase();
  if (ext === 'STP') return 'STEP';
  if (ext === 'IGS') return 'IGES';
  return ext;
}

export function sortAttached3dFiles(files: PlmVaultFile[]): PlmVaultFile[] {
  return [...files].sort((a, b) => {
    const aLatest = a.isLatest !== false ? 1 : 0;
    const bLatest = b.isLatest !== false ? 1 : 0;
    if (aLatest !== bLatest) return bLatest - aLatest;
    const aRel = a.lifecycle === '已发布' ? 1 : 0;
    const bRel = b.lifecycle === '已发布' ? 1 : 0;
    if (aRel !== bRel) return bRel - aRel;
    return Date.parse(b.uploadedAt || '') - Date.parse(a.uploadedAt || '');
  });
}

export function isDrawer3dUploadStillCurrent(params: {
  mounted: boolean;
  currentSeq: number;
  uploadSeq: number;
  activeSap: string;
  targetSap: string;
}): boolean {
  return (
    params.mounted &&
    params.currentSeq === params.uploadSeq &&
    params.activeSap === params.targetSap
  );
}

export interface PlmPart3dCardProps {
  part: PlmPart;
  attached3dFiles: PlmVaultFile[];
  canUpload?: boolean;
  onOpen3dViewer?: (file: Plm3dViewerFileRef) => void;
  onVault3dUploaded?: (file: PlmVaultFile) => void;
  onToast?: (msg: string) => void;
}

export function PlmPart3dCard({
  part,
  attached3dFiles,
  canUpload = true,
  onOpen3dViewer,
  onVault3dUploaded,
  onToast,
}: PlmPart3dCardProps) {
  const [uploading3d, setUploading3d] = useState(false);
  useLayoutEffect(() => {
    ensurePart3dCardStyles();
  }, []);
  const [upload3dLabel, setUpload3dLabel] = useState<string>('');
  const [upload3dError, setUpload3dError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef<boolean>(true);
  const activeSapRef = useRef<string>(part.sap);
  const uploadSeqRef = useRef<number>(0);

  activeSapRef.current = part.sap;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    uploadSeqRef.current += 1;
    setUpload3dError(null);
    setUpload3dLabel('');
    setUploading3d(false);
  }, [part.sap]);

  const primary3dFile = attached3dFiles[0] ?? null;

  const handleQuick3dFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (!picked) return;

    if (!is3dViewableFileName(picked.name)) {
      const msg = '仅支持 STEP / IGES / BREP / STL / OBJ 三维模型文件';
      setUpload3dError(msg);
      onToast?.(msg);
      return;
    }
    if (picked.size <= 0) {
      const msg = '3D 模型文件内容为空（0 字节），请选择有效的模型文件';
      setUpload3dError(msg);
      onToast?.(msg);
      return;
    }
    if (picked.size > DRAWER_MAX_3D_UPLOAD_BYTES) {
      const msg = '3D 模型文件不能超过 200MB';
      setUpload3dError(msg);
      onToast?.(msg);
      return;
    }

    const targetSap = part.sap;
    const seq = ++uploadSeqRef.current;
    const isStillCurrent = () =>
      isDrawer3dUploadStillCurrent({
        mounted: mountedRef.current,
        currentSeq: uploadSeqRef.current,
        uploadSeq: seq,
        activeSap: activeSapRef.current,
        targetSap,
      });

    setUpload3dError(null);
    setUploading3d(true);
    setUpload3dLabel('正在上传 3D 模型…');

    try {
      const baseMeta = {
        sapCode: targetSap,
        fileName: picked.name,
        fileCategory: 'step_3d' as const,
        cadTool:
          part.tool && String(part.tool) !== 'SAP' && String(part.tool) !== '采购标准件'
            ? String(part.tool)
            : 'SolidWorks',
        version: part.rev && /^[A-Za-z]+\.\d+/.test(part.rev) ? part.rev : 'A.1',
        mimeType: picked.type || 'application/octet-stream',
        note: '从物料详情抽屉直传 3D 模型',
      };

      let createdFile: PlmVaultFile;
      if (picked.size <= DRAWER_DIRECT_3D_UPLOAD_LIMIT) {
        const contentBase64 = await readBlobAsBase64(picked);
        if (!isStillCurrent()) return;
        const res = await uploadPlmVaultFile({
          ...baseMeta,
          contentBase64,
        });
        createdFile = res.file;
      } else {
        const requestedTotalChunks = Math.max(1, Math.ceil(picked.size / DRAWER_CHUNK_SIZE_BYTES));
        setUpload3dLabel(`分片上传初始化（共 ${requestedTotalChunks} 片）…`);
        const initRes = await initPlmVaultChunkUpload({
          ...baseMeta,
          totalSize: picked.size,
          totalChunks: requestedTotalChunks,
        });
        if (!isStillCurrent()) return;
        const serverChunkSize =
          typeof initRes.chunkSize === 'number' && initRes.chunkSize > 0
            ? initRes.chunkSize
            : DRAWER_CHUNK_SIZE_BYTES;
        const serverTotalChunks =
          typeof initRes.totalChunks === 'number' && initRes.totalChunks > 0
            ? initRes.totalChunks
            : requestedTotalChunks;
        for (let idx = 0; idx < serverTotalChunks; idx++) {
          if (!isStillCurrent()) return;
          const start = idx * serverChunkSize;
          const end =
            idx === serverTotalChunks - 1
              ? picked.size
              : Math.min(picked.size, start + serverChunkSize);
          const chunkBase64 = await readBlobAsBase64(picked.slice(start, end));
          if (!isStillCurrent()) return;
          await uploadPlmVaultChunk({
            uploadId: initRes.uploadId,
            chunkIndex: idx,
            chunkBase64,
          });
          if (!isStillCurrent()) return;
          const pct = Math.min(95, Math.round(((idx + 1) / serverTotalChunks) * 90) + 5);
          setUpload3dLabel(`分片上传 ${pct}%…`);
        }
        if (!isStillCurrent()) return;
        setUpload3dLabel('合并并校验 SHA-256…');
        const doneRes = await completePlmVaultChunkUpload(initRes.uploadId);
        createdFile = doneRes.file;
      }

      if (onVault3dUploaded) {
        onVault3dUploaded(createdFile);
      } else if (isStillCurrent()) {
        onOpen3dViewer?.(createdFile);
      }
    } catch (err) {
      if (!isStillCurrent()) return;
      const msg = errorText(err, '上传 3D 模型失败');
      setUpload3dError(msg);
      onToast?.(msg);
    } finally {
      if (isStillCurrent()) {
        setUploading3d(false);
        setUpload3dLabel('');
      }
    }
  };

  return (
    <>
      {canUpload && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".step,.stp,.iges,.igs,.brep,.stl,.obj"
          style={{ display: 'none' }}
          data-plm-part-3d-file-input={part.sap}
          onChange={(ev) => void handleQuick3dFileChange(ev)}
        />
      )}

      {primary3dFile && onOpen3dViewer ? (
        <div
          className="plm-drawer-3d-card"
          data-plm-part-3d-files="true"
          data-plm-part-3d-card="has-model"
          role="button"
          tabIndex={0}
          onClick={() => onOpen3dViewer(primary3dFile)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpen3dViewer(primary3dFile);
            }
          }}
        >
          <div className="plm-drawer-3d-card-main">
            <div className="plm-drawer-3d-icon" aria-hidden="true">
              <Box size={18} strokeWidth={1.8} />
            </div>
            <div className="plm-drawer-3d-info">
              <div className="plm-drawer-3d-title-row">
                <span className="plm-drawer-3d-format">
                  {extract3dFormatTag(primary3dFile.fileName)}
                </span>
                <span className="plm-drawer-3d-filename" title={primary3dFile.fileName}>
                  {primary3dFile.fileName}
                </span>
              </div>
              <div className="plm-drawer-3d-meta">
                <span className="plm-code">{primary3dFile.version}</span>
                <span
                  className={
                    primary3dFile.lifecycle === '已发布'
                      ? 'cs-badge cs-badge--success'
                      : 'cs-badge cs-badge--warning'
                  }
                >
                  <i className="cs-dot" />
                  {primary3dFile.lifecycle}
                </span>
                {primary3dFile.sizeBytes ? (
                  <span className="plm-muted">{formatCompactBytes(primary3dFile.sizeBytes)}</span>
                ) : null}
                {attached3dFiles.length > 1 && (
                  <span className="plm-muted">共 {attached3dFiles.length} 个 3D 文件</span>
                )}
              </div>
            </div>
            <button
              type="button"
              className="cs-btn cs-btn--primary plm-btn-sm plm-drawer-3d-cta"
              data-plm-part-3d-open={primary3dFile.fileId}
              onClick={(e) => {
                e.stopPropagation();
                onOpen3dViewer(primary3dFile);
              }}
            >
              打开 3D 看图 →
            </button>
          </div>

          {attached3dFiles.length > 1 && (
            <div className="plm-drawer-3d-extra" onClick={(e) => e.stopPropagation()}>
              {attached3dFiles.slice(1).map((vf) => (
                <div className="plm-drawer-3d-extra-row" key={vf.fileId}>
                  <span className="plm-drawer-3d-extra-name" title={vf.fileName}>
                    {vf.fileName}
                  </span>
                  <span className="plm-code" style={{ fontSize: 11 }}>
                    {vf.version}
                  </span>
                  <button
                    type="button"
                    className="cs-btn cs-btn--secondary plm-btn-xs"
                    data-plm-part-3d-open={vf.fileId}
                    onClick={() => onOpen3dViewer(vf)}
                  >
                    3D 看图
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="plm-drawer-3d-empty" data-plm-part-3d-card="empty">
          <div className="plm-drawer-3d-empty-row">
            <span className="plm-drawer-3d-empty-text">
              <Box size={14} strokeWidth={1.75} style={{ flexShrink: 0 }} />
              <span>暂未上传 3D 实体文件（支持 STEP / IGES / STL / OBJ）</span>
            </span>
            {canUpload && (
              <button
                type="button"
                className="cs-btn cs-btn--secondary plm-btn-sm plm-drawer-3d-upload-btn"
                data-plm-part-3d-upload={part.sap}
                disabled={uploading3d}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} strokeWidth={1.85} />
                <span>{uploading3d ? upload3dLabel || '上传中…' : '上传 3D 模型并预览'}</span>
              </button>
            )}
          </div>
          {upload3dError && (
            <div className="plm-drawer-3d-empty-err" role="alert">
              {upload3dError}
            </div>
          )}
        </div>
      )}
    </>
  );
}
