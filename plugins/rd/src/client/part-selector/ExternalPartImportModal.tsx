import React, { useEffect, useId, useState, type FormEvent } from 'react';
import { PROVIDER_LABELS, type ExternalPart, type PartDuplicate, type PartImportResult } from '../../shared/part-selector';
import { formatTierPrices } from './PartCompareModal';
import { PartSelectorDialog } from './PartSelectorDialog';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { partSelectorApi, type PartSelectorApi } from './partSelectorApi';
import { buttonStyle, partStyles as s } from './partSelectorStyles';

const ERROR = '暂无法核验，请重试';

export function ExternalPartImportModal({
  part, api = partSelectorApi, initialSapCode = '', onClose,
}: {
  part: ExternalPart;
  api?: PartSelectorApi;
  initialSapCode?: string;
  onClose: () => void;
}) {
  const radioName = useId();
  const [chosenPath, setChosenPath] = useState<'new' | 'avl'>();
  const [enteredSapCode, setEnteredSapCode] = useState<string>();
  const [checking, setChecking] = useState(true);
  const [duplicate, setDuplicate] = useState<PartDuplicate | null>(null);
  const [checkError, setCheckError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [submitError, setSubmitError] = useState('');
  const [result, setResult] = useState<PartImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const { provider, externalPartNo } = part;
  const defaultPath = initialSapCode || duplicate ? 'avl' : 'new';
  const defaultSapCode = initialSapCode || duplicate?.sapCode || '';
  const path = duplicate ? 'avl' : chosenPath ?? defaultPath;
  const sapCode = enteredSapCode ?? defaultSapCode;
  const isDirty = !result && (path !== defaultPath || sapCode !== defaultSapCode);

  useEffect(() => {
    let active = true;
    setChecking(true);
    setCheckError('');
    api.checkDuplicate({ provider, externalPartNo }).then((data) => {
      if (!active) return;
      setDuplicate(data);
    }).catch((error: unknown) => {
      if (active) setCheckError(error instanceof Error ? error.message : ERROR);
    }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [api, provider, externalPartNo, attempt]);

  const disabled = busy || checking || Boolean(checkError) || Boolean(result)
    || (path === 'new' && Boolean(duplicate)) || (path === 'avl' && !sapCode.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setBusy(true);
    setSubmitError('');
    const ref = { provider, externalPartNo };
    try {
      const data = await (path === 'new' ? api.importNew(ref) : api.importAvl(ref, sapCode.trim()));
      if (data.status === 'duplicate') {
        setDuplicate(data.existing);
        setEnteredSapCode(data.existing.sapCode);
      } else {
        setResult(data);
      }
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : ERROR);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PartSelectorDialog title="一键引入公司库" onClose={onClose} closeDisabled={busy} protectChanges={isDirty}>
      <form onSubmit={(event) => void submit(event)} style={{ display: 'grid', gap: 12 }}>
        <div style={{ ...s.panel, ...s.padded }}>
          <strong>{part.manufacturer} {part.mpn}</strong>
          <div style={s.muted}>{PROVIDER_LABELS[provider]} · {externalPartNo} {part.packageCode && `· ${part.packageCode}`}</div>
          <div>公开目录参考价 {formatTierPrices(part.publicTierPrices)}</div>
          {part.parameters.length > 0 && <div style={s.muted}>{part.parameters.map(({ label, value }) => `${label} ${value}`).join(' · ')}</div>}
          {part.datasheetUrl && <a href={part.datasheetUrl} target="_blank" rel="noreferrer noopener">公开规格书</a>}
        </div>

        {checking && <div role="status">正在核验 MPN 与物料编码…</div>}
        {checkError && <div role="alert" style={s.error}>
          {checkError} <button type="button" style={buttonStyle()} onClick={() => setAttempt((value) => value + 1)}>重新核验</button>
        </div>}
        {!checking && !checkError && duplicate && (
          <div role="status" style={s.notice}>公司库已存在 {duplicate.sapCode} {duplicate.name}。可为已有料号提交二供核验。</div>
        )}
        {!checking && !checkError && !duplicate && <div role="status">公司库查重通过</div>}

        <fieldset disabled={busy || Boolean(result)} style={{ ...s.panel, padding: 10 }}>
          <legend>引入路径</legend>
          <div style={s.row}>
            <label><input type="radio" name={radioName} style={s.checkbox} checked={path === 'new'}
              disabled={Boolean(duplicate)} onChange={() => setChosenPath('new')} />发起新料申请</label>
            <label><input type="radio" name={radioName} style={s.checkbox} checked={path === 'avl'}
              onChange={() => setChosenPath('avl')} />加二供 AVL</label>
          </div>
          {path === 'avl' && <label style={{ display: 'grid', gap: 4, marginTop: 8 }}>目标 SAP 料号
            <input style={s.field} value={sapCode} maxLength={120} required
              onChange={(event) => setEnteredSapCode(event.currentTarget.value)} />
          </label>}
        </fieldset>

        {submitError && <div role="alert" style={s.error}>{submitError}</div>}
        {result && <div role="status">{result.status === 'already_qualified'
          ? '该二供已在公司 AVL 中'
          : result.status === 'duplicate' ? '' : `${result.status === 'created' ? '已提交' : result.status === 'existing_candidate' ? '已有二供核验记录' : '已有待处理记录'} ${result.requestNo}`}</div>}

        <footer style={{ ...s.row, justifyContent: 'flex-end' }}>
          <button type="button" disabled={busy} style={buttonStyle(false, busy)} onClick={dismissOverlayFromButton}>{result ? '完成' : '取消'}</button>
          {!result && <button type="submit" disabled={disabled} style={buttonStyle(true, disabled)}>
            {busy ? '提交中…' : path === 'new' ? '提交新料申请' : '提交二供候选'}
          </button>}
        </footer>
      </form>
    </PartSelectorDialog>
  );
}
