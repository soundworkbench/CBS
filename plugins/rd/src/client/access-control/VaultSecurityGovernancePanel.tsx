import React, { useEffect, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { deferPanel } from '../deferPanel';
import { numericCell } from '../ui/WorkbenchDensity';
import { requestAccessControlAction } from './accessControlApi';
import {
  AC_TOKENS, bannerStyle, cardStyle, secondaryBtnStyle, tdStyle, thStyle,
} from './accessControlStyles';
import { formatAccessRoles } from './MembersRolesView';
import type { getVaultPosture } from '../../server/git-vault/posture';

type Posture = Awaited<ReturnType<typeof getVaultPosture>>;
type Inventory = Posture['inventorySummary'];

const reasons: Record<string, string> = {
  encrypted_header_blocked: '加密上传拦截',
  cross_package_oid_denied: '跨包访问拦截',
  cross_package_oid_reuse_denied: '跨包复用拦截',
  confidentiality_denied: '密级权限不足',
  oid_reuse_confidentiality_denied: '密级复用受限',
  oid_confidentiality_downgrade_denied: '密级降级拦截',
  unindexed_oid_reuse_denied: '未登记对象复用拦截',
  forged_lfs_pointer_text_blocked: '伪造文件指针拦截',
  protected_branch_direct_commit_denied: '受保护分支提交拦截',
  lfs_object_integrity_failed: '文件完整性校验失败',
  admin_required: '管理页越权访问',
};

function percent(count: number, total: number) {
  if (!total) return '—';
  return Math.floor(count * 1000 / total) / 10 + '%';
}

function InventoryOverview({ inventory }: { inventory: Inventory }) {
  const { totalFiles, plaintextReadyCount, encryptedPendingCount, unverifiedCount, blockedUploads7d } = inventory;
  const metrics = [
    ['受控仓存量图档', totalFiles],
    ['明文可直看', plaintextReadyCount],
    ['待替换终端加密件', encryptedPendingCount],
    ['近 7 天拦截加密上传', blockedUploads7d],
  ] as const;
  return (
    <section aria-label="图档安全概览" style={cardStyle}>
      <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(148px, 1fr))', gap: 16, margin: 0 }}>
        {metrics.map(([label, count]) => (
          <div key={label}>
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd style={{ margin: '4px 0 0', fontSize: 24, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {count.toLocaleString('zh-CN')}
              {label === '明文可直看' && totalFiles > 0 && (
                <span className="text-[13px] text-muted-foreground" style={{ marginInlineStart: 8 }}>
                  {percent(count, totalFiles)}
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {totalFiles === 0 ? <p role="status">暂无存量图档</p> : (
        <>
          <div role="meter" aria-label="明文可直看占比" aria-valuemin={0} aria-valuemax={totalFiles}
            aria-valuenow={plaintextReadyCount} aria-valuetext={percent(plaintextReadyCount, totalFiles)}
            style={{ display: 'flex', borderRadius: 6, overflow: 'hidden', marginTop: 16, height: 8, background: AC_TOKENS.bgSubtle }}>
            <span style={{ width: plaintextReadyCount * 100 / totalFiles + '%', background: AC_TOKENS.success }} />
            <span style={{ width: encryptedPendingCount * 100 / totalFiles + '%', background: AC_TOKENS.warning }} />
          </div>
          <div className="text-[13px]" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 8 }}>
            <span style={{ color: AC_TOKENS.success }}>明文 {plaintextReadyCount}</span>
            <span style={{ color: AC_TOKENS.warning }}>加密 {encryptedPendingCount}</span>
            {unverifiedCount > 0 && <span>待核验 {unverifiedCount} 件，缺少受控仓索引</span>}
          </div>
        </>
      )}
    </section>
  );
}

function ProductLedger({ inventory }: { inventory: Inventory }) {
  if (!inventory.totalFiles) return null;
  const numericThStyle: React.CSSProperties = { ...thStyle, ...numericCell, whiteSpace: 'nowrap' };
  const numericTdStyle: React.CSSProperties = { ...tdStyle, ...numericCell, whiteSpace: 'nowrap' };
  return (
    <section style={{ ...cardStyle, minWidth: 0 }}>
      <h3 className="text-sm font-semibold">产品空间 · 加密件清零台账</h3>
      <div role="region" aria-label="按产品空间统计图档" style={{ overflowX: 'auto' }}>
        <Table aria-label="按产品空间统计图档" style={{ width: '100%' }}>
          <TableHeader><TableRow>
            <TableHead scope="col" style={thStyle}>产品空间</TableHead>
            {['存量', '明文', '待替换', '待核验', '明文占比'].map(label => (
              <TableHead scope="col" key={label} style={numericThStyle}>
                <span className="rd-align-right rd-col-nowrap">{label}</span>
              </TableHead>
            ))}
          </TableRow></TableHeader>
          <TableBody>
            {inventory.byProduct.map(row => (
              <TableRow key={row.productKey}>
                <TableCell style={tdStyle}>{row.productName}
                  {row.productKey && row.productKey !== row.productName && (
                    <span className="text-muted-foreground"> · {row.productKey}</span>
                  )}
                </TableCell>
                {[row.totalCount, row.plaintextCount, row.pendingEncryptedCount, row.unverifiedCount,
                  percent(row.plaintextCount, row.totalCount)].map((value, index) => (
                  <TableCell key={index} style={numericTdStyle}>
                    <span className="rd-align-right rd-col-nowrap">{value}</span>
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

function SecurityLedger({ events }: { events: Posture['recentSecurityEvents'] }) {
  return (
    <section style={{ ...cardStyle, minWidth: 0 }}>
      <h3 className="text-sm font-semibold">近期拦截与越权审计</h3>
      {events.length === 0 ? <p className="text-[13px] text-muted-foreground">暂无拦截与越权记录</p> : (
        <div role="region" aria-label="最近 20 条安全事件">
          <Table aria-label="最近 20 条安全事件">
            <TableHeader><TableRow>{['发生时间', '操作角色', '拦截原因'].map(label => <TableHead key={label} style={thStyle}>{label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{events.map(event => {
              const role = formatAccessRoles(event.actorRoleLabel);
              return (
                <TableRow key={event.id}>
                  <TableCell className="rd-col-nowrap" style={tdStyle}>
                    <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('zh-CN', { hour12: false })}</time>
                  </TableCell>
                  <TableCell className="rd-col-nowrap" style={tdStyle}>{/[\u4e00-\u9fff]/.test(role) ? role : '其他角色'}</TableCell>
                  <TableCell style={tdStyle}>{reasons[event.reason] ?? '图档访问受限'}</TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

// Stay in the existing lazy access-control panel chunk. Start the live read
// only when an authorized viewer opens this tab.
export const VaultSecurityGovernancePanel = deferPanel(async () => {
  return function VaultSecurityGovernancePanel() {
    const [data, setData] = useState<Posture>();
    const [failed, setFailed] = useState(false);
    const [loading, setLoading] = useState(true);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
      let active = true;
      let timer: number | undefined;
      async function load() {
        setLoading(true);
        try {
          const response = await requestAccessControlAction<Posture>('plmVaultPosture');
          if (!active) return;
          setData(response);
          setFailed(false);
          timer = window.setTimeout(load, 60_000);
        } catch {
          if (!active) return;
          setData(undefined);
          setFailed(true);
        } finally {
          if (active) setLoading(false);
        }
      }
      void load();
      return () => {
        active = false;
        window.clearTimeout(timer);
      };
    }, [revision]);

    return (
      <div className="grid min-w-0 gap-4" style={{ display: 'grid', minWidth: 0, gap: 16 }} aria-busy={loading}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minWidth: 0 }}>
          <h2 className="text-base font-semibold">受控仓安全台账</h2>
          <button type="button" style={{ ...secondaryBtnStyle, flexShrink: 0, whiteSpace: 'nowrap' }}
            disabled={loading} onClick={() => setRevision(n => n + 1)}>{loading ? '加载中…' : '刷新'}</button>
        </div>
        {failed && <div role="alert" style={bannerStyle('error')}>无法读取安全台账，请确认访问权限后刷新。</div>}
        {data && <>
          <InventoryOverview inventory={data.inventorySummary} />
          <ProductLedger inventory={data.inventorySummary} />
          <SecurityLedger events={data.recentSecurityEvents} />
        </>}
      </div>
    );
  };
});
