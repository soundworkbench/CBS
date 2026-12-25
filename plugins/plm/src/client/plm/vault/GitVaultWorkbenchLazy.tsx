import {
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Box, ChevronDown, ChevronRight, Cpu, FileText, Layers, type LucideIcon } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkbenchCapabilities } from '../../access-control/AccessControlContext';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';
import { RdSelect } from '../../ui/RdSelect';
import { Overlay } from '../../ui/Overlay';
import { encryptedUpload, readBlobAsBase64 } from './vaultShared.js';
import {
  canAccessDlpCenter,
  canPublishBaseline,
  canSignoffParty,
  canWriteGitVault,
  classifyVaultDomain,
  commitPlmVaultFile,
  createPlmVaultBranch,
  createPlmVaultMergeRequest,
  decidePlmVaultMergeRequest,
  fetchPlmVaultBranchDiff,
  fetchPlmVaultSecurityPosture,
  fetchPlmVaultSpaceOverview,
  findBranchForBaselineTag,
  formatConfidentialityLabel,
  formatFriendlyVaultError,
  formatMergeStatusLabel,
  formatRoleChineseLabel,
  isEncryptedUploadBlockedError,
  lockPlmVaultFile,
  pickLatestBaselineTag,
  publishPlmVaultMergeRequest,
  SIGNOFF_PARTY_META,
  signoffPlmVaultMergeRequest,
  unlockPlmVaultFile,
  validateVaultUploadContent,
  VAULT_DOMAIN_META,
  type VaultBinaryDecisionValue,
  type VaultBranchDiffResponse,
  type VaultConfidentiality,
  type VaultDomainKey,
  type VaultLockRecord,
  type VaultMergeRequestRecord,
  type VaultSecurityPostureResponse,
  type VaultSignoffParty,
  type VaultSpaceOverviewResponse,
} from './gitVaultClientApi.js';

export type GitVaultWorkbenchMode =
  | 'version_space'
  | 'merge_review'
  | 'history_baseline'
  | 'dlp_guard';

export interface GitVaultWorkbenchLazyProps {
  mode: GitVaultWorkbenchMode;
  onLibraryChange?: (state: BranchLibrary) => void;
  canWrite?: boolean;
  defaultSpaceKey?: string;
  defaultPackageCode?: string;
  onToast?: (msg: string) => void;
}

const VAULT_DOMAIN_ICONS: Record<VaultDomainKey, LucideIcon> = {
  structure: Box,
  hardware: Cpu,
  firmware: FileText,
  process_bom: Layers,
};

export interface BranchLibrary {
  name: string;
  rows: TreeFileRow[];
  busy: boolean;
  error: string | null;
  toggleLock: (path: string) => void;
  upload: (path?: string) => void;
}

function branchLabel(name: string) {
  return name === 'main' ? '正式主线' : name;
}

export interface TreeFileRow {
  path: string;
  domain: VaultDomainKey;
  versionLabel: string;
  lock: VaultLockRecord | null;
  changeStatus?: 'A' | 'M' | 'D';
}

const DEFAULT_SPACE_KEY = 'product-main';
const LIST_ONLY_MODES = ['list'] as const;

interface DlpAuditRow {
  event: string;
  count: number;
  result: string;
}

interface TagEntryRow {
  path: string;
  oid: string;
}

const DLP_AUDIT_COLUMNS: readonly CollectionColumnOption<DlpAuditRow>[] = [
  {
    key: 'event',
    label: '审计项目',
    primary: true,
    pinned: 'left',
    minWidth: 180,
    filter: true,
    render: (row) => <span>{row.event}</span>,
  },
  {
    key: 'count',
    label: '统计次数',
    align: 'right',
    width: 112,
    minWidth: 96,
    filter: true,
    filterValueGetter: (row) => row.count,
    render: (row) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.count}</span>,
  },
  {
    key: 'result',
    label: '安全态势说明',
    minWidth: 200,
    filter: true,
    render: (row) => <span>{row.result}</span>,
  },
];

const TAG_ENTRY_COLUMNS: readonly CollectionColumnOption<TagEntryRow>[] = [
  {
    key: 'domain',
    label: '专业域',
    width: 112,
    minWidth: 96,
    filter: true,
    filterValueGetter: (entry) =>
      VAULT_DOMAIN_META.find((d) => d.key === classifyVaultDomain(entry.path))?.label ?? '结构',
    render: (entry) => {
      const domain = VAULT_DOMAIN_META.find((d) => d.key === classifyVaultDomain(entry.path));
      return <StatusPill tone="quiet">{domain?.label ?? '结构'}</StatusPill>;
    },
  },
  {
    key: 'path',
    label: '受控文件路径',
    primary: true,
    pinned: 'left',
    minWidth: 220,
    filter: true,
    render: (entry) => <span>{entry.path}</span>,
  },
  {
    key: 'oid',
    label: '快照标识',
    width: 148,
    minWidth: 120,
    filter: true,
    filterValueGetter: (entry) => shortSnapshotCode(entry.oid),
    render: (entry) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{shortSnapshotCode(entry.oid)}</span>,
  },
];

function formatIsoShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function shortSnapshotCode(raw?: string | null): string {
  if (!raw) return '初始状态';
  return `快照 ${raw.slice(0, 8)}`;
}

const sectionBarStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  flexWrap: 'wrap',
  padding: '10px 16px',
  borderBottom: '1px solid var(--sw-border)',
  background: 'var(--sw-surface)',
};

const panelBodyStyle: React.CSSProperties = {
  padding: '14px 16px 20px',
  display: 'flex',
  flexDirection: 'column',
  gap: 14,
};

const flatBoxStyle: React.CSSProperties = {
  border: '1px solid var(--sw-border)',
  borderRadius: 8,
  background: 'var(--sw-surface)',
  padding: 14,
};

const mutedBoxStyle: React.CSSProperties = {
  border: '1px solid var(--sw-border)',
  borderRadius: 8,
  background: 'var(--sw-muted-surface)',
  padding: 12,
};

const inputStyle: React.CSSProperties = {
  height: 32,
  padding: '0 10px',
  borderRadius: 6,
  border: '1px solid var(--sw-border)',
  background: 'var(--sw-surface)',
  color: 'var(--sw-text)',
  fontSize: 13,
  minWidth: 160,
};

const textareaStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 72,
  padding: '8px 10px',
  borderRadius: 6,
  border: '1px solid var(--sw-border)',
  background: 'var(--sw-surface)',
  color: 'var(--sw-text)',
  fontSize: 13,
  resize: 'vertical',
};

