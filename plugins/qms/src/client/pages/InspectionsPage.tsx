import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DetailDrawer,
  EntityLink,
  Input,
  Label,
  Select,
  StatusPill,
  Switch,
  Textarea,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchError,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchPagination,
  WorkbenchTabs,
  type ChoiceOption,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  QMS_FIRST_LOT_VERDICT_LABELS,
  QMS_INSPECTION_MODE_LABELS,
  QMS_INSPECTION_MODES,
  QMS_INSPECTION_STAGE_LABELS,
  QMS_INSPECTION_STAGES,
  QMS_INSPECTION_VERDICT_LABELS,
  QMS_INSPECTION_VERDICTS,
  QMS_PRODUCT_LINE_LABELS,
  QMS_PRODUCT_LINES,
  QMS_SIP_STATUS_LABELS,
  QMS_TRUST_LEVEL_LABELS,
  type QmsDecisionProof,
  type QmsFirstLotTrack,
  type QmsFirstLotVerdict,
  type QmsInspectionMode,
  type QmsInspectionRecord,
  type QmsInspectionStage,
  type QmsInspectionSuggestion,
  type QmsInspectionVerdict,
  type QmsProductLine,
  type QmsProofVerification,
  type QmsSipItem,
  type QmsSipStatus,
  type QmsSipTemplate,
} from '../../shared/inspection';
import {
  DEFAULT_QMS_ROLE_LABEL,
  EMPTY_QMS_CAPABILITIES,
} from '../../shared/roles';
import { QMS_ROUTES } from '../../shared/shell-domain';
import type { QmsNcrRecord, QmsPaginatedResult, QmsPartPlmContext } from '../../shared/types';
import {
  createQmsFirstLotTrack,
  createQmsInspection,
  createQmsSipTemplate,
  escalateQmsInspectionToNcr,
  fetchQmsDecisionProofDetail,
  fetchQmsFirstLotTracks,
  fetchQmsInspectionSuggestion,
  fetchQmsInspections,
  fetchQmsSipTemplates,
  lookupPartPlmContext,
  updateQmsSipTemplate,
  verifyQmsDecisionProof,
  verifyQmsFirstLotTrack,
  type CreateFirstLotTrackPayload,
  type CreateInspectionPayload,
  type QmsFirstLotListParams,
  type QmsInspectionListParams,
  type QmsSipListParams,
  type SaveSipTemplatePayload,
  type VerifyFirstLotTrackPayload,
} from '../api';
import {
  DecisionProofBlock,
  formatIsoDateTime,
  trustLevelTone,
} from '../components/DecisionProofBlock';
import type { QmsPageProps } from './DashboardPage';

