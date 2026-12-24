import React, { useEffect, useId, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { mediaLimits, mediaTypes, type MediaKind } from '../../shared/lead-media';
import { normalizePhone, type LeadIntent } from '../../shared/lead-domain';
import {
  asrExtractLead,
  checkLeadDedup,
  createLead,
  CrmApiError,
  makeEventKey,
  multimodalCaptureLead,
  prefillLeadFromMedia,
  suggestLead,
  type DedupCheckResponse,
  type IntakeResponse,
  type LeadMetadata,
  type LeadRecord,
  type LeadSuggestionResponse,
} from '../api';
import {
  channelOptions,
  formatOwnerLabel,
  formatProductLineLabel,
  formatShortDate,
  formatTwoLevelChannel,
  resolveScopeLabel,
} from '../lead-helpers';

type CreateMode = 'standard' | 'asr' | 'multimodal';

export interface InlineLeadCreateBarProps {
  metadata: LeadMetadata;
  readOnly: boolean;
  existingLeads?: readonly LeadRecord[];
  onCreated(result: IntakeResponse): void;
  onClose(): void;
}

const INTENT_OPTIONS = [
  { value: '', label: '自动推导意向' },
  { value: 'high', label: '高意向' },
  { value: 'medium', label: '中意向' },
  { value: 'low', label: '低意向' },
] as const;

function readMedia(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reader.onabort = () => reject(new Error('无法读取素材'));
    reader.readAsDataURL(file);
  });
}