export function GitVaultWorkbenchLazy({
  mode,
  onLibraryChange,
  canWrite: canWriteProp,
  defaultSpaceKey = DEFAULT_SPACE_KEY,
  defaultPackageCode,
  onToast,
}: GitVaultWorkbenchLazyProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const capCtx = useWorkbenchCapabilities();
  const roles = capCtx?.roles ?? [];
  const isAdmin = Boolean(capCtx?.isAdmin);
  const canManageAccess = Boolean(capCtx?.capabilities?.canManageAccess);
  const canManageVault = Boolean(capCtx?.capabilities?.canManageVault);
  const canWriteWorkbench = Boolean(capCtx?.capabilities?.canWriteWorkbench);
  const computedCanWrite = useMemo(
    () => canWriteGitVault({ isAdmin, canManageAccess, canWriteWorkbench, roles }),
    [isAdmin, canManageAccess, canWriteWorkbench, roles],
  );
  const canWrite = canWriteProp ?? computedCanWrite;
  const canViewDlp = useMemo(
    () => canAccessDlpCenter({ canManageAccess, isAdmin, roles }),
    [canManageAccess, isAdmin, roles],
  );
  const canPublish = useMemo(
    () =>
      canWrite &&
      canPublishBaseline({ isAdmin, canManageAccess, canManageVault, canWriteWorkbench, roles }),
    [canWrite, isAdmin, canManageAccess, canManageVault, canWriteWorkbench, roles],
  );

  const [spaceKey, setSpaceKey] = useState<string>(defaultSpaceKey);
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const selectedBranchRef = useRef<string>(selectedBranch);
  selectedBranchRef.current = selectedBranch;
  const [overview, setOverview] = useState<VaultSpaceOverviewResponse | null>(null);
  const [branchDiff, setBranchDiff] = useState<VaultBranchDiffResponse | null>(null);
  const [posture, setPosture] = useState<VaultSecurityPostureResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Version space dialogs & local committed files cache
  const [branchModalOpen, setBranchModalOpen] = useState<boolean>(false);
  const [newBranchName, setNewBranchName] = useState<string>('');
  const [newBranchBase, setNewBranchBase] = useState<string>('main');
  const [newBranchPackageCode, setNewBranchPackageCode] = useState<string>('');
  const [newBranchDesc, setNewBranchDesc] = useState<string>('');

  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [uploadFilePath, setUploadFilePath] = useState<string>('');
  const [uploadPackageCode, setUploadPackageCode] = useState<string>('');
  const [uploadMessage, setUploadMessage] = useState<string>('');
  const [uploadConfidentiality, setUploadConfidentiality] = useState<VaultConfidentiality>('internal');
  const [uploadContentText, setUploadContentText] = useState<string>('');
  const [uploadContentBase64, setUploadContentBase64] = useState<string | undefined>(undefined);
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [readingFile, setReadingFile] = useState<boolean>(false);
  const [uploadReadError, setUploadReadError] = useState<string | null>(null);
  const uploadReadSeqRef = useRef<number>(0);
  const [encryptedBlockBanner, setEncryptedBlockBanner] = useState<string | null>(null);
  const [sessionFiles, setSessionFiles] = useState<Record<string, string[]>>({});

  const [collapsedDomains, setCollapsedDomains] = useState<Record<VaultDomainKey, boolean>>({
    structure: false,
    hardware: false,
    firmware: false,
    process_bom: false,
  });

  // Merge review states
  const [selectedMrCode, setSelectedMrCode] = useState<string | null>(null);
  const [mrModalOpen, setMrModalOpen] = useState<boolean>(false);
  const [mrTitle, setMrTitle] = useState<string>('');
  const [mrSourceBranch, setMrSourceBranch] = useState<string>('');
  const [mrTargetBranch, setMrTargetBranch] = useState<string>('main');
  const [mrDesc, setMrDesc] = useState<string>('');
  const [mrLiveDiff, setMrLiveDiff] = useState<VaultBranchDiffResponse | null>(null);
  const [publishTagInput, setPublishTagInput] = useState<string>('');

  // History baseline states
  const [freezing, setFreezing] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagEntries, setTagEntries] = useState<Array<{ path: string; oid: string }>>([]);

  const overviewSeq = useRef(0);
  const loadOverview = useCallback(
    async (targetSpace: string, tag?: string) => {
      const seq = ++overviewSeq.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        let res = await fetchPlmVaultSpaceOverview({ spaceKey: targetSpace, tag });
        if (mode === 'version_space' && !tag && !res.tagSnapshot && res.baselineTags.length > 0) {
          const mainHeadOid = res.branches.find((b) => b.branch_name === 'main')?.head_oid ?? null;
          const latestTag = pickLatestBaselineTag(res.baselineTags, mainHeadOid);
          if (latestTag) {
            try {
              const hydrated = await fetchPlmVaultSpaceOverview({
                spaceKey: targetSpace,
                tag: latestTag.tagName,
              });
              if (hydrated.tagSnapshot) {
                res = hydrated;
              } else {
                const diffSnap = await fetchPlmVaultBranchDiff({
                  spaceKey: targetSpace,
                  tag: latestTag.tagName,
                });
                if (diffSnap.entries?.length) {
                  res = {
                    ...hydrated,
                    tagSnapshot: {
                      tagName: diffSnap.tagName || latestTag.tagName,
                      entries: diffSnap.entries.map((entry) => ({
                        path: entry.path,
                        oid: entry.blobOid,
                        lfsPointer: entry.lfsPointer,
                      })),
                    },
                  };
                }
              }
            } catch {
              // Keep base overview if latest baseline snapshot hydration fails
            }
          }
        }
        if (seq !== overviewSeq.current) return;
        if (!res?.branches || !res.mergeRequests || !res.baselineTags) throw new Error('版本服务暂不可用');
        setOverview(res);
        if (res.tagSnapshot?.entries) {
          setTagEntries(res.tagSnapshot.entries.map((e) => ({ path: e.path, oid: e.oid })));
        }
        if (res.branches.length > 0 && !res.branches.some((b) => b.branch_name === selectedBranchRef.current)) {
          setSelectedBranch(res.branches[0].branch_name);
        }
        if (res.mergeRequests.length > 0 && !selectedMrCode) {
          setSelectedMrCode(res.mergeRequests[0].mr_code);
        }
        if (res.baselineTags.length > 0 && !selectedTag) {
          setSelectedTag(res.baselineTags[0].tagName);
        }
      } catch (err) {
        if (seq === overviewSeq.current) setErrorMsg(formatFriendlyVaultError(err, '加载受控版本空间失败，请重试'));
      } finally {
        if (seq === overviewSeq.current) setLoading(false);
      }
    },
    [mode, selectedMrCode, selectedTag],
  );

  useEffect(() => {
    if (mode === 'dlp_guard') {
      if (!canViewDlp) return;
      setLoading(true);
      setErrorMsg(null);
      fetchPlmVaultSecurityPosture({ spaceKey })
        .then((res) => setPosture(res))
        .catch((err) => setErrorMsg(formatFriendlyVaultError(err, '加载防泄密安全态势失败')))
        .finally(() => setLoading(false));
      return;
    }
    void loadOverview(spaceKey, mode === 'history_baseline' ? (selectedTag ?? undefined) : undefined);
  }, [mode, spaceKey, canViewDlp, loadOverview, selectedTag]);

  // Fetch diff for non-main branch in version_space so user sees branch files
  useEffect(() => {
    if (mode !== 'version_space' || !overview?.engine?.available) {
      setBranchDiff(null);
      return;
    }
    if (!selectedBranch || selectedBranch === 'main') {
      setBranchDiff(null);
      return;
    }
    let active = true;
    setBranchDiff(null);
    fetchPlmVaultBranchDiff({ spaceKey, sourceBranch: selectedBranch, targetBranch: 'main' })
      .then(res => { if (active) setBranchDiff({ ...res, sourceBranch: selectedBranch }); })
      .catch(() => { if (active) setErrorMsg('设计分支文件加载失败'); });
    return () => { active = false; };
  }, [mode, spaceKey, selectedBranch, overview?.engine?.available]);

  const activeMr: VaultMergeRequestRecord | null = useMemo(() => {
    const list = overview?.mergeRequests ?? [];
    if (!list.length) return null;
    return list.find((m) => m.mr_code === selectedMrCode) ?? list[0];
  }, [overview?.mergeRequests, selectedMrCode]);

  useEffect(() => {
    if (mode !== 'merge_review' || !activeMr) {
      setMrLiveDiff(null);
      return;
    }
    if ((activeMr.diff_summary_json?.files?.length ?? 0) > 0) {
      setMrLiveDiff(null);
      return;
    }
    fetchPlmVaultBranchDiff({
      spaceKey: activeMr.space_key || spaceKey,
      sourceBranch: activeMr.source_branch,
      targetBranch: activeMr.target_branch || 'main',
    })
      .then((res) => setMrLiveDiff(res))
      .catch(() => setMrLiveDiff(null));
  }, [mode, activeMr, spaceKey]);

  const spaceOptions = useMemo(() => {
    const set = new Set<string>([spaceKey, DEFAULT_SPACE_KEY]);
    for (const b of overview?.branches ?? []) {
      if (b.space_key) set.add(b.space_key);
    }
    return [...set].map((k) => ({ value: k, label: k === DEFAULT_SPACE_KEY ? '产品空间' : k }));
  }, [overview?.branches, spaceKey]);

  const branchOptions = useMemo(() => {
    const list = overview?.branches ?? [];
    if (list.length === 0) return [{ value: 'main', label: '正式主线' }];
    return list.map((b) => ({
      value: b.branch_name,
      label: branchLabel(b.branch_name),
    }));
  }, [overview?.branches]);

  const activeBranchRecord = useMemo(
    () => (overview?.branches ?? []).find((b) => b.branch_name === selectedBranch) ?? null,
    [overview?.branches, selectedBranch],
  );

  // Build unified 4-domain file list for version_space
  const groupedDomainFiles = useMemo(() => {
    const lockMap = new Map<string, VaultLockRecord>();
    for (const l of overview?.activeLocks ?? []) {
      lockMap.set(l.file_path, l);
    }
    const fileMap = new Map<string, TreeFileRow>();
    const addPath = (filePath: string, versionLabel: string, changeStatus?: 'A' | 'M' | 'D') => {
      if (!filePath.trim()) return;
      const existing = fileMap.get(filePath);
      fileMap.set(filePath, {
        path: filePath,
        domain: classifyVaultDomain(filePath),
        versionLabel: existing?.versionLabel || versionLabel,
        lock: lockMap.get(filePath) ?? null,
        changeStatus: changeStatus ?? existing?.changeStatus,
      });
    };

    for (const entry of overview?.tagSnapshot?.entries ?? []) {
      addPath(entry.path, overview?.tagSnapshot?.tagName || '基线版');
    }
    for (const diffFile of branchDiff?.sourceBranch === selectedBranch ? branchDiff.files ?? [] : []) {
      if (diffFile.status === 'D') {
        fileMap.delete(diffFile.path);
      } else {
        addPath(diffFile.path, `${selectedBranch} 修订`, diffFile.status);
      }
    }
    for (const lock of overview?.activeLocks ?? []) {
      if (!lock.branch_name || lock.branch_name === selectedBranch || selectedBranch === 'main') {
        addPath(lock.file_path, `${branchLabel(lock.branch_name || selectedBranch)} 检出`);
      }
    }
    for (const f of sessionFiles[selectedBranch] ?? []) {
      addPath(f, `${branchLabel(selectedBranch)} 最新`);
    }

    const groups: Record<VaultDomainKey, TreeFileRow[]> = {
      structure: [],
      hardware: [],
      firmware: [],
      process_bom: [],
    };
    for (const row of fileMap.values()) {
      groups[row.domain].push(row);
    }
    return groups;
  }, [overview?.activeLocks, overview?.tagSnapshot, branchDiff, selectedBranch, sessionFiles]);

  const handleCreateBranch = async () => {
    const cleanName = newBranchName.trim();
    if (!cleanName) {
      onToast?.('请填写新设计分支名称');
      return;
    }
    const resolvedPackageCode =
      newBranchPackageCode.trim() ||
      activeBranchRecord?.package_code?.trim() ||
      defaultPackageCode?.trim() ||
      spaceKey;
    setBusyKey('create_branch');
    try {
      const res = await createPlmVaultBranch({
        spaceKey,
        branchName: cleanName,
        baseBranch: newBranchBase || 'main',
        packageCode: resolvedPackageCode,
        description: newBranchDesc.trim(),
      });
      const createdBranchName = res.branch?.branch_name || cleanName;
      setBranchModalOpen(false);
      setNewBranchName('');
      setNewBranchPackageCode('');
      setNewBranchDesc('');
      selectedBranchRef.current = createdBranchName;
      setSelectedBranch(createdBranchName);
      onToast?.(`已创建设计分支 ${createdBranchName}`);
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, '新建设计分支失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLock = async (row: TreeFileRow) => {
    setBusyKey(`lock:${row.path}`);
    try {
      if (row.lock) {
        await unlockPlmVaultFile({
          spaceKey,
          filePath: row.path,
          lockToken: row.lock.lock_token,
        });
        onToast?.(`已释放 ${row.path} 的独占锁定`);
      } else {
        await lockPlmVaultFile({
          spaceKey,
          branchName: selectedBranch,
          filePath: row.path,
          reason: `在设计分支 ${selectedBranch} 检出编辑`,
        });
        onToast?.(`已独占检出锁定 ${row.path}`);
      }
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, row.lock ? '释放锁定失败' : '检出锁定失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const uploadValidation = useMemo(
    () =>
      validateVaultUploadContent({
        filePath: uploadFilePath,
        readingFile,
        contentBase64: uploadContentBase64,
        contentText: uploadContentText,
      }),
    [uploadFilePath, readingFile, uploadContentBase64, uploadContentText],
  );

  const handleOpenUploadForPath = (targetPath = '') => {
    uploadReadSeqRef.current += 1;
    setEncryptedBlockBanner(null);
    setUploadFilePath(targetPath);
    setUploadPackageCode(
      activeBranchRecord?.package_code?.trim() || defaultPackageCode?.trim() || spaceKey,
    );
    setUploadMessage('');
    setUploadContentText('');
    setUploadContentBase64(undefined);
    setUploadFileName('');
    setReadingFile(false);
    setUploadReadError(null);
    setUploadModalOpen(true);
  };

  const handleUploadFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const seq = ++uploadReadSeqRef.current;
    const file = e.target.files?.[0];
    if (!file) {
      setUploadContentBase64(undefined);
      setUploadFileName('');
      setReadingFile(false);
      setUploadReadError(null);
      return;
    }
    setUploadContentBase64(undefined);
    setUploadContentText('');
    setUploadFileName(file.name);
    setUploadReadError(null);
    if (file.size === 0) {
      setReadingFile(false);
      const emptyMsg = '所选文件为空（0 字节），请选择包含真实内容的明文受控文件';
      setUploadReadError(emptyMsg);
      onToast?.(emptyMsg);
      return;
    }
    setReadingFile(true);
    try {
      if (await encryptedUpload(file)) {
        if (seq === uploadReadSeqRef.current) {
          setUploadReadError('请重新选择明文文件');
          setEncryptedBlockBanner('检测到加密文件头，请在授权终端导出明文受控版后重传');
        }
        return;
      }
      if (seq !== uploadReadSeqRef.current) return;
      setEncryptedBlockBanner(null);
      const b64 = await readBlobAsBase64(file);
      if (uploadReadSeqRef.current !== seq) return;
      if (!b64) {
        setUploadContentBase64(undefined);
        const emptyMsg = '所选文件为空（0 字节），请选择包含真实内容的明文受控文件';
        setUploadReadError(emptyMsg);
        onToast?.(emptyMsg);
        return;
      }
      setUploadContentBase64(b64);
      if (!uploadFilePath.trim()) {
        setUploadFilePath(file.name);
      }
    } catch {
      if (uploadReadSeqRef.current !== seq) return;
      setUploadContentBase64(undefined);
      setUploadReadError('读取本地文件失败，请重新选择文件');
      onToast?.('读取本地文件失败');
    } finally {
      if (uploadReadSeqRef.current === seq) {
        setReadingFile(false);
      }
    }
  };

  const handleSubmitNewVersion = async () => {
    const cleanPath = uploadFilePath.trim();
    const cleanMsg = uploadMessage.trim();
    if (!cleanPath || !cleanMsg) {
      onToast?.('请填写受控文件路径与版本说明');
      return;
    }
    const contentCheck = validateVaultUploadContent({
      filePath: cleanPath,
      readingFile,
      contentBase64: uploadContentBase64,
      contentText: uploadContentText,
    });
    if (!contentCheck.valid) {
      onToast?.(contentCheck.reason || '请提供真实文件内容后再提交');
      return;
    }
    const resolvedPackageCode =
      uploadPackageCode.trim() ||
      activeBranchRecord?.package_code?.trim() ||
      defaultPackageCode?.trim() ||
      spaceKey;
    setBusyKey('commit_file');
    setEncryptedBlockBanner(null);
    try {
      await commitPlmVaultFile({
        spaceKey,
        branchName: selectedBranch,
        filePath: cleanPath,
        message: cleanMsg,
        packageCode: resolvedPackageCode,
        expectedHeadOid: activeBranchRecord?.head_oid ?? undefined,
        confidentiality: uploadConfidentiality,
        contentBase64: uploadContentBase64,
        contentText: uploadContentBase64 ? undefined : uploadContentText,
      });
      setSessionFiles(prev => ({ ...prev,
        [selectedBranch]: [...new Set([...(prev[selectedBranch] ?? []), cleanPath])],
      }));
      setUploadModalOpen(false);
      onToast?.(`已提交新版受控文件 ${cleanPath}`);
      await loadOverview(spaceKey);
    } catch (err) {
      if (isEncryptedUploadBlockedError(err)) {
        setEncryptedBlockBanner(formatFriendlyVaultError(err, '检测到终端加密文件头，已拦截入库'));
      } else {
        onToast?.(formatFriendlyVaultError(err, '上传新版失败'));
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateMergeRequest = async () => {
    const src = mrSourceBranch.trim();
    const title = mrTitle.trim();
    if (!src || !title) {
      onToast?.('请选择源设计分支并填写评审标题');
      return;
    }
    setBusyKey('create_mr');
    try {
      const res = await createPlmVaultMergeRequest({
        spaceKey,
        sourceBranch: src,
        targetBranch: mrTargetBranch || 'main',
        title,
        description: mrDesc.trim(),
      });
      setMrModalOpen(false);
      setMrTitle('');
      setMrDesc('');
      if (res.mergeRequest?.mr_code) {
        setSelectedMrCode(res.mergeRequest.mr_code);
      }
      onToast?.(`已创建合并评审单 ${res.mergeRequest?.mr_code ?? ''}`);
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, '创建合并评审单失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleBinaryDecision = async (
    mr: VaultMergeRequestRecord,
    filePath: string,
    decision: VaultBinaryDecisionValue,
  ) => {
    setBusyKey(`decide:${mr.mr_code}:${filePath}`);
    try {
      await decidePlmVaultMergeRequest({
        mrCode: mr.mr_code,
        filePath,
        decision,
        expectedLockVersion: mr.lock_version,
      });
      onToast?.(`已保存 ${filePath} 裁决：${decision === 'take_branch' ? '采用分支新版' : '保留主线'}`);
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, '保存文件裁决失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSignoff = async (
    mr: VaultMergeRequestRecord,
    party: VaultSignoffParty,
    decision: 'approved' | 'rejected',
  ) => {
    setBusyKey(`signoff:${mr.mr_code}:${party}`);
    try {
      await signoffPlmVaultMergeRequest({
        mrCode: mr.mr_code,
        party,
        decision,
        comment: decision === 'approved' ? '确认通过' : '需补充修改',
        expectedLockVersion: mr.lock_version,
      });
      const partyLabel = SIGNOFF_PARTY_META.find((p) => p.party === party)?.label ?? '会签';
      onToast?.(`已完成「${partyLabel}」会签：${decision === 'approved' ? '通过' : '退回'}`);
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, '提交四方会签失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handlePublishBaseline = async (mr: VaultMergeRequestRecord) => {
    const tag = publishTagInput.trim();
    if (!tag) {
      onToast?.('请输入正式基线版本号（例如 V1.0.0）');
      return;
    }
    setBusyKey(`publish:${mr.mr_code}`);
    try {
      await publishPlmVaultMergeRequest({
        mrCode: mr.mr_code,
        baselineTag: tag,
        message: `发布冻结基线 ${tag}`,
        expectedTargetHeadOid: mr.target_head_oid ?? undefined,
        expectedLockVersion: mr.lock_version,
      });
      setPublishTagInput('');
      setFreezing(false);
      setSelectedTag(tag);
      onToast?.(`已发布冻结基线 ${tag}`);
      await loadOverview(spaceKey);
    } catch (err) {
      onToast?.(formatFriendlyVaultError(err, '发布冻结基线失败'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectBaselineTag = (tagName: string) => {
    setTagEntries([]);
    setSelectedTag(tagName);
  };

  React.useLayoutEffect(() => {
    if (!onLibraryChange) return;
    const rows = Object.values(groupedDomainFiles).flat();
    const pending = selectedBranch !== 'main' && branchDiff?.sourceBranch !== selectedBranch;
    onLibraryChange({
      name: selectedBranch, rows: pending ? [] : rows, busy: loading || !!busyKey || pending, error: errorMsg,
      upload: handleOpenUploadForPath,
      toggleLock: path => {
        if (!canWrite || busyKey || pending) return;
        void handleToggleLock(rows.find(row => row.path === path) ?? {
          path, domain: classifyVaultDomain(path), lock: null, versionLabel: '',
        });
      },
    });
  }, [onLibraryChange, selectedBranch, groupedDomainFiles, branchDiff, loading, busyKey, errorMsg,
    canWrite, spaceKey, activeBranchRecord, defaultPackageCode]);

  // Shared top bar
  const engineAvailable = mode === 'dlp_guard' ? posture?.engine?.available : overview?.engine?.available;

  const renderTopBar = () => (
    <div style={sectionBarStyle} data-vault-workbench-topbar="true">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <span
            style={{
              fontSize: 12,
              color: 'var(--sw-muted-text)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            受控产品空间
          </span>
          <RdSelect
            aria-label="选择受控产品空间"
            data-vault-space-select="true"
            style={{ minWidth: 148, width: 'auto', flex: '0 1 auto', fontSize: 13 }}
            value={spaceKey}
            onValueChange={(next) => {
              setSpaceKey(next);
              setSelectedMrCode(null);
              setSelectedTag(null);
            }}
            options={spaceOptions}
          />
        </div>
        {mode === 'version_space' && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <span
              style={{
                fontSize: 12,
                color: 'var(--sw-muted-text)',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              设计分支
            </span>
            <RdSelect
              aria-label="切换设计分支"
              data-vault-branch-select="true"
              style={{ minWidth: 156, width: 'auto', flex: '0 1 auto', fontSize: 13 }}
              value={selectedBranch}
              onValueChange={setSelectedBranch}
              options={branchOptions}
            />
          </div>
        )}
        <StatusPill tone={engineAvailable ? 'ok' : 'quiet'}>
          {engineAvailable ? '受控版本引擎就绪' : '受控引擎待初始化'}
        </StatusPill>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginLeft: 'auto' }}>
        {mode === 'version_space' && canWrite && (
          <>
            <Button
              variant="outline"
              data-vault-new-branch-btn="true"
              onClick={() => {
                setNewBranchBase(selectedBranch || 'main');
                setNewBranchPackageCode(
                  activeBranchRecord?.package_code?.trim() || defaultPackageCode?.trim() || spaceKey,
                );
                setBranchModalOpen((v) => !v);
              }}
            >
              + 新建分支
            </Button>
            <Button
              variant="default"
              data-vault-upload-new-btn="true"
              onClick={() => handleOpenUploadForPath('')}
            >
              上传新版
            </Button>
          </>
        )}
        {mode === 'merge_review' && canWrite && (
          <Button
            variant="default"
            data-vault-create-mr-btn="true"
            onClick={() => {
              const nonMain = (overview?.branches ?? []).find((b) => b.branch_name !== 'main');
              setMrSourceBranch(nonMain?.branch_name ?? '');
              setMrTargetBranch('main');
              setMrModalOpen((v) => !v);
            }}
          >
            + 发起合并评审
          </Button>
        )}
        <Button
          variant="outline"
          disabled={loading}
          onClick={() => {
            if (mode === 'dlp_guard') {
              if (!canViewDlp) return;
              setLoading(true);
              fetchPlmVaultSecurityPosture({ spaceKey })
                .then((res) => setPosture(res))
                .catch((err) => setErrorMsg(formatFriendlyVaultError(err, '刷新防泄密态势失败')))
                .finally(() => setLoading(false));
            } else {
              void loadOverview(spaceKey, mode === 'history_baseline' ? (selectedTag ?? undefined) : undefined);
            }
          }}
        >
          {loading ? '加载中…' : '刷新'}
        </Button>
        {mode === 'history_baseline' && canPublish && <Button variant="default"
          onClick={() => setFreezing(!freezing)}>+ 冻结新基线</Button>}
      </div>
    </div>
  );

  // Branch creation inline panel (shared by version_space & history_baseline)
  const renderBranchCreatePanel = () =>
    canWrite && branchModalOpen ? (
      <div style={mutedBoxStyle} data-vault-branch-modal="true">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>新建设计分支</strong>
          <Button variant="ghost" onClick={() => setBranchModalOpen(false)}>
            取消
          </Button>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            aria-label="新分支名称"
            data-vault-branch-name-input="true"
            style={inputStyle}
            placeholder="例如 design/v2-housing"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
          />
          <RdSelect
            aria-label="基准分支"
            style={{ minWidth: 160, fontSize: 13 }}
            value={newBranchBase}
            onValueChange={setNewBranchBase}
            options={branchOptions}
          />
          <input
            aria-label="归属受控包编码"
            data-vault-branch-package-input="true"
            style={inputStyle}
            placeholder="归属受控包编码（如 PKG-001）"
            value={newBranchPackageCode === DEFAULT_SPACE_KEY ? '' : newBranchPackageCode}
            onChange={(e) => setNewBranchPackageCode(e.target.value)}
          />
          <input
            aria-label="分支变更说明"
            style={{ ...inputStyle, flex: 1, minWidth: 200 }}
            placeholder="分支设计目的说明（可选）"
            value={newBranchDesc}
            onChange={(e) => setNewBranchDesc(e.target.value)}
          />
          <Button
            variant="outline"
            data-vault-branch-submit-btn="true"
            disabled={busyKey === 'create_branch'}
            onClick={() => void handleCreateBranch()}
          >
            {busyKey === 'create_branch' ? '创建中…' : '确认新建'}
          </Button>
        </div>
      </div>
    ) : null;

  const visibleDomainRows = useMemo<TreeFileRow[]>(() => {
    const out: TreeFileRow[] = [];
    for (const domain of VAULT_DOMAIN_META) {
      if (!collapsedDomains[domain.key]) {
        out.push(...groupedDomainFiles[domain.key]);
      }
    }
    return out;
  }, [collapsedDomains, groupedDomainFiles]);

  const versionSpaceColumns = useMemo<readonly CollectionColumnOption<TreeFileRow>[]>(() => {
    const cols: CollectionColumnOption<TreeFileRow>[] = [
      {
        key: 'path',
        label: '同源工程文件（四域分类）',
        primary: true,
        pinned: 'left',
        minWidth: 260,
        filter: true,
        filterValueGetter: (row) => {
          const domainLabel = VAULT_DOMAIN_META.find((d) => d.key === row.domain)?.label ?? '结构';
          return `${domainLabel} ${row.path}`;
        },
        render: (row) => {
          const domain = VAULT_DOMAIN_META.find((d) => d.key === row.domain);
          return (
            <div
              data-vault-file-row={row.path}
              style={{ display: 'flex', alignItems: 'center', gap: 8 }}
            >
              <StatusPill tone="quiet">{domain?.label ?? '结构'}</StatusPill>
              <span>{row.path}</span>
            </div>
          );
        },
      },
      {
        key: 'versionLabel',
        label: '当前版本',
        width: 148,
        minWidth: 120,
        filter: true,
        render: (row) => <span>{row.versionLabel}</span>,
      },
      {
        key: 'lock',
        label: '独占检出状态',
        width: 220,
        minWidth: 168,
        filter: true,
        filterValueGetter: (row) =>
          row.lock
            ? `成员 #${row.lock.owner_user_id}（${formatRoleChineseLabel(row.lock.owner_role)}）独占检出`
            : '可检出',
        render: (row) =>
          row.lock ? (
            <StatusPill tone="warn">
              成员 #{row.lock.owner_user_id}（{formatRoleChineseLabel(row.lock.owner_role)}）独占检出
            </StatusPill>
          ) : (
            <StatusPill tone="ok">可检出</StatusPill>
          ),
      },
    ];

    if (canWrite) {
      cols.push({
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 196,
        minWidth: 172,
        render: (row) => {
          const isLocked = Boolean(row.lock);
          const isBusy = busyKey === `lock:${row.path}`;
          return (
            <div
              style={{ display: 'inline-flex', gap: 6, flexWrap: 'nowrap', whiteSpace: 'nowrap' }}
              onClick={(e) => e.stopPropagation()}
            >
              <Button
                variant="outline"
                size="sm"
                disabled={isBusy}
                data-vault-lock-toggle={row.path}
                onClick={() => void handleToggleLock(row)}
              >
                {isBusy ? '处理中…' : isLocked ? '释放锁定' : '检出锁定'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                data-vault-upload-for={row.path}
                onClick={() => handleOpenUploadForPath(row.path)}
              >
                上传新版
              </Button>
            </div>
          );
        },
      });
    }

    return cols;
  }, [canWrite, busyKey]);

  // View 4: 防泄密 (role-gated)
  if (mode === 'dlp_guard') {
    if (!canViewDlp) {
      return (
        <div style={panelBodyStyle} data-vault-dlp-denied="true">
          <div style={mutedBoxStyle}>
            <strong style={{ fontSize: 14, display: 'block', marginBottom: 6 }}>防泄密中心仅限授权管理角色访问</strong>
            <span style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
              当前账号无防泄密审计查看权限，如需巡检请联系文控专员或系统管理员。
            </span>
          </div>
        </div>
      );
    }

    const metrics = posture?.metrics ?? {
      totalIndexedOids: 0,
      controlledPlainOids: 0,
      legacyEncryptedOids: 0,
      activeExclusiveLocks: 0,
      publishedBaselines: 0,
      blockedEncryptedUploads: 0,
      blockedCrossPackageOids: 0,
    };
    const totalFiles = Math.max(metrics.totalIndexedOids, 0);
    const replacePct = totalFiles > 0 ? Math.round((metrics.controlledPlainOids / totalFiles) * 100) : 100;

    const defenseLayers = [
      {
        layer: '第一层：入库明文嗅探',
        status: '运行中',
        detail: `上传前强制校验文件头，已拦截终端加密上传 ${metrics.blockedEncryptedUploads} 次`,
      },
      {
        layer: '第二层：无头受控隔离仓',
        status: posture?.engine?.available ? '隔离正常' : '待启用',
        detail: '全量图档仅经受控服务存取，禁止终端直连或离线散落副本',
      },
      {
        layer: '第三层：跨包越权指纹校验',
        status: '运行中',
        detail: `按受控包范围隔离访问，已拦截跨包越权请求 ${metrics.blockedCrossPackageOids} 次`,
      },
      {
        layer: '第四层：四方会签与冻结',
        status: '运行中',
        detail: `已发布不可篡改正式基线 ${metrics.publishedBaselines} 个，当前独占检出 ${metrics.activeExclusiveLocks} 件`,
      },
    ];

    const auditRows = [
      {
        event: '终端加密件入库拦截',
        count: metrics.blockedEncryptedUploads,
        result: metrics.blockedEncryptedUploads > 0 ? '已自动拦截并留痕' : '近期无违规上传',
      },
      {
        event: '跨受控包越权访问拦截',
        count: metrics.blockedCrossPackageOids,
        result: metrics.blockedCrossPackageOids > 0 ? '已拒绝并记录审计' : '近期无越权行为',
      },
      {
        event: '独占检出锁定活跃数',
        count: metrics.activeExclusiveLocks,
        result: '受控编辑防覆盖保护中',
      },
      {
        event: '正式基线冻结发布',
        count: metrics.publishedBaselines,
        result: '四方会签闭环归档',
      },
    ];

    return (
      <div data-vault-mode="dlp_guard">
        {renderTopBar()}
        <div style={panelBodyStyle}>
          {errorMsg && <div style={mutedBoxStyle}>{errorMsg}</div>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <div style={flatBoxStyle}>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>无头隔离运行态</div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 6 }}>
                {posture?.engine?.available ? '隔离运行正常' : '待初始化'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>
                受控索引文件 {metrics.totalIndexedOids} 件
              </div>
            </div>
            <div style={flatBoxStyle}>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>明文受控文件</div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 6 }}>{metrics.controlledPlainOids}</div>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>可直接用于评审与归档</div>
            </div>
            <div style={flatBoxStyle}>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>待替换终端加密件</div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 6 }}>{metrics.legacyEncryptedOids}</div>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>需导出明文受控版替换</div>
            </div>
            <div style={flatBoxStyle}>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>已拦截违规入库</div>
              <div style={{ fontSize: 18, fontWeight: 600, marginTop: 6 }}>{metrics.blockedEncryptedUploads}</div>
              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>终端加密拦截计次</div>
            </div>
          </div>

          <div style={flatBoxStyle}>
            <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>4 层防泄密替代防线状态</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              {defenseLayers.map((item) => (
                <div key={item.layer} style={mutedBoxStyle}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{item.layer}</strong>
                    <StatusPill tone="ok">{item.status}</StatusPill>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 6 }}>{item.detail}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={flatBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <strong style={{ fontSize: 13 }}>存量终端加密件平滑替换进度</strong>
              <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                明文受控占比 {replacePct}%（{metrics.controlledPlainOids} / {totalFiles}）
              </span>
            </div>
            <div
              role="progressbar"
              aria-valuenow={replacePct}
              aria-valuemin={0}
              aria-valuemax={100}
              style={{
                height: 8,
                borderRadius: 999,
                background: 'var(--sw-muted-surface)',
                overflow: 'hidden',
                border: '1px solid var(--sw-border)',
              }}
            >
              <div
                style={{
                  width: `${replacePct}%`,
                  height: '100%',
                  background: 'var(--sw-accent)',
                  transition: 'width 200ms ease',
                }}
              />
            </div>
            <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 8 }}>
              {metrics.legacyEncryptedOids > 0
                ? `当前仍有 ${metrics.legacyEncryptedOids} 件存量终端加密件待替换为明文受控版，请在对应设计分支通过「上传新版」完成平滑替换。`
                : '当前空间已全部完成明文受控化，无待替换终端加密件。'}
            </div>
          </div>

          <div style={flatBoxStyle}>
            <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>最近防泄密审计流水</strong>
            <CollectionView<DlpAuditRow>
              label="防泄密审计流水"
              manual
              items={auditRows}
              getItemId={(row) => row.event}
              totalCount={auditRows.length}
              columns={DLP_AUDIT_COLUMNS}
              modes={LIST_ONLY_MODES}
              defaultDisplayMode="list"
              tableEngine="grid"
              density="compact"
              exportable
              searchable={false}
              emptyTitle="暂无防泄密审计流水"
            />
          </div>
        </div>
      </div>
    );
  }

  // View 3: 历史基线
  if (mode === 'history_baseline') {
    const tags = overview?.baselineTags ?? [];
    const approved = (overview?.mergeRequests ?? []).filter(m =>
      (m.status === 'approved' || m.status === 'in_review') &&
      SIGNOFF_PARTY_META.every(({ party }) => m.signoffs_json?.[party]?.status === 'approved'));
    const candidate = approved.find(m => m.mr_code === selectedMrCode) ?? approved[0];
    const publishedMrs = (overview?.mergeRequests ?? []).filter((m) => m.status === 'published' && m.baseline_tag);
    const mrByTag = new Map(publishedMrs.map((m) => [String(m.baseline_tag), m]));

    return (
      <div data-vault-mode="history_baseline">
        {renderTopBar()}
        <div style={panelBodyStyle}>
          {errorMsg && <div style={mutedBoxStyle}>{errorMsg}</div>}
          {renderBranchCreatePanel()}
          {freezing && canPublish && <div style={mutedBoxStyle}>
            {candidate ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <RdSelect aria-label="已会签评审" value={candidate.mr_code} onValueChange={setSelectedMrCode}
                options={approved.map(m => ({ value: m.mr_code, label: m.title }))} />
              <input aria-label="正式基线版本号" placeholder="正式基线版本号" style={inputStyle}
                value={publishTagInput} onChange={e => setPublishTagInput(e.target.value)} />
              <Button variant="outline" disabled={!!busyKey || !publishTagInput.trim()}
                onClick={() => void handlePublishBaseline(candidate)}>确认冻结</Button>
            </div> : '暂无可冻结的评审，请先在合并评审中完成四方会签。'}
          </div>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 14 }}>
            <div style={flatBoxStyle}>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>整包正式基线时间线</strong>
              {tags.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
                  当前产品空间尚未发布正式基线，完成合并评审与四方会签后将自动生成冻结基线。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {tags.map((tag) => {
                    const active = selectedTag === tag.tagName;
                    const linkedMr = mrByTag.get(tag.tagName);
                    const matchingBranch = findBranchForBaselineTag(overview?.branches ?? [], tag);
                    return (
                      <div
                        key={tag.tagName}
                        data-vault-baseline-item={tag.tagName}
                        style={{
                          ...mutedBoxStyle,
                          cursor: 'pointer',
                          borderColor: active ? 'var(--sw-accent)' : 'var(--sw-border)',
                          background: active ? 'var(--sw-accent-soft)' : 'var(--sw-muted-surface)',
                        }}
                        onClick={() => void handleSelectBaselineTag(tag.tagName)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 13 }}>{tag.tagName}</strong>
                          <StatusPill tone="ok">正式基线</StatusPill>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>
                          {linkedMr?.title || shortSnapshotCode(tag.commitOid)} · {formatIsoShort(tag.createdAt)}
                        </div>
                        {canWrite && (
                          <div style={{ marginTop: 8 }}>
                            <Button
                              variant="outline"
                              disabled={!matchingBranch}
                              data-vault-branch-from-baseline={tag.tagName}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!matchingBranch) return;
                                setNewBranchBase(matchingBranch.branch_name);
                                setNewBranchPackageCode(
                                  matchingBranch.package_code?.trim() || defaultPackageCode?.trim() || spaceKey,
                                );
                                setNewBranchName(`from-${tag.tagName.replace(/[^a-zA-Z0-9._-]/g, '-')}`);
                                setNewBranchDesc(`基于正式基线 ${tag.tagName} 拉取设计分支`);
                                setBranchModalOpen(true);
                              }}
                            >
                              基于该基线拉新分支
                            </Button>
                            {!matchingBranch && (
                              <div
                                style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 6 }}
                                data-vault-baseline-diverged={tag.tagName}
                              >
                                主线已推进，该历史基线仅供同源快照查阅
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={flatBoxStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <strong style={{ fontSize: 13 }}>
                  {selectedTag ? `同源配套文件清单（${selectedTag}）` : '同源配套文件清单'}
                </strong>
                <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>共 {tagEntries.length} 件受控文件</span>
              </div>
              {tagEntries.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
                  点击左侧任意正式基线查看该同源快照下的全部配套文件。
                </div>
              ) : (
                <CollectionView<TagEntryRow>
                  label="同源配套文件清单"
                  manual
                  items={tagEntries}
                  getItemId={(entry) => entry.path}
                  totalCount={tagEntries.length}
                  columns={TAG_ENTRY_COLUMNS}
                  modes={LIST_ONLY_MODES}
                  defaultDisplayMode="list"
                  tableEngine="grid"
                  density="compact"
                  exportable
                  searchable={false}
                  emptyTitle="暂无同源配套文件"
                />
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // View 2: 合并评审
  if (mode === 'merge_review') {
    const mergeRequests = overview?.mergeRequests ?? [];
    const activeFiles = activeMr?.diff_summary_json?.files ?? mrLiveDiff?.files ?? [];
    const binaryFiles = activeFiles.filter((f) => f.isBinary || f.requiresBinaryDecision);
    const textFiles = activeFiles.filter((f) => !f.isBinary && !f.requiresBinaryDecision);
    const decisions = activeMr?.binary_decisions_json ?? {};
    const signoffs = activeMr?.signoffs_json;
    const approvedCount = SIGNOFF_PARTY_META.filter((p) => signoffs?.[p.party]?.status === 'approved').length;
    const allSigned = approvedCount === SIGNOFF_PARTY_META.length;
    const signoffPct = Math.round((approvedCount / SIGNOFF_PARTY_META.length) * 100);

    return (
      <div data-vault-mode="merge_review">
        {renderTopBar()}
        <div style={panelBodyStyle}>
          {errorMsg && <div style={mutedBoxStyle}>{errorMsg}</div>}

          {canWrite && mrModalOpen && (
            <div style={mutedBoxStyle} data-vault-mr-modal="true">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <strong style={{ fontSize: 13 }}>发起合并评审单</strong>
                <Button variant="ghost" onClick={() => setMrModalOpen(false)}>
                  取消
                </Button>
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <RdSelect
                  aria-label="选择源设计分支"
                  style={{ minWidth: 160, fontSize: 13 }}
                  value={mrSourceBranch}
                  onValueChange={setMrSourceBranch}
                  options={branchOptions}
                />
                <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>合并至</span>
                <RdSelect
                  aria-label="选择目标分支"
                  style={{ minWidth: 160, fontSize: 13 }}
                  value={mrTargetBranch}
                  onValueChange={setMrTargetBranch}
                  options={branchOptions}
                />
                <input
                  aria-label="评审单标题"
                  style={{ ...inputStyle, flex: 1, minWidth: 200 }}
                  placeholder="请输入变更评审主题"
                  value={mrTitle}
                  onChange={(e) => setMrTitle(e.target.value)}
                />
                <Button
                  variant="default"
                  disabled={busyKey === 'create_mr'}
                  onClick={() => void handleCreateMergeRequest()}
                >
                  {busyKey === 'create_mr' ? '提交中…' : '提交评审单'}
                </Button>
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(250px, 320px) 1fr', gap: 14 }}>
            <div style={flatBoxStyle}>
              <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>合并评审单列表</strong>
              {mergeRequests.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>
                  {canWrite
                    ? '暂无合并评审单，点击右上角「+ 发起合并评审」提交分支差异评审。'
                    : '当前产品空间暂无合并评审单。'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {mergeRequests.map((mr) => {
                    const active = activeMr?.mr_code === mr.mr_code;
                    const mrApproved = SIGNOFF_PARTY_META.filter(
                      (p) => mr.signoffs_json?.[p.party]?.status === 'approved',
                    ).length;
                    return (
                      <div
                        key={mr.mr_code}
                        data-vault-mr-item={mr.mr_code}
                        style={{
                          ...mutedBoxStyle,
                          cursor: 'pointer',
                          borderColor: active ? 'var(--sw-accent)' : 'var(--sw-border)',
                          background: active ? 'var(--sw-accent-soft)' : 'var(--sw-muted-surface)',
                        }}
                        onClick={() => setSelectedMrCode(mr.mr_code)}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: 13 }}>{mr.title}</strong>
                          <StatusPill tone={mr.status === 'published' ? 'ok' : mr.status === 'rejected' ? 'danger' : 'quiet'}>
                            {formatMergeStatusLabel(String(mr.status))}
                          </StatusPill>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 4 }}>
                          {branchLabel(mr.source_branch)} → {branchLabel(mr.target_branch)} · 四方会签 {mrApproved}/4
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div style={flatBoxStyle} data-vault-mr-workspace="true">
              {!activeMr ? (
                <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>请从左侧选择合并评审单进行裁决与四方会签。</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong style={{ fontSize: 14 }}>{activeMr.title}</strong>
                      <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 2 }}>
                        单号 {activeMr.mr_code} · 设计分支 {branchLabel(activeMr.source_branch)} 合入 {branchLabel(activeMr.target_branch)}
                      </div>
                    </div>
                    <StatusPill tone={activeMr.status === 'published' ? 'ok' : 'quiet'}>
                      {formatMergeStatusLabel(String(activeMr.status))}
                    </StatusPill>
                  </div>

                  {/* Binary CAD single-choice decision */}
                  <div>
                    <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                      二进制图档文件级裁决（{binaryFiles.length} 件）
                    </strong>
                    {binaryFiles.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>本次评审无二进制图档冲突项。</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {binaryFiles.map((file) => {
                          const current = decisions[file.path]?.decision;
                          const isBusy = busyKey === `decide:${activeMr.mr_code}:${file.path}`;
                          return (
                            <div
                              key={file.path}
                              data-vault-binary-file={file.path}
                              style={{
                                ...mutedBoxStyle,
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 10,
                                flexWrap: 'wrap',
                              }}
                            >
                              <div>
                                <strong style={{ fontSize: 13 }}>{file.path}</strong>
                                <div style={{ fontSize: 12, color: 'var(--sw-muted-text)', marginTop: 2 }}>
                                  密级：{formatConfidentialityLabel(file.confidentiality)} · 当前裁决：
                                  {current === 'take_branch'
                                    ? '采用分支新版'
                                    : current === 'keep_main'
                                      ? '保留主线'
                                      : '待裁决'}
                                </div>
                              </div>
                              {canWrite && (
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <Button
                                    variant={current === 'take_branch' ? 'default' : 'outline'}
                                    disabled={isBusy || activeMr.status === 'published'}
                                    data-vault-decide-take={file.path}
                                    onClick={() => void handleBinaryDecision(activeMr, file.path, 'take_branch')}
                                  >
                                    采用分支新版
                                  </Button>
                                  <Button
                                    variant={current === 'keep_main' ? 'default' : 'outline'}
                                    disabled={isBusy || activeMr.status === 'published'}
                                    data-vault-decide-keep={file.path}
                                    onClick={() => void handleBinaryDecision(activeMr, file.path, 'keep_main')}
                                  >
                                    保留主线
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Text BOM / firmware semantic diff */}
                  <div>
                    <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>
                      文本 BOM 与固件行级语义差异（{textFiles.length} 件）
                    </strong>
                    {textFiles.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>本次评审无文本类文件变更。</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {textFiles.map((file) => (
                          <div key={file.path} style={mutedBoxStyle} data-vault-text-diff={file.path}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                              <strong style={{ fontSize: 13 }}>{file.path}</strong>
                              <StatusPill tone={file.redacted ? 'quiet' : 'ok'}>
                                {file.redacted
                                  ? '高密脱敏'
                                  : `+${file.textDiff?.addedLines ?? 0} / -${file.textDiff?.removedLines ?? 0}`}
                              </StatusPill>
                            </div>
                            {file.redacted ? (
                              <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                                高密受控文件已自动脱敏，当前角色仅可查看元数据摘要，正文行级差异已隐藏。
                              </div>
                            ) : (
                              <div
                                style={{
                                  fontFamily: 'monospace',
                                  fontSize: 12,
                                  background: 'var(--sw-surface)',
                                  border: '1px solid var(--sw-border)',
                                  borderRadius: 6,
                                  padding: 8,
                                  maxHeight: 180,
                                  overflow: 'auto',
                                }}
                              >
                                {(file.textDiff?.hunks ?? []).length === 0 ? (
                                  <div style={{ color: 'var(--sw-muted-text)' }}>无可见正文行变更</div>
                                ) : (
                                  (file.textDiff?.hunks ?? []).map((hunk, idx) => (
                                    <div key={`${hunk.lineNumber}-${idx}`}>
                                      {hunk.type === 'added' ? '+ ' : hunk.type === 'removed' ? '- ' : '  '}
                                      {hunk.text}
                                    </div>
                                  ))
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Four-party signoff bar */}
                  <div style={mutedBoxStyle} data-vault-signoff-section="true">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <strong style={{ fontSize: 13 }}>四方会签进度</strong>
                      <span style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                        已完成 {approvedCount} / {SIGNOFF_PARTY_META.length}（{signoffPct}%）
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuenow={signoffPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      style={{
                        height: 8,
                        borderRadius: 999,
                        background: 'var(--sw-surface)',
                        overflow: 'hidden',
                        border: '1px solid var(--sw-border)',
                        marginBottom: 10,
                      }}
                    >
                      <div
                        style={{
                          width: `${signoffPct}%`,
                          height: '100%',
                          background: 'var(--sw-accent)',
                        }}
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
                      {SIGNOFF_PARTY_META.map(({ party, label }) => {
                        const slot = signoffs?.[party];
                        const status = slot?.status ?? 'pending';
                        const allowed =
                          canWrite &&
                          canSignoffParty(party, {
                            isAdmin,
                            canManageAccess,
                            canManageVault,
                            canWriteWorkbench,
                            roles,
                          });
                        const isBusy = busyKey === `signoff:${activeMr.mr_code}:${party}`;
                        return (
                          <div key={party} style={flatBoxStyle} data-vault-signoff-party={party}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong style={{ fontSize: 13 }}>{label}</strong>
                              <StatusPill
                                tone={status === 'approved' ? 'ok' : status === 'rejected' ? 'danger' : 'quiet'}
                              >
                                {status === 'approved' ? '已通过' : status === 'rejected' ? '已退回' : '待会签'}
                              </StatusPill>
                            </div>
                            {allowed && activeMr.status !== 'published' && (
                              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                                <Button
                                  variant="default"
                                  disabled={isBusy || status === 'approved'}
                                  data-vault-signoff-approve={party}
                                  onClick={() => void handleSignoff(activeMr, party, 'approved')}
                                >
                                  通过
                                </Button>
                                <Button
                                  variant="outline"
                                  disabled={isBusy}
                                  data-vault-signoff-reject={party}
                                  onClick={() => void handleSignoff(activeMr, party, 'rejected')}
                                >
                                  退回
                                </Button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {canWrite && allSigned && canPublish && activeMr.status !== 'published' && (
                      <div
                        style={{
                          marginTop: 12,
                          paddingTop: 12,
                          borderTop: '1px solid var(--sw-border)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <input
                          aria-label="正式基线版本号"
                          data-vault-publish-tag-input="true"
                          style={inputStyle}
                          placeholder="正式基线版本（如 V1.0.0）"
                          value={publishTagInput}
                          onChange={(e) => setPublishTagInput(e.target.value)}
                        />
                        <Button
                          variant="default"
                          data-vault-publish-baseline-btn="true"
                          disabled={busyKey === `publish:${activeMr.mr_code}`}
                          onClick={() => void handlePublishBaseline(activeMr)}
                        >
                          {busyKey === `publish:${activeMr.mr_code}` ? '发布中…' : '发布冻结基线'}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // View 1: 版本空间 (default)
  const totalVisibleFiles = VAULT_DOMAIN_META.reduce(
    (sum, d) => sum + groupedDomainFiles[d.key].length,
    0,
  );

  const forms = <>
        {renderBranchCreatePanel()}

        {encryptedBlockBanner && (
          <div style={mutedBoxStyle} role="alert" data-vault-encrypted-alert="true">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <strong style={{ fontSize: 13, display: 'block', marginBottom: 4 }}>
                  已拦截终端加密文件入库
                </strong>
                <div style={{ fontSize: 13, color: 'var(--sw-muted-text)' }}>{encryptedBlockBanner}</div>
              </div>
              <Button variant="ghost" onClick={() => setEncryptedBlockBanner(null)}>
                知道了
              </Button>
            </div>
          </div>
        )}

        {canWrite && uploadModalOpen && (
          <div style={mutedBoxStyle} data-vault-upload-modal="true">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>上传新版受控文件（分支：{branchLabel(selectedBranch)}）</strong>
              <Button
                variant="ghost"
                onClick={() => {
                  uploadReadSeqRef.current += 1;
                  setReadingFile(false);
                  setUploadModalOpen(false);
                }}
              >
                取消
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  aria-label="受控文件路径"
                  data-vault-upload-path="true"
                  style={{ ...inputStyle, flex: 1, minWidth: 200 }}
                  placeholder="例如 cad/housing.step 或 bom/main-bom.csv"
                  value={uploadFilePath}
                  onChange={(e) => setUploadFilePath(e.target.value)}
                />
                <input
                  aria-label="上传归属受控包编码"
                  data-vault-upload-package="true"
                  style={inputStyle}
                  placeholder="归属受控包编码（如 PKG-001）"
                  value={uploadPackageCode === DEFAULT_SPACE_KEY ? '' : uploadPackageCode}
                  onChange={(e) => setUploadPackageCode(e.target.value)}
                />
                <RdSelect
                  aria-label="文件密级"
                  style={{ minWidth: 130, fontSize: 13 }}
                  value={uploadConfidentiality}
                  onValueChange={(v) => setUploadConfidentiality(v as VaultConfidentiality)}
                  options={[
                    { value: 'internal', label: '内部受控' },
                    { value: 'public', label: '公开' },
                    { value: 'pending_review', label: '待定密' },
                    { value: 'secret', label: '高密受控' },
                  ]}
                />
                <input
                  aria-label="选择本地明文文件"
                  type="file"
                  onChange={(e) => void handleUploadFileChange(e)}
                />
              </div>
              {uploadFileName && (
                <div style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}>
                  {readingFile ? `正在读取文件：${uploadFileName}…` : `已选择文件：${uploadFileName}`}
                </div>
              )}
              <input
                aria-label="新版提交说明"
                data-vault-upload-message="true"
                style={inputStyle}
                placeholder="请输入本次升版变更说明"
                value={uploadMessage}
                onChange={(e) => setUploadMessage(e.target.value)}
              />
              {!uploadContentBase64 && !uploadValidation.isBinaryTarget && (
                <textarea
                  aria-label="文本内容"
                  data-vault-upload-text="true"
                  style={textareaStyle}
                  placeholder="文本类 BOM 或固件配置可直接录入正文内容（二进制文件请通过上方选择本地明文文件）"
                  value={uploadContentText}
                  onChange={(e) => setUploadContentText(e.target.value)}
                />
              )}
              {(uploadReadError || !uploadValidation.valid) && (
                <div
                  role="status"
                  data-vault-upload-validation-hint="true"
                  style={{ fontSize: 12, color: 'var(--sw-muted-text)' }}
                >
                  {uploadReadError || uploadValidation.reason}
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button
                  variant="default"
                  data-vault-upload-submit-btn="true"
                  disabled={busyKey === 'commit_file' || readingFile || !uploadValidation.valid}
                  onClick={() => void handleSubmitNewVersion()}
                >
                  {busyKey === 'commit_file'
                    ? '上传校验中…'
                    : readingFile
                      ? '文件读取中…'
                      : '提交新版'}
                </Button>
              </div>
            </div>
          </div>
        )}

  </>;
  if (onLibraryChange) {
    const close = () => {
      setBranchModalOpen(false);
      setUploadModalOpen(false);
      setEncryptedBlockBanner(null);
      uploadReadSeqRef.current++;
    };
    return <>
      <RdSelect aria-label="切换设计分支" data-vault-branch-select="true" value={selectedBranch}
        style={{ maxWidth: 180 }} disabled={!!busyKey}
        options={canWrite ? [...branchOptions, { value: ':new', label: '+ 新建设计分支' }] : branchOptions}
        onValueChange={value => {
          if (value !== ':new') return setSelectedBranch(value);
          setNewBranchBase(selectedBranch);
          setNewBranchPackageCode(defaultPackageCode ?? '');
          setBranchModalOpen(true);
        }} />
      {canWrite && (branchModalOpen || uploadModalOpen) && <Overlay drawer aria-label={branchModalOpen ? '新建设计分支' : '上传新版'}
        onRequestClose={close} style={{ position: 'fixed', inset: '0 0 0 auto', width: 'min(580px, 100%)',
          overflow: 'auto', padding: 20, background: 'var(--card)', boxShadow: '0 0 24px rgb(0 0 0 / 16%)' }}>
        {forms}
      </Overlay>}
    </>;
  }

  return (
    <div data-vault-mode="version_space">
      {renderTopBar()}
      <div style={panelBodyStyle}>
        {errorMsg && <div style={mutedBoxStyle}>{errorMsg}</div>}
        {forms}
        <div data-vault-domain-tree="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {VAULT_DOMAIN_META.map((domain) => {
              const items = groupedDomainFiles[domain.key];
              const isCollapsed = collapsedDomains[domain.key];
              const DomainIcon = VAULT_DOMAIN_ICONS[domain.key];
              return (
                <button
                  key={domain.key}
                  type="button"
                  data-vault-domain-group={domain.key}
                  onClick={() =>
                    setCollapsedDomains((prev) => ({ ...prev, [domain.key]: !prev[domain.key] }))
                  }
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--sw-border)',
                    background: isCollapsed ? 'var(--sw-surface)' : 'var(--sw-muted-surface)',
                    color: 'var(--sw-text)',
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  {isCollapsed ? (
                    <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--sw-muted-text)', flexShrink: 0 }} />
                  ) : (
                    <ChevronDown size={14} aria-hidden="true" style={{ color: 'var(--sw-muted-text)', flexShrink: 0 }} />
                  )}
                  <DomainIcon size={14} aria-hidden="true" style={{ color: 'var(--sw-muted-text)', flexShrink: 0 }} />
                  <span>{domain.label}</span>
                  <span style={{ color: 'var(--sw-muted-text)', fontWeight: 400 }}>{items.length} 件</span>
                </button>
              );
            })}
          </div>
          <CollectionView<TreeFileRow>
            label="同源工程文件"
            manual
            items={visibleDomainRows}
            getItemId={(row) => row.path}
            totalCount={totalVisibleFiles}
            columns={versionSpaceColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable
            searchable={false}
            loading={loading}
            loadingMessage="正在加载受控版本空间..."
            emptyTitle="当前设计分支暂无文件记录"
            emptyDescription={canWrite ? '点击右上角「上传新版」录入受控明文工程文件。' : undefined}
          />
        </div>
      </div>
    </div>
  );
}
