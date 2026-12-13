import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Cpu, Layers, Plus, RefreshCw } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  FIRMWARE_KIND_LABELS,
  FIRMWARE_KINDS,
  FIRMWARE_LIFECYCLE_LABELS,
  FIRMWARE_LIFECYCLE_STATES,
  type FirmwareKind,
  type FirmwareLifecycleState,
  type FirmwareReleaseRecord,
  type FirmwareUpsertInput,
  type HwFwCompatUpsertInput,
  type ProductSoftwareBomResponse,
} from '../../shared/firmware-bom/index';
import { CompatMatrixView } from './CompatMatrixView';
import { FirmwareArchiveModal } from './FirmwareArchiveModal';
import { FirmwareArchiveTable } from './FirmwareArchiveTable';
import { useFirmwareBomApi, type FirmwareBomApiClient } from './firmwareBomApi';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LIFECYCLE_DOT_COLOR,
  shortSha256,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './firmwareBomStyles';

export type FirmwareBomTabKey = 'archive' | 'matrix';

export interface FirmwareBomPanelProps {
  apiClient?: APIClientLike | null;
  api?: FirmwareBomApiClient;
  initialTab?: FirmwareBomTabKey;
  initialProductSapCode?: string;
  onToast?: (msg: string) => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand?.('copy') ?? false;
    document.body.removeChild(textarea);
    return ok;
  }
  return false;
}

