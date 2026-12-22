import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import {
  DRAFT_BOM_STATUS_LABELS,
  type DraftBomCreateInput,
  type DraftBomRecord,
  type DraftBomStatus,
} from '../../shared/draft-ebom/index';
import {
  CARD_STYLE,
  DRAFT_EBOM_TOKENS,
  INPUT_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
} from './styles';

const STATUS_DOT_COLOR: Record<DraftBomStatus, string> = {
  draft: DRAFT_EBOM_TOKENS.info,
  frozen: DRAFT_EBOM_TOKENS.amber,
  promoted_to_sap: DRAFT_EBOM_TOKENS.success,
};

export type DraftEbomSubmitResult =
  | boolean
  | void
  | { ok: boolean; saved?: boolean; refreshed?: boolean };

function isSubmitSucceeded(res: DraftEbomSubmitResult): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') return res.ok || Boolean(res.saved);
  return true;
}

export interface DraftListProps {
  items: DraftBomRecord[];
  selectedId: number | null;
  loading: boolean;
  busy: boolean;
  defaultProjectId?: string;
  onSelect: (id: number) => void;
  onCreateBom: (input: DraftBomCreateInput) => Promise<DraftEbomSubmitResult>;
}

export function DraftList({
  items,
  selectedId,
  loading,
  busy,
  defaultProjectId = '',
  onSelect,
  onCreateBom,
}: DraftListProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [productName, setProductName] = useState('');
  const [version, setVersion] = useState('EVT-0.1');
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [planningModelCode, setPlanningModelCode] = useState('');
  const productNameInputRef = useRef<HTMLInputElement | null>(null);
  const pendingFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!busy && pendingFocusRef.current) {
      const target = pendingFocusRef.current;
      pendingFocusRef.current = null;
      if (target.isConnected && !target.hasAttribute('disabled')) {
        target.focus();
      } else {
        productNameInputRef.current?.focus();
      }
    }
  }, [busy]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((b) =>
      [b.draftCode, b.productName, b.version, b.projectId ?? '', b.planningModelCode ?? '']
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [items, searchQuery]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!productName.trim() || busy) return;
    const formEl = e.currentTarget;
    const activeBefore =
      document.activeElement instanceof HTMLElement && formEl.contains(document.activeElement)
        ? document.activeElement
        : null;
    const restoreFocus = () => {
      const target =
        activeBefore && activeBefore.isConnected && formEl.contains(activeBefore)
          ? activeBefore
          : productNameInputRef.current;
      if (!target) return;
      if (!target.hasAttribute('disabled')) {
        target.focus();
      } else {
        pendingFocusRef.current = target;
      }
    };
    try {
      const res = await onCreateBom({
        productName: productName.trim(),
        version: version.trim() || 'EVT-0.1',
        projectId: projectId.trim() || null,
        planningModelCode: planningModelCode.trim() || null,
      });
      if (!isSubmitSucceeded(res)) {
        restoreFocus();
        return;
      }
      setShowCreate(false);
      setProductName('');
      setPlanningModelCode('');
    } catch {
      restoreFocus();
    }
  };

  return (
    <aside aria-label="草稿列表" style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div
        style={{
          padding: '12px 14px',
          borderBottom: NEUTRAL_BORDER,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 14 }}>NPI 草稿 BOM</span>
        <button
          type="button"
          data-action="toggle-create-bom"
          style={PRIMARY_BTN_STYLE}
          onClick={() => setShowCreate((v) => !v)}
        >
          <Plus size={14} />
          <span>新建草稿</span>
        </button>
      </div>

      {showCreate ? (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          data-form="create-draft-bom"
          style={{
            padding: 12,
            borderBottom: NEUTRAL_BORDER,
            background: DRAFT_EBOM_TOKENS.surfaceMuted,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <input
            ref={productNameInputRef}
            aria-label="整机名称"
            placeholder="整机名称（如 DEMO5112 测试设备）"
            value={productName}
            onChange={(e) => setProductName(e.target.value)}
            style={INPUT_STYLE}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input
              aria-label="阶段版本"
              placeholder="EVT-0.1"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              style={INPUT_STYLE}
            />
            <input
              aria-label="规划型号"
              placeholder="规划型号"
              value={planningModelCode}
              onChange={(e) => setPlanningModelCode(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <input
            aria-label="关联项目 ID"
            placeholder="关联项目 ID（可选）"
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            style={INPUT_STYLE}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button
              type="button"
              style={SECONDARY_BTN_STYLE}
              onClick={() => setShowCreate(false)}
            >
              取消
            </button>
            <button type="submit" style={PRIMARY_BTN_STYLE} disabled={busy || !productName.trim()}>
              创建
            </button>
          </div>
        </form>
      ) : null}

      <div style={{ padding: '10px 12px', borderBottom: NEUTRAL_BORDER }}>
        <div style={{ position: 'relative' }}>
          <Search
            size={14}
            color={DRAFT_EBOM_TOKENS.textSecondary}
            style={{ position: 'absolute', left: 9, top: 9 }}
          />
          <input
            aria-label="搜索草稿 BOM"
            placeholder="搜索编号 / 整机 / 型号"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%', paddingLeft: 28 }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', overflowY: 'auto', maxHeight: 560 }}>
        {loading ? (
          <div style={{ padding: 16, color: DRAFT_EBOM_TOKENS.textSecondary }}>加载中...</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 16, color: DRAFT_EBOM_TOKENS.textSecondary }}>暂无草稿 BOM</div>
        ) : (
          filtered.map((item) => {
            const active = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                data-draft-bom-item={item.draftCode}
                data-selected={active ? 'true' : 'false'}
                aria-current={active ? 'true' : undefined}
                onClick={() => onSelect(item.id)}
                style={{
                  textAlign: 'left',
                  padding: '10px 14px',
                  border: 'none',
                  borderBottom: NEUTRAL_BORDER,
                  background: active ? DRAFT_EBOM_TOKENS.surfaceActive : DRAFT_EBOM_TOKENS.surface,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: 12,
                      fontWeight: active ? 600 : 500,
                      color: active ? DRAFT_EBOM_TOKENS.brand : DRAFT_EBOM_TOKENS.textPrimary,
                    }}
                  >
                    {item.draftCode}
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 11,
                      color: DRAFT_EBOM_TOKENS.textSecondary,
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 999,
                        background: STATUS_DOT_COLOR[item.status],
                      }}
                    />
                    {DRAFT_BOM_STATUS_LABELS[item.status]}
                  </span>
                </div>
                <div style={{ fontWeight: 500, color: DRAFT_EBOM_TOKENS.textPrimary }}>
                  {item.productName}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 11,
                    color: DRAFT_EBOM_TOKENS.textSecondary,
                  }}
                >
                  <span>{item.version}</span>
                  <span>{item.rowCount} 行</span>
                  {item.newPartCount > 0 ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 999,
                          background: DRAFT_EBOM_TOKENS.amber,
                        }}
                      />
                      {item.newPartCount} 新料
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}

export { DraftList as DraftEbomSidebar };
