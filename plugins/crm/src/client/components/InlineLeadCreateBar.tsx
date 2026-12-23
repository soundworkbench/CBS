import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Input, Select, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { normalizePhone, type LeadIntent } from '../../shared/lead-domain';
import {
  asrExtractLead,
  checkLeadDedup,
  createLead,
  CrmApiError,
  makeEventKey,
  multimodalCaptureLead,
  type DedupCheckResponse,
  type IntakeResponse,
  type LeadMetadata,
} from '../api';
import { resolveScopeLabel } from '../lead-helpers';

type CreateMode = 'standard' | 'asr' | 'multimodal';

export interface InlineLeadCreateBarProps {
  metadata: LeadMetadata;
  readOnly: boolean;
  onCreated(result: IntakeResponse): void;
}

const INTENT_OPTIONS = [
  { value: '', label: '未选择意向' },
  { value: 'high', label: '高意向' },
  { value: 'medium', label: '中意向' },
  { value: 'low', label: '低意向' },
] as const;

export function InlineLeadCreateBar({ metadata, readOnly, onCreated }: InlineLeadCreateBarProps) {
  const idPrefix = useId();
  const [mode, setMode] = useState<CreateMode>('standard');
  const [company, setCompany] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [productLine, setProductLine] = useState(metadata.productLines[0] ?? '');
  const [source, setSource] = useState('');
  const [intent, setIntent] = useState<string>('');
  const [nextFollowAt, setNextFollowAt] = useState('');
  const [transcript, setTranscript] = useState('');
  const [mediaText, setMediaText] = useState('');
  const [mediaRef, setMediaRef] = useState('');

  const [dedupState, setDedupState] = useState<{
    checking: boolean;
    phone: string | null;
    result: DedupCheckResponse | null;
    error: string | null;
  }>({ checking: false, phone: null, result: null, error: null });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  const dedupSeqRef = useRef(0);
  const dedupAbortRef = useRef<AbortController | null>(null);

  const noProductLines = metadata.productLines.length === 0;
  const writeDisabled = readOnly || noProductLines;

  useEffect(() => {
    if (!metadata.productLines.length) {
      setProductLine('');
    } else if (!metadata.productLines.includes(productLine)) {
      setProductLine(metadata.productLines[0]);
    }
  }, [metadata.productLines, productLine]);

  useEffect(() => {
    dedupAbortRef.current?.abort();
    const normalized = normalizePhone(phone);
    if (!normalized || writeDisabled) {
      setDedupState({ checking: false, phone: null, result: null, error: null });
      return;
    }
    const seq = ++dedupSeqRef.current;
    const controller = new AbortController();
    dedupAbortRef.current = controller;
    setDedupState({ checking: true, phone: normalized, result: null, error: null });

    checkLeadDedup(normalized, controller.signal)
      .then(result => {
        if (seq !== dedupSeqRef.current || controller.signal.aborted) return;
        setDedupState({ checking: false, phone: normalized, result, error: null });
      })
      .catch(error => {
        if (seq !== dedupSeqRef.current || controller.signal.aborted) return;
        const message = error instanceof CrmApiError ? error.message : '查重校验暂时不可用';
        setDedupState({ checking: false, phone: normalized, result: null, error: message });
      });

    return () => {
      controller.abort();
    };
  }, [phone, writeDisabled]);

  const productLineOptions = metadata.productLines.map(line => ({
    value: line,
    label: resolveScopeLabel(line),
  }));

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (writeDisabled || submitting) return;
    setSubmitError(null);
    setSubmitNotice(null);

    const common = {
      eventKey: makeEventKey(mode === 'standard' ? 'create' : mode === 'asr' ? 'asr' : 'mm'),
      region: metadata.region,
      productLine: productLine || undefined,
      company: company.trim() || undefined,
      contactName: contactName.trim() || undefined,
      phone: phone.trim() || undefined,
      source: source.trim() || undefined,
      intent: (intent || undefined) as LeadIntent | undefined,
      nextFollowAt: nextFollowAt.trim() || undefined,
    };

    setSubmitting(true);
    try {
      let result: IntakeResponse;
      if (mode === 'asr') {
        result = await asrExtractLead({ ...common, transcript: transcript.trim() });
      } else if (mode === 'multimodal') {
        const parts: Array<{ seq: number; type: 'text' | 'image' | 'voice'; text: string; reference?: string }> = [];
        if (mediaText.trim()) {
          parts.push({ seq: 0, type: 'text', text: mediaText.trim() });
        }
        if (mediaRef.trim()) {
          parts.push({ seq: parts.length, type: 'image', text: '', reference: mediaRef.trim() });
        }
        if (!parts.length) {
          setSubmitError('请填写图文文本内容或附件引用标识');
          setSubmitting(false);
          return;
        }
        result = await multimodalCaptureLead({ ...common, parts });
      } else {
        if (!common.company && !common.phone) {
          setSubmitError('请至少填写公司名称或有效手机号');
          setSubmitting(false);
          return;
        }
        result = await createLead(common);
      }

      // Only clear draft after a confirmed server success.
      setCompany('');
      setContactName('');
      setPhone('');
      setSource('');
      setIntent('');
      setNextFollowAt('');
      setTranscript('');
      setMediaText('');
      setMediaRef('');
      setDedupState({ checking: false, phone: null, result: null, error: null });

      if (result.reviewRequired) {
        setSubmitNotice(
          result.masked
            ? '检测到重复手机号或超 24h 回访，已写入复核队列且未覆盖原记录（原线索不可见）。'
            : `检测到重复手机号或超 24h 回访，已写入复核队列（关联 ${result.lead?.leadCode ?? '已有线索'}）。`,
        );
      } else if (result.merged) {
        setSubmitNotice(`已在 24h 内合并至现有线索 ${result.lead?.leadCode ?? ''}。`);
      } else {
        setSubmitNotice(`已录入线索 ${result.lead?.leadCode ?? ''}。`);
      }
      onCreated(result);
    } catch (error) {
      // Preserve draft inputs intact on failure.
      setSubmitError(error instanceof CrmApiError ? error.message : '录入失败，请检查输入后重试');
    } finally {
      setSubmitting(false);
    }
  }

  const matchedSources = dedupState.result?.sources.filter(item => item.matched === true) ?? [];

  return (
    <section className="sw-crm-surface sw-crm-inline-create" aria-label="行内快速录入线索" data-slot="inline-lead-create">
      <div className="sw-crm-create-head">
        <h2 className="sw-crm-create-title">快速录入线索</h2>
        <div className="sw-crm-create-modes" role="group" aria-label="录入方式">
          <Button
            size="sm"
            variant={mode === 'standard' ? 'secondary' : 'ghost'}
            disabled={writeDisabled}
            onClick={() => setMode('standard')}
          >
            标准录入
          </Button>
          <Button
            size="sm"
            variant={mode === 'asr' ? 'secondary' : 'ghost'}
            disabled={writeDisabled}
            onClick={() => setMode('asr')}
          >
            语音预填
          </Button>
          <Button
            size="sm"
            variant={mode === 'multimodal' ? 'secondary' : 'ghost'}
            disabled={writeDisabled}
            onClick={() => setMode('multimodal')}
          >
            图文预填
          </Button>
        </div>
      </div>

      {writeDisabled && (
        <div className="sw-crm-readonly-banner" role="status">
          {readOnly
            ? '当前账号为只读权限，仅可查看线索，无法新建或修改。'
            : '当前账号尚未分配可用产线，暂无法录入新线索。'}
        </div>
      )}

      <form onSubmit={handleSubmit} className="sw-crm-inline-create">
        <div className="sw-crm-create-grid" data-slot="inline-create-grid">
          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-company`}>公司名称</label>
            <Input
              id={`${idPrefix}-company`}
              name="company"
              aria-label="公司名称"
              placeholder="输入客户公司全称"
              value={company}
              disabled={writeDisabled || submitting}
              onChange={e => setCompany(e.target.value)}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-contactName`}>联系人</label>
            <Input
              id={`${idPrefix}-contactName`}
              name="contactName"
              aria-label="联系人"
              placeholder="联系人姓名"
              value={contactName}
              disabled={writeDisabled || submitting}
              onChange={e => setContactName(e.target.value)}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-phone`}>手机号</label>
            <Input
              id={`${idPrefix}-phone`}
              name="phone"
              aria-label="手机号"
              placeholder="输入手机号实时查重"
              value={phone}
              disabled={writeDisabled || submitting}
              onChange={e => setPhone(e.target.value)}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-productLine`}>授权产线</label>
            <Select
              id={`${idPrefix}-productLine`}
              label="授权产线"
              name="productLine"
              value={productLine}
              options={productLineOptions}
              disabled={writeDisabled || submitting}
              onValueChange={setProductLine}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-source`}>渠道来源</label>
            <Input
              id={`${idPrefix}-source`}
              name="source"
              aria-label="渠道来源"
              placeholder="如官网咨询、展会、客户介绍"
              value={source}
              disabled={writeDisabled || submitting}
              onChange={e => setSource(e.target.value)}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-intent`}>采购意向</label>
            <Select
              id={`${idPrefix}-intent`}
              label="采购意向"
              name="intent"
              value={intent}
              options={INTENT_OPTIONS}
              disabled={writeDisabled || submitting}
              onValueChange={setIntent}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-nextFollowAt`}>下次跟进日期</label>
            <Input
              id={`${idPrefix}-nextFollowAt`}
              name="nextFollowAt"
              aria-label="下次跟进日期"
              type="date"
              value={nextFollowAt}
              disabled={writeDisabled || submitting}
              onChange={e => setNextFollowAt(e.target.value)}
            />
          </div>
        </div>

        {mode === 'asr' && (
          <div className="sw-crm-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-transcript`}>语音转写文本</label>
            <Textarea
              id={`${idPrefix}-transcript`}
              name="transcript"
              aria-label="语音转写文本"
              rows={2}
              placeholder="粘贴语音转写内容，系统将自动抽取公司、意向与跟进时间"
              value={transcript}
              disabled={writeDisabled || submitting}
              onChange={e => setTranscript(e.target.value)}
            />
          </div>
        )}

        {mode === 'multimodal' && (
          <div className="sw-crm-create-grid">
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-mediaText`}>图文摘要内容</label>
              <Input
                id={`${idPrefix}-mediaText`}
                name="mediaText"
                aria-label="图文摘要内容"
                placeholder="输入名片或聊天摘录"
                value={mediaText}
                disabled={writeDisabled || submitting}
                onChange={e => setMediaText(e.target.value)}
              />
            </div>
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-mediaRef`}>图片引用编号</label>
              <Input
                id={`${idPrefix}-mediaRef`}
                name="mediaRef"
                aria-label="图片引用编号"
                placeholder="可选，如 img_card_01"
                value={mediaRef}
                disabled={writeDisabled || submitting}
                onChange={e => setMediaRef(e.target.value)}
              />
            </div>
          </div>
        )}

        {dedupState.checking && (
          <div className="sw-crm-dedup-hint" role="status">
            正在校验手机号重复情况…
          </div>
        )}

        {!dedupState.checking && dedupState.error && (
          <div className="sw-crm-dedup-hint" data-tone="warn" role="status">
            查重提示：{dedupState.error}
          </div>
        )}

        {!dedupState.checking && dedupState.result?.checked && (
          <div
            className="sw-crm-dedup-hint"
            data-tone={dedupState.result.duplicate ? 'warn' : undefined}
            role="status"
            data-slot="dedup-feedback"
          >
            {dedupState.result.duplicate ? (
              <span>
                查重预警：该手机号已存在记录（已有跟进人或超 24h 需复核；同公司异号放行）。
                {matchedSources.map(item => {
                  if (item.masked) return ` [${item.source}: 已有记录，无权查看详情]`;
                  if (item.reference && typeof item.reference === 'object') {
                    return ` [${item.source}: ${item.reference.leadCode ?? ''} ${item.reference.company ?? ''}]`;
                  }
                  return ` [${item.source}: 已命中]`;
                })}
              </span>
            ) : (
              <span>查重通过：未发现重复手机号，可直接录入（同公司异号放行）。</span>
            )}
          </div>
        )}

        {submitError && (
          <Alert variant="destructive" role="alert">
            {submitError}
          </Alert>
        )}

        {submitNotice && (
          <Alert role="status">
            {submitNotice}
          </Alert>
        )}

        <div className="sw-crm-create-footer">
          <Button type="submit" variant="default" disabled={writeDisabled || submitting}>
            {submitting
              ? '提交中…'
              : mode === 'asr'
                ? '语音预填录入'
                : mode === 'multimodal'
                  ? '图文预填录入'
                  : '录入线索'}
          </Button>
        </div>
      </form>
    </section>
  );
}