function formatRecordingTimer(seconds: number): string {
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function InlineLeadCreateBar({
  metadata,
  readOnly,
  existingLeads = [],
  onCreated,
  onClose,
}: InlineLeadCreateBarProps) {
  const idPrefix = useId();
  const [mode, setMode] = useState<CreateMode>('standard');
  const [company, setCompany] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [requirementSummary, setRequirementSummary] = useState('');

  // Collapsible "more options" (manual overrides)
  const [moreOpen, setMoreOpen] = useState(false);
  const [productLine, setProductLine] = useState(metadata.productLines[0] ?? '');
  const manualLine = useRef(false);
  const [source, setSource] = useState('');
  const [intent, setIntent] = useState<string>('');
  const [nextFollowAt, setNextFollowAt] = useState('');
  const [proxyPurchase, setProxyPurchase] = useState(false);
  const [terminalCompany, setTerminalCompany] = useState('');

  // Voice mode state (dual mode: file drop/select + MediaRecorder mic)
  const [transcript, setTranscript] = useState('');
  const [audioFileName, setAudioFileName] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceFallbackNotice, setVoiceFallbackNotice] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // Multimodal image/card paste & drop state
  const [mediaText, setMediaText] = useState('');
  const [attachedImages, setAttachedImages] = useState<Array<{ id: string; name: string }>>([]);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [prefilling, setPrefilling] = useState<MediaKind | null>(null);
  const [mediaNotice, setMediaNotice] = useState('');
  const pendingMedia = useRef<AbortController | null>(null);
  const recordingSession = useRef(0);
  const activeChannels = channelOptions(metadata.leadChannels);

  // Real-time phone dedup state
  const [dedupState, setDedupState] = useState<{
    checking: boolean;
    phone: string | null;
    result: DedupCheckResponse | null;
    error: string | null;
  }>({ checking: false, phone: null, result: null, error: null });

  // AI auto-suggestion state
  const [suggestState, setSuggestState] = useState<{
    loading: boolean;
    data: LeadSuggestionResponse | null;
    error: string | null;
  }>({ loading: false, data: null, error: null });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNotice, setSubmitNotice] = useState<string | null>(null);

  const dedupSeqRef = useRef(0);
  const dedupAbortRef = useRef<AbortController | null>(null);
  const suggestSeqRef = useRef(0);
  const suggestAbortRef = useRef<AbortController | null>(null);

  const noProductLines = metadata.productLines.length === 0;
  const writeDisabled = readOnly || noProductLines;

  useEffect(() => {
    if (!metadata.productLines.length) {
      setProductLine('');
    } else if (!metadata.productLines.includes(productLine)) {
      setProductLine(metadata.productLines[0]);
    }
  }, [metadata.productLines, productLine]);

  // Cleanup active media stream on unmount
  useEffect(() => {
    return () => {
      pendingMedia.current?.abort();
      recordingSession.current++;
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
        mediaStreamRef.current?.getTracks().forEach(track => track.stop());
      } catch {
        // Ignore cleanup errors in headless or closed browser contexts.
      }
    };
  }, []);

  // Live recording timer
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => {
      setRecordingSeconds(prev => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  // Real-time phone dedup check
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

  // Debounced AI suggestLead preview when requirementSummary is entered
  useEffect(() => {
    suggestAbortRef.current?.abort();
    const trimmed = requirementSummary.trim();
    if (!trimmed || writeDisabled) {
      setSuggestState({ loading: false, data: null, error: null });
      return;
    }
    const seq = ++suggestSeqRef.current;
    const controller = new AbortController();
    suggestAbortRef.current = controller;

    const timer = window.setTimeout(() => {
      setSuggestState(prev => ({ loading: true, data: prev.data, error: null }));
      suggestLead(
        {
          requirementSummary: trimmed,
          ...(company.trim() ? { companyName: company.trim() } : {}),
          ...(productLine ? { productLine } : {}),
          ...(source ? { source } : {}),
          ...(proxyPurchase ? { proxyPurchase: true } : {}),
        },
        controller.signal,
      )
        .then(data => {
          if (seq !== suggestSeqRef.current || controller.signal.aborted) return;
          setSuggestState({ loading: false, data, error: null });
        })
        .catch(error => {
          if (seq !== suggestSeqRef.current || controller.signal.aborted) return;
          const message = error instanceof CrmApiError ? error.message : 'AI 推导暂时不可用';
          setSuggestState({ loading: false, data: null, error: message });
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [requirementSummary, company, productLine, source, proxyPurchase, writeDisabled]);

  const productLineOptions = metadata.productLines.map(line => ({
    value: line,
    label: resolveScopeLabel(line),
  }));

  // Find same-company lead with a different phone to inform user of original salesperson
  const sameCompanyMatch = company.trim().length >= 2
    ? existingLeads.find(item => item.company.trim().toLowerCase() === company.trim().toLowerCase())
    : undefined;

  function switchMode(next: CreateMode) {
    if (next === mode) return;
    pendingMedia.current?.abort();
    pendingMedia.current = null;
    recordingSession.current++;
    if (mediaRecorderRef.current) handleStopRecording();
    setRecording(false);
    setPrefilling(null);
    setMediaNotice('');
    setMode(next);
  }

  async function prefill(files: readonly File[], mediaKind: MediaKind) {
    if (writeDisabled || submitting || pendingMedia.current) return;
    const controller = new AbortController();
    pendingMedia.current = controller;
    setPrefilling(mediaKind);
    setMediaNotice('');
    const notices = new Set<string>();
    const hintText = mediaKind === 'image' ? mediaText : '';
    try {
      for (const file of files) {
        const mimeType = file.type.split(';')[0].trim().toLowerCase();
        if (!mediaTypes[mediaKind].includes(mimeType) || !file.size || file.size > mediaLimits[mediaKind]) {
          notices.add(mediaKind === 'image' ? '请选择不超过 6 MiB 的 PNG、JPEG 或 WebP 图片。'
            : '请选择不超过 15 MiB 的 MP3、MP4、M4A、WAV、WebM 或 OGG 音频。');
          continue;
        }
        const dataBase64 = await readMedia(file);
        if (controller.signal.aborted) return;
        const result = await prefillLeadFromMedia({
          mediaKind, mimeType, dataBase64, fileName: file.name,
          ...(hintText.trim() ? { hintText: hintText.trim().slice(0, 2000) } : {}),
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.ok) {
          notices.add(result.message || '识别失败，请重试或手动补充客户信息。');
          continue;
        }
        // Preserve manual edits, including edits made while a request was in flight.
        if (result.companyName) setCompany(old => old || result.companyName);
        if (result.contactName) setContactName(old => old || result.contactName);
        if (result.phone) setPhone(old => old || result.phone);
        if (result.requirementText) setRequirementSummary(old => old || result.requirementText);
        if (mediaKind === 'audio') setTranscript(old => old || result.transcript || result.requirementText || '');
        if (activeChannels.some(item => item.value === result.channelCode)) setSource(old => old || result.channelCode);
        if (!manualLine.current && metadata.productLines.includes(result.productLine)) {
          setProductLine(old => old === metadata.productLines[0] ? result.productLine : old);
        }
        for (const warning of result.warnings ?? []) notices.add(warning);
        notices.add('识别完成，请核对预填信息。');
      }
    } catch {
      notices.add('识别失败，请重试或手动补充客户信息。');
    } finally {
      if (!controller.signal.aborted) {
        pendingMedia.current = null;
        setMediaNotice([...notices].join(' '));
        setPrefilling(null);
      }
    }
  }

  function handleSelectAudioFile(file: File | null | undefined) {
    if (audioInputRef.current) audioInputRef.current.value = '';
    if (!file || prefilling || recording || writeDisabled || submitting) return;
    setAudioFileName(file.name);
    setVoiceFallbackNotice(null);
    void prefill([file], 'audio');
  }

  async function handleStartRecording() {
    if (writeDisabled || submitting || prefilling || recording) return;
    const session = ++recordingSession.current;
    setVoiceFallbackNotice(null);
    if (
      typeof window === 'undefined' ||
      typeof MediaRecorder === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setVoiceFallbackNotice('当前浏览器不支持麦克风录音，已自动降级为拖放或选择音视频文件模式。');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (session !== recordingSession.current || pendingMedia.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        if (session !== recordingSession.current) return;
        setRecording(false);
        const type = (recorder.mimeType || chunks[0]?.type || 'audio/webm').split(';')[0];
        handleSelectAudioFile(new File(chunks, '现场录音.' + type.split('/')[1], { type }));
      };
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setRecording(true);
      recorder.start();
    } catch {
      mediaStreamRef.current?.getTracks().forEach(track => track.stop());
      setVoiceFallbackNotice('未获取到麦克风权限或设备不可用，已自动降级为拖放或选择音视频文件模式。');
      setRecording(false);
    }
  }

  function handleStopRecording() {
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach(track => track.stop());
    } catch {
      setRecording(false);
      setVoiceFallbackNotice('录音结束失败，请重新录制或上传音频。');
    }
    mediaRecorderRef.current = null;
    mediaStreamRef.current = null;
  }

  function appendImageFiles(images: readonly File[]) {
    if (imageInputRef.current) imageInputRef.current.value = '';
    if (!images.length || prefilling || writeDisabled || submitting) return;
    void prefill(images, 'image');
    setAttachedImages(prev => [
      ...prev,
      ...images.map((file, idx) => ({
        id: `img_${Date.now().toString(36)}_${idx}`,
        name: file.name || `粘贴截图_${prev.length + idx + 1}.png`,
      })),
    ]);
  }

  function handleMultimodalPaste(event: React.ClipboardEvent) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      event.preventDefault();
      appendImageFiles(imageFiles);
      return;
    }
    const pastedFiles = Array.from(event.clipboardData?.files ?? []);
    if (pastedFiles.length > 0) {
      event.preventDefault();
      appendImageFiles(pastedFiles);
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (writeDisabled || submitting || prefilling || recording) return;
    setSubmitError(null);
    setSubmitNotice(null);

    const common = {
      eventKey: makeEventKey(mode === 'standard' ? 'create' : mode === 'asr' ? 'asr' : 'mm'),
      region: metadata.region,
      productLine: productLine || undefined,
      company: company.trim() || undefined,
      contactName: contactName.trim() || undefined,
      phone: phone.trim() || undefined,
      source: source || undefined,
      intent: (intent || undefined) as LeadIntent | undefined,
      nextFollowAt: nextFollowAt.trim() || undefined,
      requirementSummary: requirementSummary.trim() || undefined,
      ...(proxyPurchase ? { proxyPurchase: true } : {}),
      ...(terminalCompany.trim() ? { terminalCompany: terminalCompany.trim() } : {}),
    };

    setSubmitting(true);
    try {
      let result: IntakeResponse;
      if (mode === 'asr') {
        const effectiveTranscript = transcript.trim() || requirementSummary.trim();
        if (!effectiveTranscript) {
          setSubmitError('请先拖放音视频文件、录音或输入语音转写内容');
          setSubmitting(false);
          return;
        }
        result = await asrExtractLead({ ...common, transcript: effectiveTranscript });
      } else if (mode === 'multimodal') {
        if (!mediaText.trim() && !requirementSummary.trim() && !common.company && !common.phone) {
          setSubmitError('请先识别图片或手动填写客户信息');
          return;
        }
        const parts: Array<{ seq: number; type: 'text' | 'image' | 'voice'; text: string; reference?: string }> = [];
        const textBody = mediaText.trim() || requirementSummary.trim();
        if (textBody) {
          parts.push({ seq: 0, type: 'text', text: textBody });
        }
        for (const img of attachedImages) {
          parts.push({ seq: parts.length, type: 'image', text: '', reference: img.id });
        }
        if (!parts.length) {
          setSubmitError('请拖放/粘贴名片截图或填写图文摘要内容');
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

      // Clear draft only after confirmed server success.
      setCompany('');
      setContactName('');
      setPhone('');
      setRequirementSummary('');
      setSource('');
      manualLine.current = false;
      setProductLine(metadata.productLines[0] ?? '');
      setIntent('');
      setNextFollowAt('');
      setProxyPurchase(false);
      setTerminalCompany('');
      setTranscript('');
      setAudioFileName(null);
      setMediaNotice('');
      setMediaText('');
      setAttachedImages([]);
      setDedupState({ checking: false, phone: null, result: null, error: null });
      setSuggestState({ loading: false, data: null, error: null });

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
  const suggestion = suggestState.data;

  return (
    <section
      className="sw-crm-surface sw-crm-inline-create"
      aria-label="快速新建线索"
      data-slot="inline-lead-create"
      onPaste={mode === 'multimodal' ? handleMultimodalPaste : undefined}
    >
      <div className="sw-crm-create-head">
        <h2 className="sw-crm-create-title">快速新建线索</h2>
        <div className="sw-crm-create-modes">
          <div className="sw-crm-create-modes" role="group" aria-label="录入方式">
            <Button
              size="sm"
              variant={mode === 'standard' ? 'secondary' : 'ghost'}
              disabled={writeDisabled}
              onClick={() => switchMode('standard')}
            >
              标准输入
            </Button>
            <Button
              size="sm"
              variant={mode === 'asr' ? 'secondary' : 'ghost'}
              disabled={writeDisabled}
              onClick={() => switchMode('asr')}
            >
              语音预填
            </Button>
            <Button
              size="sm"
              variant={mode === 'multimodal' ? 'secondary' : 'ghost'}
              disabled={writeDisabled}
              onClick={() => switchMode('multimodal')}
            >
              图文预填
            </Button>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label="关闭新建线索"
            onClick={onClose}
          >
            ×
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
        {mode === 'asr' && (
          <div
            className="sw-crm-dropzone"
            data-slot="voice-dropzone"
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              handleSelectAudioFile(e.dataTransfer.files?.[0]);
            }}
          >
            <div className="sw-crm-dropzone-row">
              <p className="sw-crm-dropzone-hint">
                拖放或选择音视频文件（支持 .mp4 / .mp3 / .m4a / .wav），或使用麦克风开口录音
              </p>
              <div className="sw-crm-inline-row">
                <input
                  ref={audioInputRef}
                  type="file"
                  accept=".mp4,.mp3,.m4a,.wav,audio/*,video/mp4"
                  aria-label="选择音视频文件"
                  className="sw-crm-file-input"
                  disabled={writeDisabled || submitting}
                  onChange={e => handleSelectAudioFile(e.target.files?.[0])}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={writeDisabled || submitting || Boolean(prefilling) || recording}
                  onClick={() => audioInputRef.current?.click()}
                >
                  选择音视频文件
                </Button>
                {recording ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleStopRecording}
                  >
                    停止并识别（{formatRecordingTimer(recordingSeconds)}）
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={writeDisabled || submitting || Boolean(prefilling)}
                    onClick={() => void handleStartRecording()}
                  >
                    开口录音
                  </Button>
                )}
              </div>
            </div>
            {audioFileName && (
              <div className="sw-crm-media-chips">
                <span className="sw-crm-media-chip">已加载音频：{audioFileName}</span>
              </div>
            )}
            {voiceFallbackNotice && (
              <div className="sw-crm-dedup-hint" data-tone="warn" role="status">
                {voiceFallbackNotice}
              </div>
            )}
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-transcript`}>语音转写内容</label>
              <Textarea
                id={`${idPrefix}-transcript`}
                name="transcript"
                aria-label="语音转写内容"
                rows={2}
                placeholder="录音识别或粘贴语音转写内容，系统将自动提取主体与采购需求"
                value={transcript}
                disabled={writeDisabled || submitting}
                onChange={e => {
                  setTranscript(e.target.value);
                  if (!requirementSummary.trim()) {
                    setRequirementSummary(e.target.value);
                  }
                }}
              />
            </div>
          </div>
        )}

        {mode === 'multimodal' && (
          <div
            className="sw-crm-dropzone"
            data-slot="multimodal-dropzone"
            tabIndex={0}
            aria-label="图文名片上传与粘贴区"
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              appendImageFiles(Array.from(e.dataTransfer.files ?? []));
            }}
          >
            <div className="sw-crm-dropzone-row">
              <p className="sw-crm-dropzone-hint">
                拖拽图片或名片到此处、点击选择文件，或直接按 Ctrl+V / Cmd+V 粘贴截图
              </p>
              <div className="sw-crm-inline-row">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  aria-label="选择图片或名片"
                  className="sw-crm-file-input"
                  disabled={writeDisabled || submitting}
                  onChange={e => appendImageFiles(Array.from(e.target.files ?? []))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={writeDisabled || submitting || Boolean(prefilling)}
                  onClick={() => imageInputRef.current?.click()}
                >
                  选择图片/名片
                </Button>
              </div>
            </div>
            {attachedImages.length > 0 && (
              <div className="sw-crm-media-chips" data-slot="attached-images">
                {attachedImages.map(img => (
                  <span key={img.id} className="sw-crm-media-chip">
                    <span>{img.name}</span>
                    <button
                      type="button"
                      disabled={Boolean(prefilling)}
                      aria-label={`移除 ${img.name}`}
                      onClick={() => setAttachedImages(prev => prev.filter(item => item.id !== img.id))}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="sw-crm-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-mediaText`}>图文摘要内容（可选）</label>
              <Input
                id={`${idPrefix}-mediaText`}
                name="mediaText"
                aria-label="图文摘要内容"
                placeholder="补充名片或聊天截图摘要"
                value={mediaText}
                disabled={writeDisabled || submitting}
                onChange={e => setMediaText(e.target.value)}
              />
            </div>
          </div>
        )}

        {(prefilling || mediaNotice) && (
          <div className="sw-crm-dedup-hint" role="status" aria-live="polite">
            {prefilling === 'image' ? '正在识别图片内容…' : prefilling === 'audio' ? '正在转写并提取线索…' : mediaNotice}
          </div>
        )}

        {/* Row 1: 3 equal columns, items-end 0px aligned */}
        <div className="sw-crm-create-grid" data-slot="inline-create-row1">
          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-company`}>公司名称 *</label>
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
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-contactName`}>联系人姓名 *</label>
            <Input
              id={`${idPrefix}-contactName`}
              name="contactName"
              aria-label="联系人姓名"
              placeholder="联系人姓名"
              value={contactName}
              disabled={writeDisabled || submitting}
              onChange={e => setContactName(e.target.value)}
            />
          </div>

          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-phone`}>手机号 *</label>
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
        </div>

        {/* Row 2: full-width requirement + unique solid primary button */}
        <div className="sw-crm-create-row2" data-slot="inline-create-row2">
          <div className="sw-crm-field" data-slot="inline-create-field">
            <label className="sw-crm-field-label" htmlFor={`${idPrefix}-requirement`}>客户需求与应用场景 *</label>
            <Input
              id={`${idPrefix}-requirement`}
              name="requirementSummary"
              aria-label="客户需求与应用场景"
              placeholder="简述客户应用场景、采购设备或核心诉求，系统将自动推导产线、意向与首通建议"
              value={requirementSummary}
              disabled={writeDisabled || submitting}
              onChange={e => setRequirementSummary(e.target.value)}
            />
          </div>

          <Button type="submit" variant="default" disabled={writeDisabled || submitting || Boolean(prefilling) || recording}>
            {submitting ? '提交中…' : '录入线索'}
          </Button>
        </div>

        {/* Real-time phone dedup feedback */}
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
                查重预警：该手机号已存在记录（仅同号判重，超 24h 需复核）。
                {matchedSources.map(item => {
                  if (item.masked) return ` [${item.source}: 已有记录，无权查看详情]`;
                  if (item.reference && typeof item.reference === 'object') {
                    return ` [${item.source}: ${item.reference.leadCode ?? ''} ${item.reference.company ?? ''}]`;
                  }
                  return ` [${item.source}: 已命中]`;
                })}
              </span>
            ) : sameCompanyMatch ? (
              <span>
                查重通过：同公司异号放行（该公司已有跟进人：{formatOwnerLabel(sameCompanyMatch)}，可直接录入）。
              </span>
            ) : (
              <span>查重通过：未发现重复手机号，可直接录入（同公司异号放行）。</span>
            )}
          </div>
        )}

        {/* AI auto-suggestion light preview strip */}
        {(suggestState.loading || suggestion) && (
          <div className="sw-crm-suggest-strip" data-slot="ai-suggest-preview" role="status">
            {suggestState.loading && !suggestion ? (
              <span className="sw-crm-cell-sub">AI 正在根据需求推导产线、获知渠道与首通建议…</span>
            ) : suggestion ? (
              <>
                <div className="sw-crm-suggest-meta">
                  <strong>AI 自动推导：</strong>
                  <span>产线：{formatProductLineLabel(suggestion.productLine)}</span>
                  <span>获知渠道：{formatTwoLevelChannel(suggestion.source, null, metadata.leadChannels)}</span>
                  <span className="sw-crm-num">
                    意向：{suggestion.grade} 级（{suggestion.score} 分）
                  </span>
                  <span className="sw-crm-num">
                    建议跟进日：{formatShortDate(suggestion.nextFollowAt)}
                  </span>
                </div>
                <div className="sw-crm-cell-sub">
                  推荐方案：{suggestion.recommendedSolution}
                </div>
                <div className="sw-crm-cell-sub">
                  首通建议：{suggestion.firstCallAdvice}
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* Collapsible More Options (5 manual overrides) */}
        <div className="sw-crm-more-toggle">
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen(prev => !prev)}
          >
            {moreOpen ? '收起更多选项' : '更多选项（手动覆盖）'}
          </Button>
        </div>

        {moreOpen && (
          <div className="sw-crm-create-more-grid" data-slot="inline-create-more">
            <div className="sw-crm-field" data-slot="inline-create-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-productLine`}>授权产线</label>
              <Select
                id={`${idPrefix}-productLine`}
                label="授权产线"
                name="productLine"
                value={productLine}
                options={productLineOptions}
                disabled={writeDisabled || submitting}
                onValueChange={line => { manualLine.current = true; setProductLine(line); }}
              />
            </div>

            <div className="sw-crm-field" data-slot="inline-create-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-source`}>获知渠道</label>
              <Select
                id={`${idPrefix}-source`}
                label="获知渠道"
                name="source"
                value={source}
                options={[{ value: '', label: '自动推导渠道' }, ...activeChannels]}
                disabled={writeDisabled || submitting}
                onValueChange={setSource}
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
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-nextFollowAt`}>建议跟进日</label>
              <Input
                id={`${idPrefix}-nextFollowAt`}
                name="nextFollowAt"
                aria-label="建议跟进日"
                type="date"
                value={nextFollowAt}
                disabled={writeDisabled || submitting}
                onChange={e => setNextFollowAt(e.target.value)}
              />
            </div>

            <div className="sw-crm-field" data-slot="inline-create-field">
              <label className="sw-crm-field-label" htmlFor={`${idPrefix}-terminalCompany`}>代采终端客户</label>
              <div className="sw-crm-inline-row">
                <span className="sw-crm-checkbox-inline">
                  <Checkbox
                    aria-label="是否代采"
                    checked={proxyPurchase}
                    disabled={writeDisabled || submitting}
                    onCheckedChange={next => setProxyPurchase(next === true)}
                  />
                  <span>代采</span>
                </span>
                <Input
                  id={`${idPrefix}-terminalCompany`}
                  name="terminalCompany"
                  aria-label="代采终端客户"
                  placeholder="终端使用单位"
                  value={terminalCompany}
                  disabled={writeDisabled || submitting || !proxyPurchase}
                  onChange={e => setTerminalCompany(e.target.value)}
                />
              </div>
            </div>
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
      </form>
    </section>
  );
}