export interface InspectionsPageApi {
  readonly listInspections: (
    params?: QmsInspectionListParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsInspectionRecord>>;
  readonly createInspection: (
    payload: CreateInspectionPayload,
  ) => Promise<{ item: QmsInspectionRecord }>;
  readonly escalateInspectionToNcr: (payload: {
    id?: number;
    expectedVersion?: number;
  }) => Promise<{ item: QmsInspectionRecord; ncr: QmsNcrRecord }>;
  readonly getDecisionProof: (
    params: { id?: number; proofCode?: string },
    signal?: AbortSignal,
  ) => Promise<{ item: QmsDecisionProof }>;
  readonly verifyDecisionProof: (
    params: { id?: number; proofCode?: string },
    signal?: AbortSignal,
  ) => Promise<QmsProofVerification>;
  readonly lookupPartPlmContext: (
    partCode: string,
    signal?: AbortSignal,
  ) => Promise<QmsPartPlmContext>;
  readonly listSipTemplates: (
    params?: QmsSipListParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsSipTemplate>>;
  readonly createSipTemplate: (
    payload: SaveSipTemplatePayload,
  ) => Promise<{ item: QmsSipTemplate }>;
  readonly updateSipTemplate: (
    payload: SaveSipTemplatePayload & { id: number; expectedVersion: number },
  ) => Promise<{ item: QmsSipTemplate }>;
  readonly suggestInspectionMode: (
    params: { partCode?: string; stage?: QmsInspectionStage; sipId?: number; exProofRequired?: boolean },
    signal?: AbortSignal,
  ) => Promise<QmsInspectionSuggestion>;
  readonly listFirstLotTracks: (
    params?: QmsFirstLotListParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsFirstLotTrack>>;
  readonly createFirstLotTrack: (
    payload: CreateFirstLotTrackPayload,
  ) => Promise<{ item: QmsFirstLotTrack }>;
  readonly verifyFirstLotTrack: (
    payload: VerifyFirstLotTrackPayload,
  ) => Promise<{ item: QmsFirstLotTrack }>;
}

const DEFAULT_INSPECTIONS_API: InspectionsPageApi = {
  listInspections: fetchQmsInspections,
  createInspection: createQmsInspection,
  escalateInspectionToNcr: escalateQmsInspectionToNcr,
  getDecisionProof: fetchQmsDecisionProofDetail,
  verifyDecisionProof: verifyQmsDecisionProof,
  lookupPartPlmContext,
  listSipTemplates: fetchQmsSipTemplates,
  createSipTemplate: createQmsSipTemplate,
  updateSipTemplate: updateQmsSipTemplate,
  suggestInspectionMode: fetchQmsInspectionSuggestion,
  listFirstLotTracks: fetchQmsFirstLotTracks,
  createFirstLotTrack: createQmsFirstLotTrack,
  verifyFirstLotTrack: verifyQmsFirstLotTrack,
};

export interface InspectionsPageProps extends QmsPageProps {
  readonly api?: Partial<InspectionsPageApi>;
  readonly onNavigate?: (path: string) => void;
}

type InspectionTabKey = 'executions' | 'sip' | 'first-lot';

const INSPECTION_TABS: readonly { key: InspectionTabKey; label: string }[] = [
  { key: 'executions', label: '检验执行' },
  { key: 'sip', label: 'SIP 模板' },
  { key: 'first-lot', label: '首批追踪' },
];

const STAGE_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部阶段' },
  ...QMS_INSPECTION_STAGES.map((stage) => ({
    value: stage,
    label: QMS_INSPECTION_STAGE_LABELS[stage],
  })),
];

const STAGE_FORM_OPTIONS: readonly ChoiceOption<QmsInspectionStage>[] = QMS_INSPECTION_STAGES.map(
  (stage) => ({
    value: stage,
    label: QMS_INSPECTION_STAGE_LABELS[stage],
  }),
);

const VERDICT_FILTER_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部判定' },
  ...QMS_INSPECTION_VERDICTS.map((verdict) => ({
    value: verdict,
    label: QMS_INSPECTION_VERDICT_LABELS[verdict],
  })),
];

const PRODUCT_LINE_OPTIONS: readonly ChoiceOption<QmsProductLine>[] = QMS_PRODUCT_LINES.map(
  (line) => ({
    value: line,
    label: QMS_PRODUCT_LINE_LABELS[line],
  }),
);

const SIP_STATUS_OPTIONS: readonly ChoiceOption<QmsSipStatus>[] = [
  { value: 'active', label: QMS_SIP_STATUS_LABELS.active },
  { value: 'retired', label: QMS_SIP_STATUS_LABELS.retired },
];

function verdictTone(verdict: QmsInspectionVerdict): 'ok' | 'danger' | 'warn' {
  if (verdict === 'pass') return 'ok';
  if (verdict === 'fail') return 'danger';
  return 'warn';
}

function firstLotTone(verdict: QmsFirstLotVerdict): 'ok' | 'danger' | 'warn' {
  if (verdict === 'passed') return 'ok';
  if (verdict === 'failed') return 'danger';
  return 'warn';
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError');
}

interface MeasurementDraft {
  name: string;
  spec: string;
  minVal?: number;
  maxVal?: number;
  unit?: string;
  actual: string;
  pass: boolean;
}

interface InspectionFormState {
  sipId: string;
  partCode: string;
  partName: string;
  stage: QmsInspectionStage;
  lotNo: string;
  supplierName: string;
  productLine: QmsProductLine;
  sampleQty: string;
  defectQty: string;
  defectCategory: string;
  ruleMode: QmsInspectionMode;
  manualExProof: boolean;
  exLockedBySip: boolean;
  exLockedByPlm: boolean;
  measurements: MeasurementDraft[];
}

const EMPTY_INSPECTION_FORM: InspectionFormState = {
  sipId: '',
  partCode: '',
  partName: '',
  stage: 'iqc',
  lotNo: '',
  supplierName: '',
  productLine: 'electroacoustic',
  sampleQty: '10',
  defectQty: '0',
  defectCategory: '',
  ruleMode: 'normal',
  manualExProof: false,
  exLockedBySip: false,
  exLockedByPlm: false,
  measurements: [],
};

interface SipItemDraft {
  name: string;
  spec: string;
  minVal: string;
  maxVal: string;
  unit: string;
}

interface SipFormState {
  id?: number;
  expectedVersion?: number;
  partCode: string;
  partCategory: string;
  stage: QmsInspectionStage;
  aqlLevel: string;
  inspectionMode: QmsInspectionMode;
  exProofRequired: boolean;
  status: QmsSipStatus;
  items: SipItemDraft[];
}

const EMPTY_SIP_FORM: SipFormState = {
  partCode: '',
  partCategory: '',
  stage: 'iqc',
  aqlLevel: 'AQL 0.65',
  inspectionMode: 'normal',
  exProofRequired: false,
  status: 'active',
  items: [{ name: '', spec: '', minVal: '', maxVal: '', unit: '' }],
};

interface FirstLotFormState {
  ecnCode: string;
  capaCode: string;
  partCode: string;
  lotNo: string;
  inspectionCode: string;
  notes: string;
}

const EMPTY_FIRST_LOT_FORM: FirstLotFormState = {
  ecnCode: '',
  capaCode: '',
  partCode: '',
  lotNo: '',
  inspectionCode: '',
  notes: '',
};

function buildModeOptions(exProofLocked: boolean): readonly ChoiceOption<QmsInspectionMode>[] {
  return QMS_INSPECTION_MODES.map((m) => ({
    value: m,
    label: QMS_INSPECTION_MODE_LABELS[m],
    disabled: exProofLocked && m === 'reduced',
  }));
}

export function InspectionsPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities = EMPTY_QMS_CAPABILITIES,
  api: apiOverride,
  onNavigate,
}: InspectionsPageProps) {
  const api = useMemo<InspectionsPageApi>(
    () => ({ ...DEFAULT_INSPECTIONS_API, ...apiOverride }),
    [apiOverride],
  );
  const canWrite = Boolean(capabilities.canManageInspections);

  const [activeTab, setActiveTab] = useState<InspectionTabKey>('executions');
  const [feedback, setFeedback] = useState<{ variant: 'default' | 'destructive'; text: string } | null>(null);

  // ── Tab 1: Executions state ────────────────────────────────────────────────
  const [inspections, setInspections] = useState<QmsInspectionRecord[]>([]);
  const [inspTotal, setInspTotal] = useState(0);
  const [inspPage, setInspPage] = useState(1);
  const inspPageSize = 20;
  const [stageFilter, setStageFilter] = useState('');
  const [verdictFilter, setVerdictFilter] = useState('');
  const [exProofOnly, setExProofOnly] = useState(false);
  const [inspSearch, setInspSearch] = useState('');
  const [inspLoading, setInspLoading] = useState(true);
  const [inspError, setInspError] = useState<string | null>(null);

  // Create inspection drawer
  const [createInspOpen, setCreateInspOpen] = useState(false);
  const [inspForm, setInspForm] = useState<InspectionFormState>(EMPTY_INSPECTION_FORM);
  const [inspSaving, setInspSaving] = useState(false);
  const [plmSyncLoading, setPlmSyncLoading] = useState(false);
  const [plmSyncResult, setPlmSyncResult] = useState<QmsPartPlmContext | null>(null);

  const mountedRef = useRef(true);
  const createInspOpenRef = useRef(false);
  const createPartCodeRef = useRef('');
  const createDrawerSessionRef = useRef(0);
  const createPlmSeqRef = useRef(0);
  const createPlmControllerRef = useRef<AbortController | null>(null);

  // Inspection detail drawer
  const [activeInsp, setActiveInsp] = useState<QmsInspectionRecord | null>(null);
  const [activeProof, setActiveProof] = useState<QmsDecisionProof | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [detailPlm, setDetailPlm] = useState<QmsPartPlmContext | null>(null);
  const [detailPlmLoading, setDetailPlmLoading] = useState(false);
  const [escalating, setEscalating] = useState(false);

  const activeInspRef = useRef<{ id: number; partCode: string } | null>(null);
  const detailPlmSeqRef = useRef(0);
  const detailPlmControllerRef = useRef<AbortController | null>(null);

  // ── Tab 2: SIP Templates state ─────────────────────────────────────────────
  const [sips, setSips] = useState<QmsSipTemplate[]>([]);
  const [sipTotal, setSipTotal] = useState(0);
  const [sipPage, setSipPage] = useState(1);
  const sipPageSize = 20;
  const [sipStageFilter, setSipStageFilter] = useState('');
  const [sipSearch, setSipSearch] = useState('');
  const [sipLoading, setSipLoading] = useState(false);
  const [sipError, setSipError] = useState<string | null>(null);

  // SIP create/edit drawer
  const [sipDrawerOpen, setSipDrawerOpen] = useState(false);
  const [sipForm, setSipForm] = useState<SipFormState>(EMPTY_SIP_FORM);
  const [sipSaving, setSipSaving] = useState(false);

  // Dynamic suggestion query
  const [suggestPartCode, setSuggestPartCode] = useState('');
  const [suggestStage, setSuggestStage] = useState<QmsInspectionStage>('iqc');
  const [suggestEx, setSuggestEx] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestion, setSuggestion] = useState<QmsInspectionSuggestion | null>(null);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  const suggestSeqRef = useRef(0);
  const suggestControllerRef = useRef<AbortController | null>(null);
  const suggestQueryRef = useRef<{
    partCode: string;
    stage: QmsInspectionStage;
    exProofRequired: boolean;
  }>({ partCode: '', stage: 'iqc', exProofRequired: false });

  // ── Tab 3: First-Lot Tracks state ──────────────────────────────────────────
  const [tracks, setTracks] = useState<QmsFirstLotTrack[]>([]);
  const [trackTotal, setTrackTotal] = useState(0);
  const [trackPage, setTrackPage] = useState(1);
  const trackPageSize = 20;
  const [trackSearch, setTrackSearch] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);

  const [createTrackOpen, setCreateTrackOpen] = useState(false);
  const [trackForm, setTrackForm] = useState<FirstLotFormState>(EMPTY_FIRST_LOT_FORM);
  const [trackSaving, setTrackSaving] = useState(false);

  const [activeTrack, setActiveTrack] = useState<QmsFirstLotTrack | null>(null);
  const [verifyInspCode, setVerifyInspCode] = useState('');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [verifyingTrack, setVerifyingTrack] = useState(false);

  // ── Data loaders ───────────────────────────────────────────────────────────
  const loadInspections = useCallback(
    async (signal?: AbortSignal) => {
      setInspLoading(true);
      setInspError(null);
      try {
        const res = await api.listInspections(
          {
            stage: (stageFilter || undefined) as QmsInspectionStage | undefined,
            verdict: (verdictFilter || undefined) as QmsInspectionVerdict | undefined,
            page: inspPage,
            pageSize: inspPageSize,
          },
          signal,
        );
        if (!signal?.aborted) {
          setInspections(res.items ?? []);
          setInspTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted) {
          setInspError(err instanceof Error ? err.message : '检验记录加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setInspLoading(false);
      }
    },
    [api, stageFilter, verdictFilter, inspPage],
  );

  const loadSips = useCallback(
    async (signal?: AbortSignal) => {
      setSipLoading(true);
      setSipError(null);
      try {
        const res = await api.listSipTemplates(
          {
            stage: (sipStageFilter || undefined) as QmsInspectionStage | undefined,
            page: sipPage,
            pageSize: sipPageSize,
          },
          signal,
        );
        if (!signal?.aborted) {
          setSips(res.items ?? []);
          setSipTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted) {
          setSipError(err instanceof Error ? err.message : 'SIP 模板加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setSipLoading(false);
      }
    },
    [api, sipStageFilter, sipPage],
  );

  const loadTracks = useCallback(
    async (signal?: AbortSignal) => {
      setTrackLoading(true);
      setTrackError(null);
      try {
        const res = await api.listFirstLotTracks(
          { page: trackPage, pageSize: trackPageSize },
          signal,
        );
        if (!signal?.aborted) {
          setTracks(res.items ?? []);
          setTrackTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted) {
          setTrackError(err instanceof Error ? err.message : '首批追踪台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setTrackLoading(false);
      }
    },
    [api, trackPage],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadInspections(controller.signal);
    return () => controller.abort();
  }, [loadInspections]);

  useEffect(() => {
    if (activeTab !== 'sip' && !createInspOpen) return;
    const controller = new AbortController();
    void loadSips(controller.signal);
    return () => controller.abort();
  }, [activeTab, createInspOpen, loadSips]);

  useEffect(() => {
    if (activeTab !== 'first-lot') return;
    const controller = new AbortController();
    void loadTracks(controller.signal);
    return () => controller.abort();
  }, [activeTab, loadTracks]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      createInspOpenRef.current = false;
      createPlmControllerRef.current?.abort();
      createPlmControllerRef.current = null;
      createPlmSeqRef.current += 1;
      createDrawerSessionRef.current += 1;

      detailPlmControllerRef.current?.abort();
      detailPlmControllerRef.current = null;
      detailPlmSeqRef.current += 1;

      suggestControllerRef.current?.abort();
      suggestControllerRef.current = null;
      suggestSeqRef.current += 1;
    };
  }, []);

  const activeInspId = activeInsp?.id ?? null;
  const activeInspPartCode = activeInsp?.partCode ?? null;

  useEffect(() => {
    activeInspRef.current =
      activeInspId !== null && activeInspPartCode !== null
        ? { id: activeInspId, partCode: activeInspPartCode }
        : null;
    return () => {
      detailPlmControllerRef.current?.abort();
      detailPlmControllerRef.current = null;
      detailPlmSeqRef.current += 1;
      setDetailPlmLoading(false);
      setDetailPlm(null);
    };
  }, [activeInspId, activeInspPartCode]);

  // Load decision proof when opening an inspection detail drawer
  useEffect(() => {
    if (!activeInsp) {
      setActiveProof(null);
      setProofError(null);
      setDetailPlm(null);
      return;
    }
    const controller = new AbortController();
    setProofLoading(true);
    setProofError(null);
    api
      .getDecisionProof(
        activeInsp.proofId ? { id: activeInsp.proofId } : { proofCode: activeInsp.proofCode },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setActiveProof(res.item);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setProofError(err instanceof Error ? err.message : '无法加载裁决凭证');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProofLoading(false);
      });
    return () => controller.abort();
  }, [activeInsp, api]);

  // ── Filtered rows ──────────────────────────────────────────────────────────
  const filteredInspections = useMemo(() => {
    const kw = inspSearch.trim().toLowerCase();
    return inspections.filter((row) => {
      if (exProofOnly && !row.exProof) return false;
      if (!kw) return true;
      return (
        row.inspectionCode.toLowerCase().includes(kw) ||
        row.partCode.toLowerCase().includes(kw) ||
        row.partName.toLowerCase().includes(kw) ||
        row.lotNo.toLowerCase().includes(kw) ||
        row.supplierName.toLowerCase().includes(kw)
      );
    });
  }, [inspections, exProofOnly, inspSearch]);

  const filteredSips = useMemo(() => {
    const kw = sipSearch.trim().toLowerCase();
    if (!kw) return sips;
    return sips.filter(
      (row) =>
        row.sipCode.toLowerCase().includes(kw) ||
        row.partCode.toLowerCase().includes(kw) ||
        row.partCategory.toLowerCase().includes(kw),
    );
  }, [sips, sipSearch]);

  const filteredTracks = useMemo(() => {
    const kw = trackSearch.trim().toLowerCase();
    if (!kw) return tracks;
    return tracks.filter(
      (row) =>
        row.trackCode.toLowerCase().includes(kw) ||
        row.ecnCode.toLowerCase().includes(kw) ||
        row.partCode.toLowerCase().includes(kw) ||
        row.lotNo.toLowerCase().includes(kw) ||
        (row.capaCode ?? '').toLowerCase().includes(kw),
    );
  }, [tracks, trackSearch]);

  // ── Handlers: Inspection Create & Detail ───────────────────────────────────
  const activeSipOptions = useMemo<ChoiceOption<string>[]>(() => {
    const active = sips.filter((s) => s.status === 'active');
    return [
      { value: '', label: '不绑定 SIP（自由登记）' },
      ...active.map((s) => ({
        value: String(s.id),
        label: `${s.sipCode} · ${s.partCode}（${QMS_INSPECTION_STAGE_LABELS[s.stage]}）`,
      })),
    ];
  }, [sips]);

  const effectiveExProof = inspForm.manualExProof || inspForm.exLockedBySip || inspForm.exLockedByPlm;
  const exLocked = inspForm.exLockedBySip || inspForm.exLockedByPlm;
  const effectiveRuleMode: QmsInspectionMode =
    effectiveExProof && inspForm.ruleMode === 'reduced' ? 'normal' : inspForm.ruleMode;

  const resetCreatePlmSync = useCallback((bumpSession: boolean) => {
    createPlmControllerRef.current?.abort();
    createPlmControllerRef.current = null;
    createPlmSeqRef.current += 1;
    if (bumpSession) {
      createDrawerSessionRef.current += 1;
    }
    setPlmSyncLoading(false);
    setPlmSyncResult(null);
  }, []);

  const handleCreateInspOpenChange = useCallback(
    (open: boolean) => {
      createInspOpenRef.current = open;
      resetCreatePlmSync(true);
      createPartCodeRef.current = '';
      setInspForm(EMPTY_INSPECTION_FORM);
      setCreateInspOpen(open);
    },
    [resetCreatePlmSync],
  );

  const selectActiveInsp = useCallback((next: QmsInspectionRecord | null) => {
    const prev = activeInspRef.current;
    const changed = !next || !prev || prev.id !== next.id || prev.partCode !== next.partCode;
    if (changed) {
      detailPlmControllerRef.current?.abort();
      detailPlmControllerRef.current = null;
      detailPlmSeqRef.current += 1;
      setDetailPlmLoading(false);
      setDetailPlm(null);
    }
    activeInspRef.current = next ? { id: next.id, partCode: next.partCode } : null;
    setActiveInsp(next);
  }, []);

  const invalidateSuggestion = useCallback(() => {
    suggestControllerRef.current?.abort();
    suggestControllerRef.current = null;
    suggestSeqRef.current += 1;
    setSuggestLoading(false);
    setSuggestion(null);
    setSuggestError(null);
  }, []);

  const handleCreatePartCodeChange = (nextPartCode: string) => {
    const prevTrimmed = createPartCodeRef.current;
    const nextTrimmed = nextPartCode.trim();
    createPartCodeRef.current = nextTrimmed;
    if (nextTrimmed !== prevTrimmed) {
      resetCreatePlmSync(false);
      setInspForm((prev) => ({
        ...prev,
        partCode: nextPartCode,
        exLockedByPlm: false,
      }));
      return;
    }
    setInspForm((prev) => ({ ...prev, partCode: nextPartCode }));
  };

  const handleSelectSipForInspection = (sipIdStr: string) => {
    if (!sipIdStr) {
      setInspForm((prev) => ({ ...prev, sipId: '', exLockedBySip: false }));
      return;
    }
    const found = sips.find((s) => String(s.id) === sipIdStr);
    if (!found) return;
    const prevTrimmed = createPartCodeRef.current;
    const nextTrimmed = found.partCode.trim();
    const partChanged = prevTrimmed !== nextTrimmed;
    if (partChanged) {
      resetCreatePlmSync(false);
      createPartCodeRef.current = nextTrimmed;
    }
    setInspForm((prev) => {
      const nextExLockedByPlm = partChanged ? false : prev.exLockedByPlm;
      const nextExLockedBySip = found.exProofRequired;
      const nextEffectiveEx = prev.manualExProof || nextExLockedBySip || nextExLockedByPlm;
      return {
        ...prev,
        sipId: sipIdStr,
        partCode: found.partCode,
        stage: found.stage,
        ruleMode:
          nextEffectiveEx && found.inspectionMode === 'reduced' ? 'normal' : found.inspectionMode,
        exLockedBySip: nextExLockedBySip,
        exLockedByPlm: nextExLockedByPlm,
        measurements: found.itemsJson.map((item) => ({
          name: item.name,
          spec: item.spec,
          minVal: item.minVal,
          maxVal: item.maxVal,
          unit: item.unit,
          actual: '',
          pass: true,
        })),
      };
    });
  };

  const handleSyncPlmInCreate = async () => {
    const requestedPartCode = inspForm.partCode.trim();
    if (!requestedPartCode || !createInspOpenRef.current) return;

    createPlmControllerRef.current?.abort();
    const controller = new AbortController();
    createPlmControllerRef.current = controller;
    const seq = ++createPlmSeqRef.current;
    const sessionId = createDrawerSessionRef.current;

    setPlmSyncLoading(true);
    setPlmSyncResult(null);

    const isCurrent = () =>
      mountedRef.current &&
      !controller.signal.aborted &&
      createInspOpenRef.current &&
      createDrawerSessionRef.current === sessionId &&
      createPlmSeqRef.current === seq &&
      createPartCodeRef.current === requestedPartCode;

    try {
      const ctx = await api.lookupPartPlmContext(requestedPartCode, controller.signal);
      if (!isCurrent()) return;
      setPlmSyncResult(ctx);
      setInspForm((prev) => {
        if (prev.partCode.trim() !== requestedPartCode) return prev;
        const nextExLockedByPlm = Boolean(ctx.exProof);
        const nextEffectiveEx = prev.manualExProof || prev.exLockedBySip || nextExLockedByPlm;
        return {
          ...prev,
          exLockedByPlm: nextExLockedByPlm,
          ruleMode: nextEffectiveEx && prev.ruleMode === 'reduced' ? 'normal' : prev.ruleMode,
        };
      });
    } catch (err) {
      if (isAbortError(err) || !isCurrent()) return;
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '同步 PLM 防爆画像失败',
      });
    } finally {
      if (createPlmControllerRef.current === controller) {
        createPlmControllerRef.current = null;
      }
      if (isCurrent()) {
        setPlmSyncLoading(false);
      }
    }
  };

  // Ignore only untouched placeholders. A negative judgement is itself user input.
  const measurements = inspForm.measurements.filter(
    (m) => !m.pass || m.name.trim() || m.actual.trim() || m.spec.trim(),
  );
  const defectQty = Number(inspForm.defectQty);
  const hasFailure = measurements.some(({ pass, actual, minVal, maxVal }) =>
    !pass || (actual.trim() && (
      (minVal !== undefined && Number(actual) < minVal) ||
      (maxVal !== undefined && Number(actual) > maxVal)
    )),
  );
  const measurementErrors = [
    measurements.some((m) => !m.name.trim() || !m.actual.trim()) && '请补全检验项目名称和实测值或描述。',
    hasFailure && (!Number.isInteger(defectQty) || defectQty < 1) && '存在不合格项，不良数量必须大于 0，不能判为合格。',
  ].filter(Boolean).join(' ');

  const handleCreateInspection = async (event: React.FormEvent) => {
    event.preventDefault();
    if (measurementErrors || plmSyncLoading || createPlmControllerRef.current !== null) return;
    setInspSaving(true);
    setFeedback(null);
    try {
      const measurementsJson = measurements.map((m) => {
        const isNumeric = m.minVal !== undefined || m.maxVal !== undefined;
        const numericVal = Number(m.actual);
        return {
          name: m.name.trim(),
          spec: m.spec.trim(),
          actual: isNumeric && Number.isFinite(numericVal) ? numericVal : m.actual.trim(),
          ...(isNumeric ? {} : { pass: m.pass }),
        };
      });
      const res = await api.createInspection({
        partCode: inspForm.partCode.trim(),
        partName: inspForm.partName.trim(),
        stage: inspForm.stage,
        lotNo: inspForm.lotNo.trim(),
        supplierName: inspForm.supplierName.trim(),
        productLine: inspForm.productLine,
        sipId: inspForm.sipId ? Number(inspForm.sipId) : undefined,
        sampleQty: Math.max(1, Math.trunc(Number(inspForm.sampleQty) || 1)),
        defectQty,
        defectCategory: inspForm.defectCategory.trim(),
        exProof: effectiveExProof,
        ruleMode: effectiveRuleMode,
        measurementsJson,
      });
      handleCreateInspOpenChange(false);
      setFeedback({
        variant: 'default',
        text: `已登记检验单 ${res.item.inspectionCode}，判定结果：${QMS_INSPECTION_VERDICT_LABELS[res.item.verdict]}`,
      });
      await loadInspections();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '登记检验批次失败，请检查表单输入',
      });
    } finally {
      setInspSaving(false);
    }
  };

  const handleEscalateToNcr = async () => {
    if (!activeInsp) return;
    setEscalating(true);
    setFeedback(null);
    try {
      const res = await api.escalateInspectionToNcr({
        id: activeInsp.id,
        expectedVersion: activeInsp.rowVersion,
      });
      setActiveInsp(res.item);
      setFeedback({
        variant: 'default',
        text: `已由检验单 ${res.item.inspectionCode} 一键生成不合格品单 ${res.ncr.ncrCode}`,
      });
      await loadInspections();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '一键直转 NCR 失败',
      });
    } finally {
      setEscalating(false);
    }
  };

  const handleLookupDetailPlm = async () => {
    if (!activeInsp) return;
    const targetId = activeInsp.id;
    const targetPartCode = activeInsp.partCode;

    detailPlmControllerRef.current?.abort();
    const controller = new AbortController();
    detailPlmControllerRef.current = controller;
    const seq = ++detailPlmSeqRef.current;

    setDetailPlmLoading(true);
    setDetailPlm(null);

    const isCurrent = () =>
      mountedRef.current &&
      !controller.signal.aborted &&
      detailPlmSeqRef.current === seq &&
      activeInspRef.current?.id === targetId &&
      activeInspRef.current?.partCode === targetPartCode;

    try {
      const ctx = await api.lookupPartPlmContext(targetPartCode, controller.signal);
      if (!isCurrent()) return;
      setDetailPlm(ctx);
    } catch (err) {
      if (isAbortError(err) || !isCurrent()) return;
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '查询 PLM 防爆画像失败',
      });
    } finally {
      if (detailPlmControllerRef.current === controller) {
        detailPlmControllerRef.current = null;
      }
      if (isCurrent()) {
        setDetailPlmLoading(false);
      }
    }
  };

  // ── Handlers: SIP Template & Suggestion ────────────────────────────────────
  const openCreateSipDrawer = () => {
    setSipForm(EMPTY_SIP_FORM);
    setSipDrawerOpen(true);
  };

  const openEditSipDrawer = (row: QmsSipTemplate) => {
    setSipForm({
      id: row.id,
      expectedVersion: row.rowVersion,
      partCode: row.partCode,
      partCategory: row.partCategory,
      stage: row.stage,
      aqlLevel: row.aqlLevel,
      inspectionMode: row.exProofRequired && row.inspectionMode === 'reduced' ? 'normal' : row.inspectionMode,
      exProofRequired: row.exProofRequired,
      status: row.status,
      items:
        row.itemsJson.length > 0
          ? row.itemsJson.map((item) => ({
              name: item.name,
              spec: item.spec,
              minVal: item.minVal !== undefined ? String(item.minVal) : '',
              maxVal: item.maxVal !== undefined ? String(item.maxVal) : '',
              unit: item.unit ?? '',
            }))
          : [{ name: '', spec: '', minVal: '', maxVal: '', unit: '' }],
    });
    setSipDrawerOpen(true);
  };

  const handleSaveSip = async (event: React.FormEvent) => {
    event.preventDefault();
    setSipSaving(true);
    setFeedback(null);
    try {
      const itemsJson: QmsSipItem[] = sipForm.items
        .filter((i) => i.name.trim() && i.spec.trim())
        .map((i) => ({
          name: i.name.trim(),
          spec: i.spec.trim(),
          ...(i.unit.trim() ? { unit: i.unit.trim() } : {}),
          ...(i.minVal.trim() !== '' && Number.isFinite(Number(i.minVal)) ? { minVal: Number(i.minVal) } : {}),
          ...(i.maxVal.trim() !== '' && Number.isFinite(Number(i.maxVal)) ? { maxVal: Number(i.maxVal) } : {}),
        }));
      const payload: SaveSipTemplatePayload = {
        partCode: sipForm.partCode.trim(),
        partCategory: sipForm.partCategory.trim(),
        stage: sipForm.stage,
        aqlLevel: sipForm.aqlLevel.trim(),
        inspectionMode: sipForm.exProofRequired && sipForm.inspectionMode === 'reduced' ? 'normal' : sipForm.inspectionMode,
        exProofRequired: sipForm.exProofRequired,
        status: sipForm.status,
        itemsJson,
      };
      const res = sipForm.id
        ? await api.updateSipTemplate({
            ...payload,
            id: sipForm.id,
            expectedVersion: sipForm.expectedVersion ?? 1,
          })
        : await api.createSipTemplate(payload);
      setSipDrawerOpen(false);
      setSipForm(EMPTY_SIP_FORM);
      setFeedback({
        variant: 'default',
        text: `已保存检验规范 ${res.item.sipCode}（${res.item.partCode}）`,
      });
      await loadSips();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '保存 SIP 模板失败，请检查规范项目',
      });
    } finally {
      setSipSaving(false);
    }
  };

  const handleQuerySuggestion = async (event: React.FormEvent) => {
    event.preventDefault();
    const part = suggestPartCode.trim();
    if (!part) return;
    const stage = suggestStage;
    const exProofRequired = suggestEx;

    suggestControllerRef.current?.abort();
    const controller = new AbortController();
    suggestControllerRef.current = controller;
    const seq = ++suggestSeqRef.current;
    suggestQueryRef.current = { partCode: part, stage, exProofRequired };

    setSuggestLoading(true);
    setSuggestError(null);
    setSuggestion(null);

    const isCurrent = () =>
      mountedRef.current &&
      !controller.signal.aborted &&
      suggestSeqRef.current === seq &&
      suggestQueryRef.current.partCode === part &&
      suggestQueryRef.current.stage === stage &&
      suggestQueryRef.current.exProofRequired === exProofRequired;

    try {
      const res = await api.suggestInspectionMode(
        {
          partCode: part,
          stage,
          exProofRequired,
        },
        controller.signal,
      );
      if (!isCurrent()) return;
      setSuggestion(res);
    } catch (err) {
      if (isAbortError(err) || !isCurrent()) return;
      setSuggestError(err instanceof Error ? err.message : '查询动态加严建议失败');
    } finally {
      if (suggestControllerRef.current === controller) {
        suggestControllerRef.current = null;
      }
      if (isCurrent()) {
        setSuggestLoading(false);
      }
    }
  };

  // ── Handlers: First-Lot Track ──────────────────────────────────────────────
  const handleCreateTrack = async (event: React.FormEvent) => {
    event.preventDefault();
    setTrackSaving(true);
    setFeedback(null);
    try {
      const res = await api.createFirstLotTrack({
        ecnCode: trackForm.ecnCode.trim(),
        partCode: trackForm.partCode.trim(),
        lotNo: trackForm.lotNo.trim(),
        capaCode: trackForm.capaCode.trim() || undefined,
        inspectionCode: trackForm.inspectionCode.trim() || undefined,
        notes: trackForm.notes.trim(),
      });
      setCreateTrackOpen(false);
      setTrackForm(EMPTY_FIRST_LOT_FORM);
      setFeedback({
        variant: 'default',
        text: `已登记 ECN 首批追踪 ${res.item.trackCode}（${res.item.ecnCode}）`,
      });
      await loadTracks();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '新建首批追踪失败，请核对 ECN/CAPA 信息',
      });
    } finally {
      setTrackSaving(false);
    }
  };

  const handleVerifyTrack = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeTrack) return;
    setVerifyingTrack(true);
    setFeedback(null);
    try {
      const res = await api.verifyFirstLotTrack({
        id: activeTrack.id,
        expectedVersion: activeTrack.rowVersion,
        inspectionCode: verifyInspCode.trim() || activeTrack.inspectionCode || undefined,
        notes: verifyNotes.trim(),
      });
      setActiveTrack(res.item);
      setFeedback({
        variant: 'default',
        text: `首批追踪 ${res.item.trackCode} 核验完成，首批良率 ${res.item.passRatePct !== null ? `${res.item.passRatePct}%` : '—'}`,
      });
      await loadTracks();
    } catch (err) {
      setFeedback({
        variant: 'destructive',
        text: err instanceof Error ? err.message : '核验首批良率失败，请确认检验单与物料/批次匹配',
      });
    } finally {
      setVerifyingTrack(false);
    }
  };

  // ── Table Columns ──────────────────────────────────────────────────────────
  const inspColumns = useMemo<WorkbenchColumn<QmsInspectionRecord>[]>(
    () => [
      {
        key: 'inspectionCode',
        header: '检验单号',
        cell: (row) => (
          <span className="qms-code-cell" data-insp-id={row.id}>
            <span className="qms-code-mono">{row.inspectionCode}</span>
            {row.exProof ? <StatusPill tone="danger">防爆件</StatusPill> : null}
          </span>
        ),
      },
      {
        key: 'stage',
        header: '检验阶段',
        cell: (row) => QMS_INSPECTION_STAGE_LABELS[row.stage],
      },
      {
        key: 'partCode',
        header: '物料编码',
        cell: (row) => <span className="qms-col-numeric qms-code-mono">{row.partCode}</span>,
      },
      {
        key: 'lotNo',
        header: '批次号',
        cell: (row) => <span className="qms-code-mono">{row.lotNo}</span>,
      },
      {
        key: 'sampleQty',
        header: '抽检数',
        cell: (row) => <span className="qms-col-numeric">{row.sampleQty}</span>,
      },
      {
        key: 'defectQty',
        header: '不良数',
        cell: (row) => <span className="qms-col-numeric">{row.defectQty}</span>,
      },
      {
        key: 'verdict',
        header: '判定结论',
        cell: (row) => (
          <StatusPill tone={verdictTone(row.verdict)}>
            {QMS_INSPECTION_VERDICT_LABELS[row.verdict]}
          </StatusPill>
        ),
      },
      {
        key: 'linkedNcrCode',
        header: '关联 NCR',
        cell: (row) =>
          row.linkedNcrCode ? <span className="qms-code-mono">{row.linkedNcrCode}</span> : '—',
      },
    ],
    [],
  );

  const sipColumns = useMemo<WorkbenchColumn<QmsSipTemplate>[]>(
    () => [
      {
        key: 'sipCode',
        header: '规范编号',
        cell: (row) => (
          <span className="qms-code-cell" data-sip-id={row.id}>
            <span className="qms-code-mono">{row.sipCode}</span>
          </span>
        ),
      },
      {
        key: 'partCode',
        header: '物料编码',
        cell: (row) => <span className="qms-col-numeric qms-code-mono">{row.partCode}</span>,
      },
      {
        key: 'stage',
        header: '检验阶段',
        cell: (row) => QMS_INSPECTION_STAGE_LABELS[row.stage],
      },
      {
        key: 'inspectionMode',
        header: '抽检模式',
        cell: (row) => QMS_INSPECTION_MODE_LABELS[row.inspectionMode],
      },
      {
        key: 'aqlLevel',
        header: 'AQL 水平',
        cell: (row) => <span className="qms-code-mono">{row.aqlLevel || '—'}</span>,
      },
      {
        key: 'exProofRequired',
        header: '防爆要求',
        cell: (row) =>
          row.exProofRequired ? (
            <StatusPill tone="danger">防爆关键件</StatusPill>
          ) : (
            <span className="qms-muted-text">常规</span>
          ),
      },
      {
        key: 'status',
        header: '状态',
        cell: (row) => (
          <StatusPill tone={row.status === 'active' ? 'ok' : 'quiet'}>
            {QMS_SIP_STATUS_LABELS[row.status]}
          </StatusPill>
        ),
      },
    ],
    [],
  );

  const trackColumns = useMemo<WorkbenchColumn<QmsFirstLotTrack>[]>(
    () => [
      {
        key: 'trackCode',
        header: '追踪编号',
        cell: (row) => (
          <span className="qms-code-cell" data-track-id={row.id}>
            <span className="qms-code-mono">{row.trackCode}</span>
          </span>
        ),
      },
      {
        key: 'ecnCode',
        header: 'ECN 编号',
        cell: (row) => <span className="qms-code-mono">{row.ecnCode}</span>,
      },
      {
        key: 'capaCode',
        header: '关联 CAPA',
        cell: (row) => (row.capaCode ? <span className="qms-code-mono">{row.capaCode}</span> : '—'),
      },
      {
        key: 'partCode',
        header: '物料编码',
        cell: (row) => <span className="qms-col-numeric qms-code-mono">{row.partCode}</span>,
      },
      {
        key: 'lotNo',
        header: '批次号',
        cell: (row) => <span className="qms-code-mono">{row.lotNo}</span>,
      },
      {
        key: 'inspectionCode',
        header: '绑定检验单',
        cell: (row) =>
          row.inspectionCode ? <span className="qms-code-mono">{row.inspectionCode}</span> : '未绑定',
      },
      {
        key: 'passRatePct',
        header: '首批良率',
        cell: (row) => (
          <span className="qms-col-numeric">
            {row.passRatePct !== null ? `${row.passRatePct.toFixed(1)}%` : '—'}
          </span>
        ),
      },
      {
        key: 'verdict',
        header: '核验结论',
        cell: (row) => (
          <StatusPill tone={firstLotTone(row.verdict)}>
            {QMS_FIRST_LOT_VERDICT_LABELS[row.verdict]}
          </StatusPill>
        ),
      },
    ],
    [],
  );

  const handleInspTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const marker = (event.target as HTMLElement | null)?.closest('tr')?.querySelector<HTMLElement>('[data-insp-id]');
    if (!marker) return;
    const found = filteredInspections.find((item) => item.id === Number(marker.getAttribute('data-insp-id')));
    if (found) selectActiveInsp(found);
  };

  const handleSipTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const marker = (event.target as HTMLElement | null)?.closest('tr')?.querySelector<HTMLElement>('[data-sip-id]');
    if (!marker) return;
    const found = filteredSips.find((item) => item.id === Number(marker.getAttribute('data-sip-id')));
    if (found && canWrite) openEditSipDrawer(found);
  };

  const handleTrackTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const marker = (event.target as HTMLElement | null)?.closest('tr')?.querySelector<HTMLElement>('[data-track-id]');
    if (!marker) return;
    const found = filteredTracks.find((item) => item.id === Number(marker.getAttribute('data-track-id')));
    if (found) {
      setActiveTrack(found);
      setVerifyInspCode(found.inspectionCode ?? '');
      setVerifyNotes(found.notes ?? '');
    }
  };

  const navigateTo = (path: string, event?: React.MouseEvent) => {
    if (onNavigate) {
      event?.preventDefault();
      onNavigate(path);
      return;
    }
    if (!event && typeof window !== 'undefined') {
      window.location.assign(path);
    }
  };

  const inspTotalPages = Math.max(1, Math.ceil(inspTotal / inspPageSize));
  const sipTotalPages = Math.max(1, Math.ceil(sipTotal / sipPageSize));
  const trackTotalPages = Math.max(1, Math.ceil(trackTotal / trackPageSize));

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="检验检测"
        description="来料/过程/出货检验执行、SIP 规范与动态加严建议、ECN 首批质量追踪及离线可复核裁决凭证"
        badge={<StatusPill tone="info">{roleLabel}</StatusPill>}
        primaryAction={
          canWrite ? (
            <Button size="sm" onClick={() => handleCreateInspOpenChange(true)}>
              <Plus size={14} aria-hidden />
              登记检验批次
            </Button>
          ) : undefined
        }
      />

      {feedback ? (
        <Alert variant={feedback.variant} role="status">
          <AlertTitle>{feedback.variant === 'destructive' ? '操作提示' : '执行完成'}</AlertTitle>
          <AlertDescription>{feedback.text}</AlertDescription>
        </Alert>
      ) : null}

      <WorkbenchTabs
        label="检验检测视图切换"
        items={INSPECTION_TABS}
        value={activeTab}
        onChange={(nextKey) => {
          setFeedback(null);
          setActiveTab(nextKey as InspectionTabKey);
        }}
      />

      {/* ── Tab 1: 检验执行 ─────────────────────────────────────────────────── */}
      {activeTab === 'executions' ? (
        inspLoading && inspections.length === 0 ? (
          <WorkbenchLoading message="正在加载检验执行台账…" />
        ) : inspError && inspections.length === 0 ? (
          <WorkbenchError
            message={inspError}
            retryLabel="重新加载"
            onRetry={() => void loadInspections()}
          />
        ) : (
          <div className="qms-form-stack" data-testid="qms-inspections-exec-tab">
            <div className="qms-table-shell" onClick={handleInspTableClick}>
              <WorkbenchDataTable
                label="检验执行台账"
                columns={inspColumns}
                rows={filteredInspections}
                rowKey={(row) => row.id}
                loading={inspLoading}
                error={inspError}
                onRetry={() => void loadInspections()}
                empty="当前筛选条件下暂无检验批次记录"
                toolbar={
                  <WorkbenchDataTableToolbar
                    search={{
                      'aria-label': '按检验单号、物料编码、批次号或供应商搜索',
                      value: inspSearch,
                      onChange: (event) => setInspSearch(event.target.value),
                      placeholder: '按检验单号、物料编码、批次号或供应商搜索…',
                    }}
                    filters={
                      <div className="qms-inline-row">
                        <Select
                          label="检验阶段筛选"
                          value={stageFilter}
                          options={STAGE_FILTER_OPTIONS}
                          onValueChange={(val) => {
                            setStageFilter(val);
                            setInspPage(1);
                          }}
                        />
                        <Select
                          label="判定结论筛选"
                          value={verdictFilter}
                          options={VERDICT_FILTER_OPTIONS}
                          onValueChange={(val) => {
                            setVerdictFilter(val);
                            setInspPage(1);
                          }}
                        />
                        <label className="qms-inline-row">
                          <Switch
                            aria-label="仅看防爆件"
                            checked={exProofOnly}
                            onCheckedChange={setExProofOnly}
                          />
                          <span className="qms-muted-text">仅看防爆件</span>
                        </label>
                      </div>
                    }
                    actions={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={inspLoading}
                        onClick={() => void loadInspections()}
                      >
                        <RefreshCw size={14} aria-hidden />
                        刷新
                      </Button>
                    }
                  />
                }
              />
            </div>

            {inspTotal > inspPageSize ? (
              <WorkbenchPagination
                label="检验执行分页"
                previous="上一页"
                next="下一页"
                offset={(inspPage - 1) * inspPageSize}
                nextOffset={inspPage * inspPageSize < inspTotal ? inspPage * inspPageSize : null}
                pageSize={inspPageSize}
                total={inspTotal}
                totalPages={inspTotalPages}
                onChange={(nextOffset) => setInspPage(Math.floor(nextOffset / inspPageSize) + 1)}
              />
            ) : null}
          </div>
        )
      ) : null}

      {/* ── Tab 2: SIP 模板 ─────────────────────────────────────────────────── */}
      {activeTab === 'sip' ? (
        <div className="qms-form-stack" data-testid="qms-inspections-sip-tab">
          <form className="qms-section-box" onSubmit={(event) => void handleQuerySuggestion(event)}>
            <h3 className="qms-section-title">动态加严 / 放宽抽检建议查询</h3>
            <div className="qms-form-row-3">
              <div className="qms-field">
                <Label htmlFor="qms-suggest-part">物料编码</Label>
                <Input
                  id="qms-suggest-part"
                  value={suggestPartCode}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    const prevTrimmed = suggestQueryRef.current.partCode;
                    const nextTrimmed = nextVal.trim();
                    suggestQueryRef.current = { ...suggestQueryRef.current, partCode: nextTrimmed };
                    setSuggestPartCode(nextVal);
                    if (nextTrimmed !== prevTrimmed) {
                      invalidateSuggestion();
                    }
                  }}
                  placeholder="输入物料编码，如 MAT-EX-101"
                />
              </div>
              <div className="qms-field">
                <Label>检验阶段</Label>
                <Select
                  label="建议查询检验阶段"
                  value={suggestStage}
                  options={STAGE_FORM_OPTIONS}
                  onValueChange={(val) => {
                    const nextStage = val as QmsInspectionStage;
                    suggestQueryRef.current = { ...suggestQueryRef.current, stage: nextStage };
                    setSuggestStage(nextStage);
                    invalidateSuggestion();
                  }}
                />
              </div>
              <div className="qms-field" style={{ alignSelf: 'end' }}>
                <div className="qms-inline-row">
                  <label className="qms-inline-row">
                    <Switch
                      aria-label="建议查询防爆件"
                      checked={suggestEx}
                      onCheckedChange={(checked) => {
                        suggestQueryRef.current = { ...suggestQueryRef.current, exProofRequired: checked };
                        setSuggestEx(checked);
                        invalidateSuggestion();
                      }}
                    />
                    <span className="qms-muted-text">防爆件</span>
                  </label>
                  <Button
                    type="submit"
                    size="sm"
                    variant="outline"
                    disabled={suggestLoading || !suggestPartCode.trim()}
                  >
                    <Search size={14} aria-hidden />
                    {suggestLoading ? '查询中…' : '查询加严建议'}
                  </Button>
                </div>
              </div>
            </div>
            {suggestError ? (
              <Alert variant="destructive" role="alert">
                <AlertTitle>建议查询失败</AlertTitle>
                <AlertDescription>{suggestError}</AlertDescription>
              </Alert>
            ) : null}
            {suggestion ? (
              <div className="qms-detail-kv" role="status" data-testid="qms-sip-suggestion-result">
                <div className="qms-kv-item">
                  <span className="qms-kv-label">建议抽检模式</span>
                  <span className="qms-kv-value">
                    {QMS_INSPECTION_MODE_LABELS[suggestion.suggestedMode]}
                  </span>
                </div>
                <div className="qms-kv-item">
                  <span className="qms-kv-label">可信度分级</span>
                  <span className="qms-kv-value">
                    <StatusPill tone={trustLevelTone(suggestion.trustLevel)}>
                      {QMS_TRUST_LEVEL_LABELS[suggestion.trustLevel]}
                    </StatusPill>
                  </span>
                </div>
                <div className="qms-kv-item">
                  <span className="qms-kv-label">样本批次数</span>
                  <span className="qms-kv-value qms-code-mono">{suggestion.sampleSize}</span>
                </div>
                <div className="qms-kv-item">
                  <span className="qms-kv-label">近 5 批不合格数</span>
                  <span className="qms-kv-value qms-code-mono">{suggestion.recentFailCount}</span>
                </div>
              </div>
            ) : null}
          </form>

          {sipLoading && sips.length === 0 ? (
            <WorkbenchLoading message="正在加载 SIP 检验规范模板…" />
          ) : sipError && sips.length === 0 ? (
            <WorkbenchError message={sipError} retryLabel="重新加载" onRetry={() => void loadSips()} />
          ) : (
            <div className="qms-table-shell" onClick={handleSipTableClick}>
              <WorkbenchDataTable
                label="SIP 检验规范模板台账"
                columns={sipColumns}
                rows={filteredSips}
                rowKey={(row) => row.id}
                loading={sipLoading}
                error={sipError}
                onRetry={() => void loadSips()}
                empty="当前暂无 SIP 检验规范模板"
                toolbar={
                  <WorkbenchDataTableToolbar
                    search={{
                      'aria-label': '按规范编号、物料编码或物料分类搜索',
                      value: sipSearch,
                      onChange: (event) => setSipSearch(event.target.value),
                      placeholder: '按规范编号、物料编码或分类搜索…',
                    }}
                    filters={
                      <Select
                        label="SIP 阶段筛选"
                        value={sipStageFilter}
                        options={STAGE_FILTER_OPTIONS}
                        onValueChange={(val) => {
                          setSipStageFilter(val);
                          setSipPage(1);
                        }}
                      />
                    }
                    actions={
                      <div className="qms-inline-row">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={sipLoading}
                          onClick={() => void loadSips()}
                        >
                          <RefreshCw size={14} aria-hidden />
                          刷新
                        </Button>
                        {canWrite ? (
                          <Button type="button" size="sm" variant="outline" onClick={openCreateSipDrawer}>
                            <Plus size={14} aria-hidden />
                            新建 SIP 模板
                          </Button>
                        ) : null}
                      </div>
                    }
                  />
                }
              />
            </div>
          )}

          {sipTotal > sipPageSize ? (
            <WorkbenchPagination
              label="SIP 模板分页"
              previous="上一页"
              next="下一页"
              offset={(sipPage - 1) * sipPageSize}
              nextOffset={sipPage * sipPageSize < sipTotal ? sipPage * sipPageSize : null}
              pageSize={sipPageSize}
              total={sipTotal}
              totalPages={sipTotalPages}
              onChange={(nextOffset) => setSipPage(Math.floor(nextOffset / sipPageSize) + 1)}
            />
          ) : null}
        </div>
      ) : null}

      {/* ── Tab 3: 首批追踪 ─────────────────────────────────────────────────── */}
      {activeTab === 'first-lot' ? (
        trackLoading && tracks.length === 0 ? (
          <WorkbenchLoading message="正在加载 ECN 首批质量验证台账…" />
        ) : trackError && tracks.length === 0 ? (
          <WorkbenchError message={trackError} retryLabel="重新加载" onRetry={() => void loadTracks()} />
        ) : (
          <div className="qms-form-stack" data-testid="qms-inspections-first-lot-tab">
            <div className="qms-table-shell" onClick={handleTrackTableClick}>
              <WorkbenchDataTable
                label="ECN 首批质量验证台账"
                columns={trackColumns}
                rows={filteredTracks}
                rowKey={(row) => row.id}
                loading={trackLoading}
                error={trackError}
                onRetry={() => void loadTracks()}
                empty="当前暂无 ECN 首批质量验证追踪记录"
                toolbar={
                  <WorkbenchDataTableToolbar
                    search={{
                      'aria-label': '按追踪编号、ECN、CAPA、物料或批次搜索',
                      value: trackSearch,
                      onChange: (event) => setTrackSearch(event.target.value),
                      placeholder: '按追踪编号、ECN、CAPA、物料或批次搜索…',
                    }}
                    actions={
                      <div className="qms-inline-row">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={trackLoading}
                          onClick={() => void loadTracks()}
                        >
                          <RefreshCw size={14} aria-hidden />
                          刷新
                        </Button>
                        {canWrite ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setCreateTrackOpen(true)}
                          >
                            <Plus size={14} aria-hidden />
                            新建首批追踪
                          </Button>
                        ) : null}
                      </div>
                    }
                  />
                }
              />
            </div>

            {trackTotal > trackPageSize ? (
              <WorkbenchPagination
                label="首批追踪分页"
                previous="上一页"
                next="下一页"
                offset={(trackPage - 1) * trackPageSize}
                nextOffset={trackPage * trackPageSize < trackTotal ? trackPage * trackPageSize : null}
                pageSize={trackPageSize}
                total={trackTotal}
                totalPages={trackTotalPages}
                onChange={(nextOffset) => setTrackPage(Math.floor(nextOffset / trackPageSize) + 1)}
              />
            ) : null}
          </div>
        )
      ) : null}

      {/* ── Drawer: 登记检验批次 ────────────────────────────────────────────── */}
      <DetailDrawer
        open={createInspOpen}
        onOpenChange={handleCreateInspOpenChange}
        title="登记检验批次"
        description="选择 SIP 模板自动带出检验项，录入实测值后自动触发服务端公差机判、防爆锁定与不可变裁决凭证签发"
      >
        <form className="qms-form-stack" onSubmit={(event) => void handleCreateInspection(event)}>
          <div className="qms-field">
            <Label>引用 SIP 模板（可选）</Label>
            <Select
              label="选择 SIP 模板"
              value={inspForm.sipId}
              options={activeSipOptions}
              onValueChange={handleSelectSipForInspection}
            />
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label htmlFor="qms-insp-part-code">物料编码</Label>
              <Input
                id="qms-insp-part-code"
                required
                value={inspForm.partCode}
                onChange={(event) => handleCreatePartCodeChange(event.target.value)}
                placeholder="如 MAT-EX-101"
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-insp-part-name">物料名称</Label>
              <Input
                id="qms-insp-part-name"
                value={inspForm.partName}
                onChange={(event) => setInspForm((p) => ({ ...p, partName: event.target.value }))}
                placeholder="如 防爆壳体组件"
              />
            </div>
          </div>

          <div className="qms-inline-row">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={plmSyncLoading || !inspForm.partCode.trim()}
              onClick={() => void handleSyncPlmInCreate()}
            >
              <ShieldAlert size={14} aria-hidden />
              {plmSyncLoading ? '正在同步 PLM…' : '同步 PLM 防爆画像'}
            </Button>
            {plmSyncResult ? (
              <StatusPill tone={plmSyncResult.exProof ? 'danger' : 'neutral'}>
                {plmSyncResult.exProof ? '命中防爆锁' : '未命中防爆锁'}
              </StatusPill>
            ) : null}
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label>检验阶段</Label>
              <Select
                label="登记检验阶段"
                value={inspForm.stage}
                options={STAGE_FORM_OPTIONS}
                onValueChange={(val) => setInspForm((p) => ({ ...p, stage: val as QmsInspectionStage }))}
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-insp-lot-no">批次号</Label>
              <Input
                id="qms-insp-lot-no"
                required
                value={inspForm.lotNo}
                onChange={(event) => setInspForm((p) => ({ ...p, lotNo: event.target.value }))}
                placeholder="如 LOT-202612-01"
              />
            </div>
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label>所属产线</Label>
              <Select
                label="所属产线"
                value={inspForm.productLine}
                options={PRODUCT_LINE_OPTIONS}
                onValueChange={(val) => setInspForm((p) => ({ ...p, productLine: val as QmsProductLine }))}
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-insp-supplier">供应商名称</Label>
              <Input
                id="qms-insp-supplier"
                value={inspForm.supplierName}
                onChange={(event) => setInspForm((p) => ({ ...p, supplierName: event.target.value }))}
                placeholder="来料检验可填写供应商"
              />
            </div>
          </div>

          <div className="qms-form-row-3">
            <div className="qms-field">
              <Label htmlFor="qms-insp-sample-qty">抽检数量</Label>
              <Input
                id="qms-insp-sample-qty"
                type="number"
                min={1}
                required
                value={inspForm.sampleQty}
                onChange={(event) => setInspForm((p) => ({ ...p, sampleQty: event.target.value }))}
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-insp-defect-qty">不良数量</Label>
              <Input
                id="qms-insp-defect-qty"
                type="number"
                min={0}
                value={inspForm.defectQty}
                onChange={(event) => setInspForm((p) => ({ ...p, defectQty: event.target.value }))}
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-insp-defect-cat">缺陷类别</Label>
              <Input
                id="qms-insp-defect-cat"
                value={inspForm.defectCategory}
                onChange={(event) => setInspForm((p) => ({ ...p, defectCategory: event.target.value }))}
                placeholder="如 尺寸超差 / 划伤"
              />
            </div>
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label>抽检模式</Label>
              <Select
                label="登记抽检模式"
                value={effectiveRuleMode}
                options={buildModeOptions(effectiveExProof)}
                onValueChange={(val) => setInspForm((p) => ({ ...p, ruleMode: val as QmsInspectionMode }))}
              />
            </div>
            <div className="qms-field" style={{ alignSelf: 'end' }}>
              <label className="qms-inline-row">
                <Switch
                  aria-label="防爆安全关键件"
                  checked={effectiveExProof}
                  disabled={exLocked}
                  onCheckedChange={(checked) =>
                    setInspForm((p) => ({
                      ...p,
                      manualExProof: checked,
                      ruleMode:
                        (checked || p.exLockedBySip || p.exLockedByPlm) && p.ruleMode === 'reduced'
                          ? 'normal'
                          : p.ruleMode,
                    }))
                  }
                />
                <span>防爆安全关键件（禁用放宽检验）</span>
              </label>
            </div>
          </div>

          <div className="qms-section-box">
            <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
              <h3 className="qms-section-title">检验实测项目</h3>
              {!inspForm.sipId ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setInspForm((p) => ({
                      ...p,
                      measurements: [...p.measurements, { name: '', spec: '', actual: '', pass: true }],
                    }))
                  }
                >
                  <Plus size={14} aria-hidden />
                  添加检验项
                </Button>
              ) : null}
            </div>
            {inspForm.measurements.length === 0 ? (
              <div className="qms-muted-text">选择 SIP 模板将自动带出检验项目，或手工添加检验项</div>
            ) : (
              <div className="qms-form-stack">
                {inspForm.measurements.map((item, idx) => {
                  const isNumeric = item.minVal !== undefined || item.maxVal !== undefined;
                  return (
                    <div key={idx} className="qms-sip-item-card">
                      <div className="qms-form-row-3">
                        <div className="qms-field">
                          <Label htmlFor={`qms-m-name-${idx}`}>项目名称</Label>
                          <Input
                            id={`qms-m-name-${idx}`}
                            value={item.name}
                            disabled={Boolean(inspForm.sipId)}
                            onChange={(event) => {
                              const next = [...inspForm.measurements];
                              next[idx] = { ...item, name: event.target.value };
                              setInspForm((p) => ({ ...p, measurements: next }));
                            }}
                          />
                        </div>
                        <div className="qms-field">
                          <Label htmlFor={`qms-m-spec-${idx}`}>规范要求</Label>
                          <Input
                            id={`qms-m-spec-${idx}`}
                            value={item.spec}
                            disabled={Boolean(inspForm.sipId)}
                            onChange={(event) => {
                              const next = [...inspForm.measurements];
                              next[idx] = { ...item, spec: event.target.value };
                              setInspForm((p) => ({ ...p, measurements: next }));
                            }}
                          />
                        </div>
                        <div className="qms-field">
                          <Label htmlFor={`qms-m-actual-${idx}`}>
                            实测值{item.unit ? ` (${item.unit})` : ''}
                          </Label>
                          <Input
                            id={`qms-m-actual-${idx}`}
                            value={item.actual}
                            placeholder={isNumeric ? '输入数值（自动机判）' : '输入实测描述'}
                            onChange={(event) => {
                              const next = [...inspForm.measurements];
                              next[idx] = { ...item, actual: event.target.value };
                              setInspForm((p) => ({ ...p, measurements: next }));
                            }}
                          />
                        </div>
                      </div>
                      {!isNumeric ? (
                        <label className="qms-inline-row">
                          <Switch
                            aria-label={`${item.name || `第${idx + 1}项`}定性合格`}
                            checked={item.pass}
                            onCheckedChange={(checked) => {
                              const next = [...inspForm.measurements];
                              next[idx] = { ...item, pass: checked };
                              setInspForm((p) => ({ ...p, measurements: next }));
                            }}
                          />
                          <span className="qms-muted-text">定性判定：{item.pass ? '合格' : '不合格'}</span>
                        </label>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {measurementErrors && (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{measurementErrors}</AlertDescription>
            </Alert>
          )}
          <div className="qms-inline-row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={() => handleCreateInspOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={inspSaving || plmSyncLoading || Boolean(measurementErrors)}>
              {inspSaving ? '正在提交…' : '提交检验记录'}
            </Button>
          </div>
        </form>
      </DetailDrawer>

      {/* ── Drawer: 检验详情（方案 B 轻抽屉，零嵌套） ──────────────────────── */}
      <DetailDrawer
        open={Boolean(activeInsp)}
        onOpenChange={(open) => {
          if (!open) selectActiveInsp(null);
        }}
        title={activeInsp ? `检验详情 · ${activeInsp.inspectionCode}` : '检验详情'}
        description={
          activeInsp
            ? `${QMS_INSPECTION_STAGE_LABELS[activeInsp.stage]} · 物料 ${activeInsp.partCode} · 批次 ${activeInsp.lotNo}`
            : undefined
        }
      >
        {activeInsp ? (
          <div className="qms-form-stack" data-testid="qms-inspection-detail-drawer">
            <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
              <div className="qms-inline-row">
                <StatusPill tone={verdictTone(activeInsp.verdict)}>
                  {QMS_INSPECTION_VERDICT_LABELS[activeInsp.verdict]}
                </StatusPill>
                {activeInsp.exProof ? <StatusPill tone="danger">防爆件锁定</StatusPill> : null}
              </div>
              {canWrite && activeInsp.verdict !== 'pass' && !activeInsp.linkedNcrId ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={escalating}
                  onClick={() => void handleEscalateToNcr()}
                >
                  <ArrowUpRight size={14} aria-hidden />
                  {escalating ? '正在转交 NCR…' : '一键直转 NCR'}
                </Button>
              ) : null}
            </div>

            <div className="qms-detail-kv">
              <div className="qms-kv-item">
                <span className="qms-kv-label">物料编码 / 名称</span>
                <span className="qms-kv-value">
                  <span className="qms-code-mono">{activeInsp.partCode}</span>
                  {activeInsp.partName ? ` · ${activeInsp.partName}` : ''}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">所属产线 / 模式</span>
                <span className="qms-kv-value">
                  {QMS_PRODUCT_LINE_LABELS[activeInsp.productLine]} ·{' '}
                  {QMS_INSPECTION_MODE_LABELS[activeInsp.ruleMode]}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">抽检 / 不良</span>
                <span className="qms-kv-value qms-code-mono">
                  {activeInsp.sampleQty} / {activeInsp.defectQty}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">检验员 / 时间</span>
                <span className="qms-kv-value">
                  {activeInsp.inspectorName} · {formatIsoDateTime(activeInsp.inspectedAt)}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">关联 NCR</span>
                <span className="qms-kv-value">
                  {activeInsp.linkedNcrCode ? (
                    <EntityLink
                      href={QMS_ROUTES.ncr}
                      onClick={(event) => navigateTo(QMS_ROUTES.ncr, event)}
                    >
                      <span className="qms-code-mono">{activeInsp.linkedNcrCode}</span>
                    </EntityLink>
                  ) : (
                    '未转交'
                  )}
                </span>
              </div>
            </div>

            <div className="qms-section-box">
              <h3 className="qms-section-title">实测项公差判定</h3>
              {activeInsp.measurementsJson.length > 0 ? (
                <div className="qms-measure-list">
                  {activeInsp.measurementsJson.map((m, i) => (
                    <div key={`${m.name}-${i}`} className="qms-measure-row">
                      <span>{m.name}</span>
                      <span className="qms-muted-text">{m.spec || '—'}</span>
                      <span className="qms-code-mono">{String(m.actual)}</span>
                      <StatusPill tone={m.pass ? 'ok' : 'danger'}>
                        {m.pass ? '合格' : '超差'}
                      </StatusPill>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="qms-muted-text">本次检验未登记明细测量项</div>
              )}
            </div>

            <div className="qms-section-box">
              <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
                <h3 className="qms-section-title">PLM 防爆安全画像</h3>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={detailPlmLoading}
                  onClick={() => void handleLookupDetailPlm()}
                >
                  <ShieldAlert size={14} aria-hidden />
                  {detailPlmLoading ? '查询中…' : '核验 PLM 画像'}
                </Button>
              </div>
              <div className="qms-muted-text">
                {activeInsp.exProof
                  ? '该批次已触发防爆安全关键件锁定，禁止放宽检验并强制留存宪法级裁决凭证。'
                  : '常规检验物料，未触发防爆安全锁定。'}
              </div>
              {detailPlm ? (
                <div className="qms-detail-kv" role="status">
                  <div className="qms-kv-item">
                    <span className="qms-kv-label">PLM 实时核验</span>
                    <span className="qms-kv-value">
                      {detailPlm.exProof ? '防爆安全关键件' : '非防爆件'}
                    </span>
                  </div>
                  <div className="qms-kv-item">
                    <span className="qms-kv-label">判定依据</span>
                    <span className="qms-kv-value">{detailPlm.evidence.join('、') || '暂无'}</span>
                  </div>
                </div>
              ) : null}
            </div>

            <DecisionProofBlock
              key={activeInsp.proofId}
              proof={activeProof}
              loading={proofLoading}
              error={proofError}
              onVerify={(proof) => api.verifyDecisionProof({ id: proof.id })}
            />
          </div>
        ) : null}
      </DetailDrawer>

      {/* ── Drawer: 新建/编辑 SIP 模板 ──────────────────────────────────────── */}
      <DetailDrawer
        open={sipDrawerOpen}
        onOpenChange={setSipDrawerOpen}
        title={sipForm.id ? '编辑 SIP 检验规范' : '新建 SIP 检验规范'}
        description="防爆关键件规范自动禁用「放宽检验」选项"
      >
        <form className="qms-form-stack" onSubmit={(event) => void handleSaveSip(event)}>
          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label htmlFor="qms-sip-part-code">物料编码</Label>
              <Input
                id="qms-sip-part-code"
                required
                value={sipForm.partCode}
                onChange={(event) => setSipForm((p) => ({ ...p, partCode: event.target.value }))}
                placeholder="如 MAT-EX-101"
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-sip-category">物料分类</Label>
              <Input
                id="qms-sip-category"
                value={sipForm.partCategory}
                onChange={(event) => setSipForm((p) => ({ ...p, partCategory: event.target.value }))}
                placeholder="如 隔爆外壳"
              />
            </div>
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label>检验阶段</Label>
              <Select
                label="SIP 检验阶段"
                value={sipForm.stage}
                options={STAGE_FORM_OPTIONS}
                onValueChange={(val) => setSipForm((p) => ({ ...p, stage: val as QmsInspectionStage }))}
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-sip-aql">AQL 水平</Label>
              <Input
                id="qms-sip-aql"
                value={sipForm.aqlLevel}
                onChange={(event) => setSipForm((p) => ({ ...p, aqlLevel: event.target.value }))}
                placeholder="如 AQL 0.65"
              />
            </div>
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label>默认抽检模式</Label>
              <Select
                label="SIP 抽检模式"
                value={sipForm.inspectionMode}
                options={buildModeOptions(sipForm.exProofRequired)}
                onValueChange={(val) =>
                  setSipForm((p) => ({ ...p, inspectionMode: val as QmsInspectionMode }))
                }
              />
            </div>
            <div className="qms-field">
              <Label>规范状态</Label>
              <Select
                label="SIP 规范状态"
                value={sipForm.status}
                options={SIP_STATUS_OPTIONS}
                onValueChange={(val) => setSipForm((p) => ({ ...p, status: val as QmsSipStatus }))}
              />
            </div>
          </div>

          <label className="qms-inline-row">
            <Switch
              aria-label="SIP 防爆关键件"
              checked={sipForm.exProofRequired}
              onCheckedChange={(checked) =>
                setSipForm((p) => ({
                  ...p,
                  exProofRequired: checked,
                  inspectionMode: checked && p.inspectionMode === 'reduced' ? 'normal' : p.inspectionMode,
                }))
              }
            />
            <span>防爆关键件（勾选后禁用「放宽检验」）</span>
          </label>

          <div className="qms-section-box">
            <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
              <h3 className="qms-section-title">规范检验项</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setSipForm((p) => ({
                    ...p,
                    items: [...p.items, { name: '', spec: '', minVal: '', maxVal: '', unit: '' }],
                  }))
                }
              >
                <Plus size={14} aria-hidden />
                新增检验项
              </Button>
            </div>
            <div className="qms-form-stack">
              {sipForm.items.map((item, idx) => (
                <div key={idx} className="qms-sip-item-card">
                  <div className="qms-form-row-2">
                    <div className="qms-field">
                      <Label htmlFor={`qms-sip-item-name-${idx}`}>项目名称</Label>
                      <Input
                        id={`qms-sip-item-name-${idx}`}
                        required
                        value={item.name}
                        onChange={(event) => {
                          const next = [...sipForm.items];
                          next[idx] = { ...item, name: event.target.value };
                          setSipForm((p) => ({ ...p, items: next }));
                        }}
                      />
                    </div>
                    <div className="qms-field">
                      <Label htmlFor={`qms-sip-item-spec-${idx}`}>技术规范</Label>
                      <Input
                        id={`qms-sip-item-spec-${idx}`}
                        required
                        value={item.spec}
                        onChange={(event) => {
                          const next = [...sipForm.items];
                          next[idx] = { ...item, spec: event.target.value };
                          setSipForm((p) => ({ ...p, items: next }));
                        }}
                      />
                    </div>
                  </div>
                  <div className="qms-form-row-3">
                    <div className="qms-field">
                      <Label htmlFor={`qms-sip-item-min-${idx}`}>下限</Label>
                      <Input
                        id={`qms-sip-item-min-${idx}`}
                        type="number"
                        step="any"
                        value={item.minVal}
                        onChange={(event) => {
                          const next = [...sipForm.items];
                          next[idx] = { ...item, minVal: event.target.value };
                          setSipForm((p) => ({ ...p, items: next }));
                        }}
                      />
                    </div>
                    <div className="qms-field">
                      <Label htmlFor={`qms-sip-item-max-${idx}`}>上限</Label>
                      <Input
                        id={`qms-sip-item-max-${idx}`}
                        type="number"
                        step="any"
                        value={item.maxVal}
                        onChange={(event) => {
                          const next = [...sipForm.items];
                          next[idx] = { ...item, maxVal: event.target.value };
                          setSipForm((p) => ({ ...p, items: next }));
                        }}
                      />
                    </div>
                    <div className="qms-field">
                      <Label htmlFor={`qms-sip-item-unit-${idx}`}>单位</Label>
                      <Input
                        id={`qms-sip-item-unit-${idx}`}
                        value={item.unit}
                        onChange={(event) => {
                          const next = [...sipForm.items];
                          next[idx] = { ...item, unit: event.target.value };
                          setSipForm((p) => ({ ...p, items: next }));
                        }}
                      />
                    </div>
                  </div>
                  {sipForm.items.length > 1 ? (
                    <div className="qms-inline-row" style={{ justifyContent: 'flex-end' }}>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setSipForm((p) => ({
                            ...p,
                            items: p.items.filter((_, i) => i !== idx),
                          }))
                        }
                      >
                        <Trash2 size={14} aria-hidden />
                        移除
                      </Button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>

          <div className="qms-inline-row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={() => setSipDrawerOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={sipSaving}>
              {sipSaving ? '正在保存…' : '保存 SIP 模板'}
            </Button>
          </div>
        </form>
      </DetailDrawer>

      {/* ── Drawer: 新建首批追踪 ────────────────────────────────────────────── */}
      <DetailDrawer
        open={createTrackOpen}
        onOpenChange={setCreateTrackOpen}
        title="新建 ECN 首批追踪"
        description="关联 ECN / CAPA、物料编码与首批次号，后续绑定检验单完成首批良率核验"
      >
        <form className="qms-form-stack" onSubmit={(event) => void handleCreateTrack(event)}>
          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label htmlFor="qms-lot-ecn">ECN 编号</Label>
              <Input
                id="qms-lot-ecn"
                required
                value={trackForm.ecnCode}
                onChange={(event) => setTrackForm((p) => ({ ...p, ecnCode: event.target.value }))}
                placeholder="如 ECN-2026-0088"
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-lot-capa">关联 CAPA 编号（可选）</Label>
              <Input
                id="qms-lot-capa"
                value={trackForm.capaCode}
                onChange={(event) => setTrackForm((p) => ({ ...p, capaCode: event.target.value }))}
                placeholder="如 CAPA-2026-0021"
              />
            </div>
          </div>

          <div className="qms-form-row-2">
            <div className="qms-field">
              <Label htmlFor="qms-lot-part">物料编码</Label>
              <Input
                id="qms-lot-part"
                required
                value={trackForm.partCode}
                onChange={(event) => setTrackForm((p) => ({ ...p, partCode: event.target.value }))}
                placeholder="如 MAT-EX-101"
              />
            </div>
            <div className="qms-field">
              <Label htmlFor="qms-lot-no">首批次号</Label>
              <Input
                id="qms-lot-no"
                required
                value={trackForm.lotNo}
                onChange={(event) => setTrackForm((p) => ({ ...p, lotNo: event.target.value }))}
                placeholder="如 LOT-202612-01"
              />
            </div>
          </div>

          <div className="qms-field">
            <Label htmlFor="qms-lot-insp">预绑检验单号（可选）</Label>
            <Input
              id="qms-lot-insp"
              value={trackForm.inspectionCode}
              onChange={(event) => setTrackForm((p) => ({ ...p, inspectionCode: event.target.value }))}
              placeholder="如 INS-2026-0001"
            />
          </div>

          <div className="qms-field">
            <Label htmlFor="qms-lot-notes">备注说明</Label>
            <Textarea
              id="qms-lot-notes"
              rows={3}
              value={trackForm.notes}
              onChange={(event) => setTrackForm((p) => ({ ...p, notes: event.target.value }))}
              placeholder="记录变更后首批试产验证要求"
            />
          </div>

          <div className="qms-inline-row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="outline" onClick={() => setCreateTrackOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={trackSaving}>
              {trackSaving ? '正在登记…' : '创建首批追踪'}
            </Button>
          </div>
        </form>
      </DetailDrawer>

      {/* ── Drawer: 首批追踪详情与核验 ──────────────────────────────────────── */}
      <DetailDrawer
        open={Boolean(activeTrack)}
        onOpenChange={(open) => {
          if (!open) setActiveTrack(null);
        }}
        title={activeTrack ? `首批追踪 · ${activeTrack.trackCode}` : '首批追踪详情'}
        description={
          activeTrack ? `ECN ${activeTrack.ecnCode} · 物料 ${activeTrack.partCode} · 批次 ${activeTrack.lotNo}` : undefined
        }
      >
        {activeTrack ? (
          <div className="qms-form-stack" data-testid="qms-first-lot-detail-drawer">
            <div className="qms-detail-kv">
              <div className="qms-kv-item">
                <span className="qms-kv-label">核验结论</span>
                <span className="qms-kv-value">
                  <StatusPill tone={firstLotTone(activeTrack.verdict)}>
                    {QMS_FIRST_LOT_VERDICT_LABELS[activeTrack.verdict]}
                  </StatusPill>
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">首批良率</span>
                <span className="qms-kv-value qms-code-mono">
                  {activeTrack.passRatePct !== null ? `${activeTrack.passRatePct.toFixed(1)}%` : '待核验'}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">绑定检验单</span>
                <span className="qms-kv-value qms-code-mono">
                  {activeTrack.inspectionCode ?? '未绑定'}
                </span>
              </div>
              <div className="qms-kv-item">
                <span className="qms-kv-label">核验人 / 时间</span>
                <span className="qms-kv-value">
                  {activeTrack.verifiedBy
                    ? `${activeTrack.verifiedBy} · ${formatIsoDateTime(activeTrack.verifiedAt)}`
                    : '—'}
                </span>
              </div>
            </div>

            {canWrite && activeTrack.verdict === 'pending' ? (
              <form className="qms-section-box" onSubmit={(event) => void handleVerifyTrack(event)}>
                <h3 className="qms-section-title">绑定检验单并核验首批良率</h3>
                <div className="qms-field">
                  <Label htmlFor="qms-verify-insp-code">检验单号</Label>
                  <Input
                    id="qms-verify-insp-code"
                    required
                    value={verifyInspCode}
                    onChange={(event) => setVerifyInspCode(event.target.value)}
                    placeholder="输入同物料同批次检验单号，如 INS-001"
                  />
                </div>
                <div className="qms-field">
                  <Label htmlFor="qms-verify-notes">核验备注</Label>
                  <Textarea
                    id="qms-verify-notes"
                    rows={2}
                    value={verifyNotes}
                    onChange={(event) => setVerifyNotes(event.target.value)}
                  />
                </div>
                <div className="qms-inline-row" style={{ justifyContent: 'flex-end' }}>
                  <Button type="submit" size="sm" disabled={verifyingTrack || !verifyInspCode.trim()}>
                    <CheckCircle2 size={14} aria-hidden />
                    {verifyingTrack ? '正在核验…' : '核验首批良率'}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ) : null}
      </DetailDrawer>
    </WorkbenchPage>
  );
}

export default InspectionsPage;