export function FirmwareBomPanel({
  apiClient,
  api: explicitApi,
  initialTab = 'archive',
  initialProductSapCode = '',
  onToast,
}: FirmwareBomPanelProps) {
  const hookApi = useFirmwareBomApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [activeTab, setActiveTab] = useState<FirmwareBomTabKey>(initialTab);
  const [firmwares, setFirmwares] = useState<FirmwareReleaseRecord[]>([]);
  const [targetMcus, setTargetMcus] = useState<string[]>([]);
  const [countsByState, setCountsByState] = useState<Record<FirmwareLifecycleState, number>>({
    draft: 0,
    testing: 0,
    released: 0,
    obsolete: 0,
  });

  const [searchQ, setSearchQ] = useState('');
  const [kindFilter, setKindFilter] = useState<FirmwareKind | 'ALL'>('ALL');
  const [mcuFilter, setMcuFilter] = useState('');
  const [stateFilter, setStateFilter] = useState<FirmwareLifecycleState | 'ALL'>('ALL');

  const [loadingArchive, setLoadingArchive] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingFw, setEditingFw] = useState<FirmwareReleaseRecord | null>(null);
  const [savingFw, setSavingFw] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  const [productSapInput, setProductSapInput] = useState(initialProductSapCode);
  const [activeProductSapCode, setActiveProductSapCode] = useState(initialProductSapCode.trim());
  const [availableProducts, setAvailableProducts] = useState<string[]>([]);
  const [productBom, setProductBom] = useState<ProductSoftwareBomResponse | null>(null);
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [savingCompat, setSavingCompat] = useState(false);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const bomRequestSeqRef = useRef(0);
  const autoSelectedInitialRef = useRef(Boolean(initialProductSapCode.trim()));

  const loadFirmwares = useCallback(async () => {
    setLoadingArchive(true);
    setArchiveError(null);
    try {
      const res = await api.listFirmwares({
        q: searchQ.trim() || undefined,
        firmware_kind: kindFilter,
        target_mcu: mcuFilter || undefined,
        lifecycle_state: stateFilter,
      });
      setFirmwares(res.rows);
      setCountsByState(res.countsByState);
      setTargetMcus(res.targetMcus);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : '加载固件归档库失败');
    } finally {
      setLoadingArchive(false);
    }
  }, [api, searchQ, kindFilter, mcuFilter, stateFilter]);

  const loadProductBom = useCallback(
    async (code: string) => {
      const trimmed = code.trim();
      if (!trimmed) return;
      const reqSeq = ++bomRequestSeqRef.current;
      setActiveProductSapCode(trimmed);
      setLoadingMatrix(true);
      setMatrixError(null);
      try {
        const res = await api.getProductSoftwareBom(trimmed);
        if (reqSeq !== bomRequestSeqRef.current) return;
        setProductBom(res);
      } catch (err) {
        if (reqSeq !== bomRequestSeqRef.current) return;
        setMatrixError(err instanceof Error ? err.message : '查询整机软硬配套软件 BOM 失败');
      } finally {
        if (reqSeq === bomRequestSeqRef.current) {
          setLoadingMatrix(false);
        }
      }
    },
    [api],
  );

  const loadCompatProducts = useCallback(async () => {
    try {
      const res = await api.listHwFwCompat({});
      setAvailableProducts(res.productSapCodes);
      if (!autoSelectedInitialRef.current && res.productSapCodes.length > 0) {
        autoSelectedInitialRef.current = true;
        const firstCode = res.productSapCodes[0]!;
        setProductSapInput(firstCode);
        await loadProductBom(firstCode);
      }
    } catch {
      // Non-fatal: user can still type any product_sap_code manually
    }
  }, [api, loadProductBom]);

  const matrixInitializedRef = useRef(false);

  useEffect(() => {
    void loadFirmwares();
  }, [loadFirmwares]);

  useEffect(() => {
    if (activeTab !== 'matrix') return;
    if (!matrixInitializedRef.current) {
      matrixInitializedRef.current = true;
      if (initialProductSapCode.trim()) {
        void loadProductBom(initialProductSapCode.trim());
      }
      void loadCompatProducts();
    }
  }, [activeTab, initialProductSapCode, loadProductBom, loadCompatProducts]);

  const handleCopySha256 = async (hash: string) => {
    await copyTextToClipboard(hash);
    setCopiedHash(hash);
    onToast?.(`已复制 SHA-256：${shortSha256(hash)}`);
    setTimeout(() => {
      setCopiedHash((curr) => (curr === hash ? null : curr));
    }, 1800);
  };

  const handleSaveFirmware = async (input: FirmwareUpsertInput) => {
    setSavingFw(true);
    setModalError(null);
    try {
      await api.upsertFirmware(input);
      setModalOpen(false);
      setEditingFw(null);
      onToast?.(input.id ? '固件归档已更新' : '新固件归档已创建');
      await loadFirmwares();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '保存固件归档失败');
    } finally {
      setSavingFw(false);
    }
  };

  const handleTransition = async (fw: FirmwareReleaseRecord, target: FirmwareLifecycleState) => {
    setArchiveError(null);
    try {
      await api.transitionFirmware({
        id: fw.id,
        target_state: target,
        expected_lock_version: fw.lock_version,
      });
      onToast?.(
        `固件 ${fw.firmware_code}@${fw.version} 已晋级至「${FIRMWARE_LIFECYCLE_LABELS[target]}」`,
      );
      await loadFirmwares();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : '固件状态流转失败');
    }
  };

  const handleUpsertCompat = async (input: HwFwCompatUpsertInput) => {
    setSavingCompat(true);
    setMatrixError(null);
    try {
      await api.upsertHwFwCompat(input);
      autoSelectedInitialRef.current = true;
      setProductSapInput(input.product_sap_code);
      setActiveProductSapCode(input.product_sap_code);
      onToast?.('软硬配套关系已保存');
      await Promise.all([loadProductBom(input.product_sap_code), loadCompatProducts()]);
    } finally {
      setSavingCompat(false);
    }
  };

  const handleDeleteCompat = async (compatId: number, lockVersion: number) => {
    setSavingCompat(true);
    setMatrixError(null);
    try {
      await api.deleteHwFwCompat({ id: compatId, expected_lock_version: lockVersion });
      onToast?.('已移除软硬配套映射');
      if (activeProductSapCode) {
        await loadProductBom(activeProductSapCode);
      }
      await loadCompatProducts();
    } catch (err) {
      setMatrixError(err instanceof Error ? err.message : '删除配套关系失败');
    } finally {
      setSavingCompat(false);
    }
  };

  return (
    <section
      data-testid="firmware-bom-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, color: TEXT_PRIMARY }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: TEXT_PRIMARY }}>
            嵌入式固件归档与软硬配套软件 BOM
          </h2>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
            受控镜像 SHA-256 防篡改归档 · PCBA 硬件版本 ↔ 出厂固件配套矩阵
          </div>
        </div>

        <TabList
          aria-label="固件与软件 BOM 视图切换"
          style={{
            display: 'inline-flex',
            border: BORDER_SUBTLE,
            borderRadius: 9,
            padding: 3,
            backgroundColor: SURFACE_MUTED,
            gap: 3,
          }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'archive'}
            data-testid="tab-firmware-archive"
            onClick={() => setActiveTab('archive')}
            style={{
              ...BTN_SECONDARY_STYLE,
              border: 'none',
              backgroundColor: activeTab === 'archive' ? SURFACE_BASE : 'transparent',
              fontWeight: activeTab === 'archive' ? 600 : 500,
            }}
          >
            <Cpu size={14} />
            固件归档
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'matrix'}
            data-testid="tab-compat-matrix"
            onClick={() => setActiveTab('matrix')}
            style={{
              ...BTN_SECONDARY_STYLE,
              border: 'none',
              backgroundColor: activeTab === 'matrix' ? SURFACE_BASE : 'transparent',
              fontWeight: activeTab === 'matrix' ? 600 : 500,
            }}
          >
            <Layers size={14} />
            配套矩阵
          </button>
        </TabList>
      </div>

      {activeTab === 'archive' ? (
        <div
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          data-testid="firmware-archive-view"
        >
          <div style={{ ...CARD_STYLE, padding: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <input
                aria-label="搜索固件"
                data-testid="fw-search-input"
                style={{ ...INPUT_STYLE, width: 220 }}
                placeholder="搜索固件编码 / 版本 / SHA-256..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
              />
              <RdSelect
                aria-label="按固件类型筛选"
                data-testid="fw-filter-kind"
                style={{ ...INPUT_STYLE, width: 145 }}
                value={kindFilter}
                onValueChange={(nextValue) => setKindFilter(nextValue as FirmwareKind | 'ALL')}
                options={[
                  { value: 'ALL', label: '全部类型' },
                  ...FIRMWARE_KINDS.map((k) => ({ value: k, label: FIRMWARE_KIND_LABELS[k] })),
                ]}
              />
              <RdSelect
                aria-label="按目标 MCU 筛选"
                data-testid="fw-filter-mcu"
                style={{ ...INPUT_STYLE, width: 150 }}
                value={mcuFilter}
                onValueChange={(nextValue) => setMcuFilter(nextValue)}
                options={[
                  { value: '', label: '全部 MCU/平台' },
                  ...targetMcus.map((mcu) => ({ value: mcu, label: mcu })),
                ]}
              />
              <RdSelect
                aria-label="按受控状态筛选"
                data-testid="fw-filter-state"
                style={{ ...INPUT_STYLE, width: 135 }}
                value={stateFilter}
                onValueChange={(nextValue) => setStateFilter(nextValue as FirmwareLifecycleState | 'ALL')}
                options={[
                  { value: 'ALL', label: '全部状态' },
                  ...FIRMWARE_LIFECYCLE_STATES.map((st) => ({ value: st, label: FIRMWARE_LIFECYCLE_LABELS[st] })),
                ]}
              />
              <button
                type="button"
                style={BTN_SECONDARY_STYLE}
                onClick={() => void loadFirmwares()}
                disabled={loadingArchive}
              >
                <RefreshCw size={13} />
                刷新
              </button>
              <div style={{ marginLeft: 'auto' }}>
                <button
                  type="button"
                  data-testid="fw-create-btn"
                  style={BTN_PRIMARY_STYLE}
                  onClick={() => {
                    setEditingFw(null);
                    setModalError(null);
                    setModalOpen(true);
                  }}
                >
                  <Plus size={14} />
                  新建固件归档
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: TEXT_SECONDARY }}>
              {FIRMWARE_LIFECYCLE_STATES.map((st) => (
                <span key={st} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <StatusDot color={LIFECYCLE_DOT_COLOR[st]} />
                  {FIRMWARE_LIFECYCLE_LABELS[st]}：{countsByState[st]}
                </span>
              ))}
            </div>
          </div>

          {archiveError && (
            <div
              role="alert"
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: '1px solid var(--cs-border)',
                backgroundColor: 'var(--cs-danger-bg)',
                color: 'var(--cs-danger-fg)',
                fontSize: 12,
              }}
            >
              {archiveError}
            </div>
          )}

          <FirmwareArchiveTable
            firmwares={firmwares}
            loading={loadingArchive}
            copiedHash={copiedHash}
            onCopySha256={(hash) => void handleCopySha256(hash)}
            onEdit={(fw) => {
              setEditingFw(fw);
              setModalError(null);
              setModalOpen(true);
            }}
            onTransition={(fw, target) => void handleTransition(fw, target)}
          />
        </div>
      ) : (
        <CompatMatrixView
          productSapCode={productSapInput}
          availableProductCodes={availableProducts}
          bom={productBom}
          firmwares={firmwares}
          loading={loadingMatrix}
          saving={savingCompat}
          errorMessage={matrixError}
          copiedHash={copiedHash}
          onProductCodeChange={setProductSapInput}
          onQueryProduct={(code) => {
            autoSelectedInitialRef.current = true;
            setProductSapInput(code);
            void loadProductBom(code);
          }}
          onCopySha256={(hash) => void handleCopySha256(hash)}
          onUpsertCompat={handleUpsertCompat}
          onDeleteCompat={handleDeleteCompat}
        />
      )}

      <FirmwareArchiveModal
        open={modalOpen}
        editing={editingFw}
        submitting={savingFw}
        errorMessage={modalError}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveFirmware}
      />
    </section>
  );
}
