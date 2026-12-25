import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CellCode,
  CellText,
  DetailDrawer,
  Label,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, Download, Edit3, GitBranch, Send, ShieldAlert } from 'lucide-react';
import {
  exportQuote,
  getQuote,
  isBlockedConflictError,
  isForbiddenError,
  isStaleConflictError,
  isUnauthorizedError,
  reviseQuote,
  sendQuote,
  voidQuote,
  type QuoteDealOption,
  type QuoteExportDocument,
  type QuoteRecord,
} from './api';
import { formatDateShort, QUOTE_STATUS_LABELS, QUOTE_STATUS_TONES } from './labels';

export interface QuoteDetailDrawerProps {
  open: boolean;
  quote: QuoteRecord | null;
  versions: readonly QuoteRecord[];
  dealMap: ReadonlyMap<string, QuoteDealOption>;
  onOpenChange: (open: boolean) => void;
  onSelectVersion: (quote: QuoteRecord) => void;
  onEditFullPage: (quoteId: string) => void;
  onMutated: (notice: string, updated?: QuoteRecord) => void;
  onAuthError: (error: unknown) => void;
}

export function QuoteDetailDrawer({
  open,
  quote,
  versions,
  dealMap,
  onOpenChange,
  onSelectVersion,
  onEditFullPage,
  onMutated,
  onAuthError,
}: QuoteDetailDrawerProps) {
  const [detail, setDetail] = useState<QuoteRecord | null>(quote);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [exportedDoc, setExportedDoc] = useState<QuoteExportDocument | null>(null);

  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);

  useEffect(() => {
    setDetail(quote);
    setNotice(null);
    setErrorText(null);
    setExportedDoc(null);
    if (!open || !quote) return;
    const controller = new AbortController();
    setLoading(true);
    getQuote(quote.id, controller.signal)
      .then(full => {
        if (controller.signal.aborted) return;
        setDetail(full);
        setLoading(false);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (isUnauthorizedError(error) || isForbiddenError(error)) {
          onAuthError(error);
          return;
        }
        setLoading(false);
      });
    return () => controller.abort();
  }, [open, quote?.id, onAuthError]);

  const current = detail ?? quote;
  const deal = current?.dealId ? dealMap.get(current.dealId) : undefined;
  const actions = current?.allowedActions ?? [];

  const canEdit = current?.status === 'draft' && actions.includes('save');
  const canRevise = current?.status === 'approved' && actions.includes('revise');
  const canExport = current?.status === 'approved' && actions.includes('export');
  const canSend = current?.status === 'approved' && actions.includes('send');
  const canVoid = (current?.status === 'draft' || current?.status === 'approved') && actions.includes('void');

  const refreshCurrent = async () => {
    if (!current) return;
    try {
      const latest = await getQuote(current.id);
      setDetail(latest);
    } catch (error) {
      if (isUnauthorizedError(error) || isForbiddenError(error)) onAuthError(error);
    }
  };

  const handleRevise = async () => {
    if (!current || current.lockVersion === undefined) return;
    setBusyAction('revise');
    setErrorText(null);
    try {
      const nextDraft = await reviseQuote({ id: current.id, lockVersion: current.lockVersion });
      onMutated(`已创建修订草稿 ${nextDraft.quoteNo} v${nextDraft.versionNo}`, nextDraft);
      onEditFullPage(nextDraft.id);
    } catch (error) {
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isBlockedConflictError(error) || isStaleConflictError(error)) {
        await refreshCurrent();
        setErrorText('当前版本不可修订（可能已有活跃草稿或状态已变更），已刷新最新状态。');
      } else {
        setErrorText(error instanceof Error ? error.message : '修订失败，请稍后重试。');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleExport = async () => {
    if (!current || current.lockVersion === undefined) return;
    setBusyAction('export');
    setErrorText(null);
    try {
      const doc = await exportQuote({ id: current.id, lockVersion: current.lockVersion });
      setExportedDoc(doc);
      setNotice(`服务端已生成正式报价单 ${doc.quoteNo} v${doc.versionNo}`);
    } catch (error) {
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isBlockedConflictError(error) || isStaleConflictError(error)) {
        await refreshCurrent();
        setErrorText('报价状态已变更，仅当前有效的已批准版本可正式导出，已刷新最新状态。');
      } else {
        setErrorText(error instanceof Error ? error.message : '导出失败，请稍后重试。');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSend = async () => {
    if (!current || current.lockVersion === undefined) return;
    setBusyAction('send');
    setErrorText(null);
    try {
      await sendQuote({ id: current.id, lockVersion: current.lockVersion });
      setNotice('已通过服务端正式发出报价单。');
      onMutated('已正式发出报价单');
    } catch (error) {
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isBlockedConflictError(error) || isStaleConflictError(error)) {
        await refreshCurrent();
        setErrorText('报价状态已变更，当前不可发出，已刷新最新状态（不会自动重发）。');
      } else {
        setErrorText(error instanceof Error ? error.message : '发出失败，请稍后重试。');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmVoid = async () => {
    if (!current || current.lockVersion === undefined) return;
    const trimmed = voidReason.trim();
    if (!trimmed) {
      setVoidError('请填写作废原因');
      return;
    }
    setBusyAction('void');
    setVoidError(null);
    try {
      const updated = await voidQuote({ id: current.id, lockVersion: current.lockVersion, reason: trimmed });
      setDetail(updated);
      setVoidDialogOpen(false);
      setVoidReason('');
      onMutated(`已作废报价单 ${updated.quoteNo} v${updated.versionNo}`, updated);
    } catch (error) {
      if (isUnauthorizedError(error) || isForbiddenError(error)) {
        onAuthError(error);
        return;
      }
      if (isBlockedConflictError(error) || isStaleConflictError(error)) {
        await refreshCurrent();
        setVoidError('单据状态已更新，当前不可作废，已刷新最新状态。');
      } else {
        setVoidError(error instanceof Error ? error.message : '作废失败，请稍后重试。');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const blockBypassCopy = (event: React.SyntheticEvent) => {
    if (current?.status !== 'approved') {
      event.preventDefault();
    }
  };

  return (
    <>
      <DetailDrawer
        open={open}
        onOpenChange={onOpenChange}
        size="lg"
        title={deal ? `${deal.name} · 报价详情` : '报价单详情'}
        code={current ? `${current.quoteNo} v${current.versionNo}` : undefined}
        status={
          current ? (
            <StatusPill tone={QUOTE_STATUS_TONES[current.status]}>
              {QUOTE_STATUS_LABELS[current.status]}
            </StatusPill>
          ) : undefined
        }
        onOpenFullDetail={canEdit && current ? () => onEditFullPage(current.id) : undefined}
        fullDetailLabel="整页编辑"
        footer={
          current && (canEdit || canRevise || canExport || canSend || canVoid) ? (
            <div className="sw-crm-quotes-actions">
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => onEditFullPage(current.id)}>
                  <Edit3 size={14} aria-hidden />
                  整页编辑
                </Button>
              )}
              {canRevise && (
                <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleRevise()}>
                  <GitBranch size={14} aria-hidden />
                  修订新版本
                </Button>
              )}
              {canExport && (
                <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleExport()}>
                  <Download size={14} aria-hidden />
                  正式导出
                </Button>
              )}
              {canSend && (
                <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleSend()}>
                  <Send size={14} aria-hidden />
                  正式发出
                </Button>
              )}
              {canVoid && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" disabled={busyAction !== null}>
                      更多
                      <ChevronDown size={14} aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => { setVoidError(null); setVoidDialogOpen(true); }}>
                      作废报价单
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          ) : undefined
        }
      >
        {!current ? null : (
          <div
            className={`sw-crm-quotes-drawer-body${current.status !== 'approved' ? ' sw-crm-quotes-no-select' : ''}`}
            onContextMenu={blockBypassCopy}
            onCopy={blockBypassCopy}
          >
            {loading && <WorkbenchLoading message="正在加载最新报价明细…" />}

            {notice && (
              <Alert>
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            )}

            {errorText && (
              <Alert variant="destructive">
                <AlertDescription>{errorText}</AlertDescription>
              </Alert>
            )}

            {current.requiresApproval && (
              <Badge variant="destructive" data-testid="drawer-approval-badge">
                <ShieldAlert size={13} aria-hidden />
                触发底价特批 · 审批级别 L{current.approvalLevel ?? 1}
              </Badge>
            )}

            {current.reason && (
              <Alert variant="destructive">
                <AlertDescription>
                  {current.status === 'void' ? '作废原因：' : '驳回原因：'}
                  {current.reason}
                </AlertDescription>
              </Alert>
            )}

            {versions.length > 1 && (
              <div className="sw-crm-quotes-field">
                <span className="sw-crm-quotes-kv-label">同单号历史版本</span>
                <div className="sw-crm-quotes-versions">
                  {versions.map(v => (
                    <Button
                      key={v.id}
                      size="sm"
                      variant={v.id === current.id ? 'secondary' : 'outline'}
                      onClick={() => onSelectVersion(v)}
                    >
                      v{v.versionNo} · {QUOTE_STATUS_LABELS[v.status]}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="sw-crm-quotes-kv-grid">
              <div className="sw-crm-quotes-kv-item">
                <span className="sw-crm-quotes-kv-label">报价单号</span>
                <CellCode>{current.quoteNo}</CellCode>
              </div>
              <div className="sw-crm-quotes-kv-item">
                <span className="sw-crm-quotes-kv-label">有效期至</span>
                <span className="sw-crm-quotes-num">{formatDateShort(current.expiresAt)}</span>
              </div>
              <div className="sw-crm-quotes-kv-item">
                <span className="sw-crm-quotes-kv-label">含税总额</span>
                <span className="sw-crm-quotes-num">{current.currency} {current.grossTotal}</span>
              </div>
              <div className="sw-crm-quotes-kv-item">
                <span className="sw-crm-quotes-kv-label">不含税总额</span>
                <span className="sw-crm-quotes-num">{current.currency} {current.netTotal}</span>
              </div>
              {deal?.accountName && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">关联客户</span>
                  <CellText>{deal.accountName}</CellText>
                </div>
              )}
              {deal?.name && (
                <div className="sw-crm-quotes-kv-item">
                  <span className="sw-crm-quotes-kv-label">关联商机</span>
                  <CellText>{deal.name}</CellText>
                </div>
              )}
            </div>

            {Array.isArray(current.items) && current.items.length > 0 && (
              <div className="sw-crm-quotes-table-wrap">
                <Table aria-label="报价单明细">
                  <TableHeader>
                    <TableRow>
                      <TableHead>产品 / 规格</TableHead>
                      <TableHead align="right">数量</TableHead>
                      <TableHead align="right">单价</TableHead>
                      <TableHead align="right">折扣</TableHead>
                      <TableHead align="right">行小计</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {current.items.map((item, idx) => (
                      <TableRow key={`${item.productCode ?? item.spec ?? idx}-${idx}`}>
                        <TableCell>
                          <CellText>{item.product?.name ?? item.productCode ?? item.spec ?? '—'}</CellText>
                        </TableCell>
                        <TableCell align="right" className="sw-crm-quotes-num">{item.qty}</TableCell>
                        <TableCell align="right" className="sw-crm-quotes-num">{item.unitPrice}</TableCell>
                        <TableCell align="right" className="sw-crm-quotes-num">{item.discount}</TableCell>
                        <TableCell align="right" className="sw-crm-quotes-num">{item.subtotal}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            {exportedDoc && (
              <Alert>
                <AlertDescription>
                  已取得服务端正式导出单据：<span className="sw-crm-quotes-mono">{exportedDoc.quoteNo} v{exportedDoc.versionNo}</span>（含税总额 {exportedDoc.currency} {exportedDoc.grossTotal}）
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}
      </DetailDrawer>

      <Dialog open={voidDialogOpen} onOpenChange={setVoidDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认作废报价单</DialogTitle>
            <DialogDescription>
              作废后该版本将无法编辑或提交。请填写作废原因后确认。
            </DialogDescription>
          </DialogHeader>
          <div className="sw-crm-quotes-field">
            <Label htmlFor="quote-void-reason">作废原因</Label>
            <Textarea
              id="quote-void-reason"
              value={voidReason}
              placeholder="请输入作废原因"
              onChange={e => {
                setVoidReason(e.target.value);
                setVoidError(null);
              }}
            />
            {voidError && <span className="sw-crm-quotes-field-error">{voidError}</span>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidDialogOpen(false)}>取消</Button>
            <Button variant="destructive" disabled={busyAction === 'void'} onClick={() => void handleConfirmVoid()}>
              确认作废
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
