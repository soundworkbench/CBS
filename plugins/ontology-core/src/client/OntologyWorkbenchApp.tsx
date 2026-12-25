import React, { useEffect, useReducer, useRef, useState } from 'react';
import {
  WorkbenchPageShell, WorkbenchPageHeader, WorkbenchTabs, WorkbenchLoading,
  WorkbenchStatGrid, WorkbenchStatCard, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPagination,
  WorkbenchFormCard, WorkbenchDataCard, Label, Select, Button, buttonVariants, Checkbox,
} from '@soundworkbench/workbench-kit/patterns';
import { Inbox, ClipboardCheck, UserRoundCheck, CircleCheck, RefreshCw, X } from 'lucide-react';
import organization from '../../../../org/default/organization.json';
import type { AuditEntry, Conflict, ConflictState, Crosswalk, Json, Page, Transition } from '../contracts';
import { CONFLICT_STATES } from '../contracts';
import type { WorkbenchApi } from './host-api';
import { AuditRows, ReadFailure, useResource, failureMessage } from './resources';
import { EntityDirectory, EntityPanorama } from './Entities';
import { DraftReviewQueue } from './DraftReviewQueue';
import { KnowledgeHealthPanel } from './KnowledgeHealthPanel';
import { MetricExplorer } from './MetricExplorer';
import { refreshEvent } from './adapters';
import { ConflictStatus, Facet, useVisibleColumns } from './TableControls';
import { available, conflictWriter, type Session } from './conflict-action';
import { DirectDecision, type Decision } from './DirectDecision';
import { propertyViews, type PropertyView } from './property-views';
import { initialWalk, walkReducer } from './walk-reducer';
import { designSystemPath, isDesignSystemViewer, type OntologyTab as Tab } from './route';
import { DesignSystem } from './DesignSystem';
import { isRequestCancellation } from '@soundworkbench/workbench-kit/viewer';
import {
  actionLabels,
  formatBatchResult,
  formatConflictKind,
  formatSelection,
  formatEntityType,
  formatRawLabel,
  formatSource,
  ontologyWords,
  stateLabels,
} from './i18n';
import styles from '@ontology/style';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';

export { AuditRows } from './resources';

const defaultInChinese = organization.locale === 'zh-CN';
type OntologyWords = ReturnType<typeof ontologyWords>;
const stateIcons = { new: Inbox, ack: ClipboardCheck, assigned: UserRoundCheck, resolved: CircleCheck };

function resolveChinese(locale?: string): boolean {
  return typeof locale === 'string' && locale.trim()
    ? locale.trim().toLowerCase().startsWith('zh')
    : defaultInChinese;
}

function label(value: string) {
  return formatRawLabel(value);
}

function valueLabel(value: Json) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function externalUrn(input: string) {
  const value = input.trim();
  if (value.startsWith('urn:')) return value;
  return value.replace(/^([a-zA-Z0-9][a-zA-Z0-9-]*):/, (_, source: string) => 'urn:' + source.toLowerCase() + ':');
}

function candidateName(urn: string) {
  return urn.slice(urn.lastIndexOf(':') + 1);
}

function Pager({ offset, next, onChange, disabled = false, words }: {
  offset: number; next: number | null; onChange: (offset: number) => void; disabled?: boolean; words: OntologyWords;
}) {
  return <WorkbenchPagination label={words.pager} previous={words.previous} next={words.next}
    pageSize={30} offset={offset} nextOffset={next} onChange={onChange} disabled={disabled} />;
}

function Evidence({ row, words }: { row: Conflict; words: OntologyWords }) {
  const entries = row.provenance_json.properties;
  const properties = Array.isArray(entries) ? entries.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
      typeof entry.field !== 'string' || typeof entry.source !== 'string' || !Object.hasOwn(entry, 'value')) return [];
    return [{ field: entry.field, source: entry.source, value: entry.value!, authoritative: entry.authoritative === true }];
  }) : [];
  const weights = Object.entries(row.waterfall_weights_json);
  const max = Math.max(1, ...weights.map(([, weight]) => Math.abs(weight)));
  return <>
    <section className="ont-section"><h3>{words.provenance}</h3>
      {properties.length ? <dl className="ont-properties">{propertyViews(properties).map((view) =>
        <Property key={view.field} view={view} words={words} />)}</dl> : <p className="ont-muted">{words.noProvenance}</p>}
      {!properties.length && Object.keys(row.provenance_json).length > 0 &&
        <details><summary>{words.sourcePayload}</summary><pre>{JSON.stringify(row.provenance_json, null, 2)}</pre></details>}
    </section>
    <section className="ont-section">
      <div className="ont-subheading"><h3>{words.matchWeights}</h3><span>log₂(m/u)</span></div>
      {weights.length ? <ul className="ont-weights">{weights.map(([field, weight]) =>
        <li key={field}><span>{label(field)}</span>
          <div aria-hidden="true" className="ont-weight-scale">
            <i className={weight < 0 ? 'ont-weight-negative' : 'ont-weight-positive'}
              style={{ width: (Math.abs(weight) / max) * 50 + '%' }} />
          </div>
          <output>{weight > 0 ? '+' : ''}{weight.toFixed(2)}</output>
        </li>)}</ul> : <p className="ont-muted">{words.noWeights}</p>}
    </section>
  </>;
}

function Property({ view, words }: { view: PropertyView; words: OntologyWords }) {
  return <div><dt>{label(view.field)}</dt>
    <dd>
      {view.authoritative && <p><strong>{valueLabel(view.authoritative.value)}</strong>
        <span className="ont-muted"> · {view.authoritative.source}</span></p>}
      {view.supporting.length > 0 && <p className="ont-muted">{words.agrees}: {view.supporting.map((entry) => entry.source).join(', ')}</p>}
      {view.dissenting.map((entry, index) => <p key={index}><span className="ont-dissent">{words.differs}</span> {valueLabel(entry.value)} · {entry.source}</p>)}
      {view.unclassified.map((entry, index) => <p key={index}>{valueLabel(entry.value)} · {entry.source}</p>)}
    </dd>
  </div>;
}

type WorkbenchProps = {
  entityId?: string; navigateEntity?(id: string): void;
  api: WorkbenchApi; initialTab?: Tab; initialUrn?: string; initialEntity?: string; navigateTab?(tab: Tab): void; locale?: string;
};

const noSubscription = () => () => {};
const noViewer = () => null;
const readRegistryViewer = () => workbenchRegistry.viewerV1?.getSnapshot() ?? null;
const notSignedOut = () => false;
const scopes = new WeakMap<object, number>();
let nextScope = 0;

export function OntologyWorkbenchApp(props: WorkbenchProps) {
  const viewer = React.useSyncExternalStore(workbenchRegistry.viewerV1?.subscribe ?? noSubscription,
    props.api.viewer ?? readRegistryViewer, noViewer);
  const signedOut = React.useSyncExternalStore(props.api.subscribeSignOut ?? noSubscription,
    props.api.signedOut ?? notSignedOut, notSignedOut);
  if (signedOut || (!viewer && workbenchRegistry.viewerV1)) return null;
  if (isDesignSystemViewer(viewer)) return <DesignSystem chinese={resolveChinese(props.locale)} />;
  if (props.initialTab === 'components') {
    const chinese = resolveChinese(props.locale);
    const words = ontologyWords(chinese);
    return <section className="cry-ont-root" aria-label={words.title}>
      <style>{styles}</style>
      <WorkbenchPageShell>
        <WorkbenchPageHeader title={words.components} />
        <WorkbenchDataCard footer={
          <a href={designSystemPath} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
            {chinese ? '打开设计系统' : 'Open design system'}
          </a>
        }>
          <p className="p-4">{chinese
            ? '设计系统规范与组件示例由网页版工作台提供。请在新标签页中打开查看。'
            : 'Open the web workbench in a new tab to view the design system guidelines and component examples.'}</p>
        </WorkbenchDataCard>
      </WorkbenchPageShell>
    </section>;
  }
  // Reset selections, drafts and resource state even when the same account signs back in.
  if (viewer && !scopes.has(viewer)) scopes.set(viewer, ++nextScope);
  return <WorkbenchContent key={viewer ? scopes.get(viewer) : 0} {...props} />;
}

function WorkbenchContent({ api, initialTab = 'entities', entityId, navigateEntity, initialUrn = '', initialEntity = '',
  navigateTab, locale }: WorkbenchProps) {
  const inChinese = resolveChinese(locale);
  const words = ontologyWords(inChinese);
  const STATE_LABEL: Record<ConflictState, string> = stateLabels(inChinese);
  const ACTION_LABEL: Record<Transition, string> = actionLabels(inChinese);
  const [localTab, setTab] = useState<Tab>(initialTab);
  const tab = navigateTab ? initialTab : localTab;
  const [localEntity, setLocalEntity] = useState<string>();
  const selectedEntity = entityId ?? localEntity;
  const openEntity = navigateEntity ?? setLocalEntity;
  const [facet, setFacet] = useState('');
  const reviewFieldId = React.useId();
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [candidate, setCandidate] = useState('');
  const [kind, setKind] = useState('');
  const [offset, setOffset] = useState(0);
  const [detailOffset, setDetailOffset] = useState(0);
  const [selected, setSelected] = useState<Conflict | null>(null);
  const [selectedUrn, setSelectedUrn] = useState<Crosswalk | null>(null);
  const [urnInput, setUrnInput] = useState(initialUrn);
  const [urnFilter, setUrnFilter] = useState(initialUrn);
  const [entityFilter, setEntityFilter] = useState(initialEntity);
  const [detailTab, setDetailTab] = useState<'evidence' | 'audit'>('evidence');
  const [refresh, setRefresh] = useState(0);
  const [role, setRole] = useState('ontology_reviewer');
  const [rejectReason, setRejectReason] = useState('');
  const [walk, dispatch] = useReducer(walkReducer, initialWalk);
  const inFlight = useRef(false);
  const [checked, setChecked] = useState<Conflict[]>([]);
  const [batchSending, setBatchSending] = useState(false);
  const [report, setReport] = useState<{ success: number; failed: number }>();

  const [sessionRefresh, setSessionRefresh] = useState(0);
  const reload = () => {
    setChecked([]);
    setReport(undefined);
    api.invalidate?.();
    setRefresh(value => value + 1);
  };
  const session = useResource<Session>(api, 'session', {}, sessionRefresh, inChinese);
  const canAudit = session?.data?.actor?.roles?.some((role) => role !== 'ontology_integration');
  const conflictList = useResource<Page<Conflict>>(api, 'listConflicts', tab === 'conflicts'
    ? { offset, ...(facet && { state: facet }), ...(kind && { conflict_kind: kind }) } : null, refresh, inChinese);
  const crosswalk = useResource<Page<Crosswalk>>(api, 'listCrosswalk', tab === 'crosswalk'
    ? { offset, ...(urnFilter && { urn: urnFilter }), ...(entityFilter && { entity_id: entityFilter }) } : null, refresh, inChinese);
  const audit = useResource<Page<AuditEntry>>(api, 'listAudit', tab === 'audit' ? { offset } :
    tab === 'conflicts' && detailTab === 'audit' && selected ? { target_entity_id: selected.id, offset: detailOffset } : null, refresh, inChinese);
  const result = tab === 'conflicts' ? conflictList : tab === 'crosswalk' ? crosswalk : audit;
  const matchingRow = Array.isArray(conflictList?.data?.items)
    ? conflictList.data.items.find((row) => row.id === selected?.id) : undefined;
  const selectedRow = walk.review?.row ?? matchingRow ?? selected;
  const review = walk.review?.transition;
  const actions = selectedRow ? available(selectedRow, session?.data) : [];
  const reviewActions = actions.filter(action => action !== 'resolve');
  const sending = batchSending || walk.status === 'sending';

  useEffect(() => {
    if (selected?.id || selectedUrn?.id) detail.current?.focus();
  }, [selected?.id, selectedUrn?.id]);

  function select(row: Conflict) {
    setChecked([]);
    setReport(undefined);
    setSelected(row);
    setDetailTab('evidence');
    setDetailOffset(0);
    dispatch({ type: 'reset' });
  }

  function resetSelection() {
    setChecked([]);
    setReport(undefined);
    setSelected(null);
    setSelectedUrn(null);
    dispatch({ type: 'reset' });
  }

  function openTab(next: Tab) {
    if (navigateTab) return navigateTab(next);
    setLocalEntity(undefined);
    setTab(next);
    setOffset(0);
    resetSelection();
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (walk.review) await save(walk.review.row, walk.review.transition);
  }

  async function save(row: Conflict, transition: Transition, decision?: Decision) {
    if (inFlight.current || !session?.data || !available(row, session.data).includes(transition)) return;
    if (transition === 'resolve' && !decision) return;
    if (transition === 'reject' && !rejectReason.trim()) return;
    if (decision) dispatch({ type: 'review', row, transition });
    const writer = conflictWriter(api, session.data);
    const resolution = transition === 'reject' ? { reason: rejectReason.trim() } : decision;
    inFlight.current = true;
    dispatch({ type: 'send', row, transition });
    try {
      const saved = await writer.apply(row, transition, resolution, role);
      if (!writer.current()) return;
      if (!saved) {
        dispatch({ type: 'refused', direct: !!decision, status: 502, message: words.couldNotVerify });
        return;
      }
      setSelected(saved);
      dispatch({ type: 'saved', row: saved, message: words.saved });
      refreshAfterDecision(saved.state === 'resolved' || transition === 'undo');
    } catch (error) {
      if (!writer.current()) return;
      const failure = failureMessage(error, inChinese, words);
      dispatch({ type: 'refused', direct: !!decision, ...failure, message: isRequestCancellation(error) ? words.couldNotVerify : failure.message });
      if (failure.status === 409) {
        setSelected(null);
        setRefresh((value) => value + 1);
      }
    } finally {
      inFlight.current = false;
    }
  }

  function refreshAfterDecision(notify: boolean) {
    api.invalidate?.();
    if (notify) window.dispatchEvent(new CustomEvent(refreshEvent, { detail: { domain: 'platform' } }));
    setRefresh(value => value + 1);
  }

  async function decideBatch(transition: 'resolve' | 'reject') {
    if (inFlight.current || !session?.data || !selection.length) return;
    const writer = conflictWriter(api, session.data);
    const reason = transition === 'resolve' ? words.acceptBatch : words.rejectBatch;
    inFlight.current = true;
    setBatchSending(true);
    let success = 0;
    try {
      for (const row of selection) {
        if (!writer.current()) return;
        try {
          if (await writer.apply(row, transition, { reason })) success++;
        } catch (error) {
          if (!writer.current()) return;
          const { status } = failureMessage(error, inChinese, words);
          if (status === 401 || status === 403 || status === 429 || isRequestCancellation(error)) break;
        }
      }
      if (!writer.current()) return;
      setChecked([]);
      setReport({ success, failed: selection.length - success });
      refreshAfterDecision(true);
    } finally {
      inFlight.current = false;
      setBatchSending(false);
    }
  }

  const title = tab === 'entities' ? (selectedEntity ? words.panorama : words.directory)
    : tab === 'conflicts' ? words.conflicts
    : tab === 'crosswalk' ? words.crosswalk
    : tab === 'drafts' ? words.drafts
    : tab === 'knowledge' ? words.knowledge
    : tab === 'metrics' ? words.metrics
    : words.audit;
  const description = tab === 'entities' ? undefined
    : tab === 'conflicts' ? words.subtitle
    : tab === 'crosswalk' ? words.crosswalkDescription
    : tab === 'drafts' ? words.draftsDescription
    : tab === 'knowledge' ? words.knowledgeDescription
    : tab === 'metrics' ? words.metricsDescription
    : words.auditDescription;
  const query = candidate.trim().toLocaleLowerCase();
  const conflicts = Array.isArray(conflictList?.data?.items)
    ? conflictList.data.items.filter(row => !query ||
      [row.candidate_a_urn, row.candidate_b_urn].some(urn => urn.toLocaleLowerCase().includes(query))) : [];
  // Keep checks bound to the exact page snapshots the reviewer saw, even during SWR.
  const eligible = conflicts.filter(row => available(row, session?.data).includes('resolve'));
  const selection = eligible.filter(row => checked.includes(row));
  function checkRows(rows: Conflict[]) {
    resetSelection();
    setChecked(rows);
  }
  const conflictColumns = useVisibleColumns<Conflict>(inChinese, [
    { key: 'select', hideable: false, header:
      <Checkbox aria-label={words.selectPage} disabled={sending || !eligible.length}
        checked={!selection.length ? false : selection.length === eligible.length ? true : 'indeterminate'}
        onCheckedChange={value => checkRows(value === true ? eligible : [])} />,
      cell: row => <Checkbox aria-label={words.selectRow + ' ' + row.candidate_a_urn + ' ↔ ' + row.candidate_b_urn}
        disabled={sending || !eligible.includes(row)} checked={selection.includes(row)}
        onCheckedChange={value => checkRows(value === true ? [...selection, row] : selection.filter(item => item !== row))} /> },
    { key: 'candidates', header: words.candidates, hideable: false, cell: row =>
      <button className="ont-row-button" type="button" disabled={sending} aria-pressed={selectedRow?.id === row.id}
        title={`${candidateName(row.candidate_a_urn)} / ${candidateName(row.candidate_b_urn)}`}
        onClick={event => { opener.current = event.currentTarget; select(row); }}><strong>{candidateName(row.candidate_a_urn)} ↔ {candidateName(row.candidate_b_urn)}</strong>
        <span>{formatEntityType(row.entity_type, inChinese)} · {formatConflictKind(row.conflict_kind, inChinese)}</span></button> },
    { key: 'probability', header: words.probability, cell: row => Math.round(row.match_probability * 1000) / 10 + '%' },
    { key: 'state', header: words.state, cell: row => <ConflictStatus state={row.state} chinese={inChinese} /> },
  ], sending);
  const pager = result?.data && (offset > 0 || result.data.nextOffset != null) ? <Pager offset={offset} next={result.data.nextOffset ?? null} disabled={sending} words={words}
    onChange={value => { setOffset(value); resetSelection(); }} /> : null;

  return <section className="cry-ont-root" aria-label={words.title}>
    <style>{styles}</style>
    <WorkbenchPageShell>
      {(selectedEntity || (navigateTab && (tab === 'audit' || tab === 'crosswalk' || tab === 'drafts' || tab === 'knowledge' || tab === 'metrics'))) && <nav className="ont-path" aria-label={inChinese ? '面包屑' : 'Breadcrumb'}>
        <button type="button" disabled={sending} onClick={() => openTab('entities')}>{words.directory}</button>
        <span aria-hidden="true"> / </span><span aria-current="page">{title}</span>
      </nav>}
      <WorkbenchPageHeader title={title} description={description} actions={(tab !== 'entities' || selectedEntity) &&
        <Button size="sm" variant="outline" disabled={sending} onClick={reload}><RefreshCw size={16} aria-hidden />{words.refresh}</Button>
      } />
      {session?.error && <ReadFailure result={session} retry={() => setSessionRefresh(value => value + 1)} chinese={inChinese} />}
      {tab !== 'audit' && <div className="ont-standalone-tabs">
        <WorkbenchTabs<Tab> label={words.views} disabled={sending} value={tab} onChange={openTab} items={[
          { key: 'entities', label: words.directory },
          { key: 'conflicts', label: words.conflicts },
          { key: 'crosswalk', label: words.crosswalk },
          { key: 'drafts', label: words.drafts },
          { key: 'knowledge', label: words.knowledge },
          { key: 'metrics', label: words.metrics },
        ]} />
      </div>}
      {tab === 'entities' ? selectedEntity ?
        <EntityPanorama key={selectedEntity} api={api} session={session?.data} id={selectedEntity} chinese={inChinese} refresh={refresh} retry={reload}
          open={openEntity} queue={() => openTab('conflicts')} /> :
        <EntityDirectory api={api} session={session?.data} chinese={inChinese} refresh={refresh} retry={reload} open={openEntity} queue={() => openTab('conflicts')} /> :
      tab === 'drafts' ?
        <DraftReviewQueue api={api} session={session?.data} chinese={inChinese} refresh={refresh} onRefresh={reload} openEntity={openEntity} /> :
      tab === 'knowledge' ?
        <KnowledgeHealthPanel api={api} chinese={inChinese} refresh={refresh} onRefresh={reload} openEntity={openEntity} /> :
      tab === 'metrics' ?
        <MetricExplorer api={api} session={session?.data} chinese={inChinese} refresh={refresh} onRefresh={reload} /> : <>
      {conflictList?.data && <WorkbenchStatGrid>
        {CONFLICT_STATES.map(state => <WorkbenchStatCard key={state} label={STATE_LABEL[state]} icon={stateIcons[state]}
          value={conflicts.filter(row => row.state === state).length} description={words.pageCount} />)}
      </WorkbenchStatGrid>}
      <div className="ont-workspace">
        <section className="ont-results" aria-label={title}>
          {tab === 'conflicts' && <WorkbenchDataTableToolbar search={{
            'aria-label': words.findCandidate, placeholder: words.findCandidate, value: candidate, disabled: sending,
            onChange: event => { setCandidate(event.target.value); resetSelection(); },
          }} filters={<div className="ont-facets">
            <Facet chinese={inChinese} title={words.reviewState} value={facet} disabled={sending}
              onChange={value => { setFacet(value); setOffset(0); resetSelection(); }}
              options={CONFLICT_STATES.map(value => ({ value, label: STATE_LABEL[value] }))} />
            <Facet chinese={inChinese} title={words.conflictKind} value={kind} disabled={sending}
              onChange={value => { setKind(value); setOffset(0); resetSelection(); }}
              options={[{ value: 'fixed', label: words.fixed }, { value: 'time_varying', label: words.timeVarying }]} />
          </div>} actions={conflictColumns.toggle} />}
          {selection.length > 0 && <div className="ont-batch" aria-busy={batchSending}>
            <strong>{formatSelection(selection.length, inChinese)}</strong>
            <Button size="sm" disabled={sending} onClick={() => decideBatch('resolve')}>{words.acceptBatch}</Button>
            <Button size="sm" variant="outline" disabled={sending} onClick={() => decideBatch('reject')}>{words.rejectBatch}</Button>
            <Button size="sm" variant="ghost" disabled={sending} onClick={() => setChecked([])}>{words.clearSelection}</Button>
            <span className="ont-muted">{batchSending ? words.saving : words.verdictOnly}</span>
          </div>}
          {tab === 'conflicts' && report && <p className="ont-notice" role="status">{formatBatchResult(report.success, report.failed, inChinese)}</p>}
          {tab === 'crosswalk' && <form onSubmit={event => {
            event.preventDefault(); setUrnFilter(externalUrn(urnInput));
            setEntityFilter(''); setOffset(0); setSelectedUrn(null);
          }}>
            <WorkbenchDataTableToolbar className="ont-lookup" search={{ 'aria-label': words.logicalUrn, placeholder: words.logicalUrnPlaceholder,
              value: urnInput, onChange: event => setUrnInput(event.target.value) }}
              actions={<Button size="default" type="submit">{words.search}</Button>} />
          </form>}
          {!result && <WorkbenchLoading message={words.loading} />}
          {result?.error && <ReadFailure result={result} retry={reload} chinese={inChinese} />}
          {Array.isArray(conflictList?.data?.items) && <WorkbenchDataTable label={words.conflicts} rows={conflicts}
            rowKey={row => row.id} selected={row => selectedRow?.id === row.id || selection.includes(row)}
            empty={words.noConflicts} pagination={pager} columns={conflictColumns.columns} />}
          {Array.isArray(crosswalk?.data?.items) && <WorkbenchDataTable label={words.crosswalk} rows={crosswalk.data.items}
            rowKey={row => row.id} selected={row => selectedUrn?.id === row.id}
            empty={words.noIdentities} pagination={pager} columns={[
              { key: 'urn', header: words.logicalUrn, cell: row =>
                <button className="ont-row-button" type="button" title={row.urn} aria-pressed={selectedUrn?.id === row.id}
                  onClick={event => { opener.current = event.currentTarget; setSelectedUrn(row); }}><strong>{row.urn}</strong></button> },
              { key: 'source', header: words.source, cell: row => <span className="whitespace-nowrap">{formatSource(row.source_system, inChinese)}</span> },
              { key: 'identity', header: words.identity, cell: row =>
                <span className="ont-compact-cell">{row.is_primary ? words.primary : words.alias}</span> },
            ]} />}
          {tab === 'audit' && Array.isArray(audit?.data?.items) && <AuditRows items={audit.data.items} zh={inChinese} pagination={pager} />}
        </section>
        {((tab === 'conflicts' && (selectedRow || walk.message)) || (tab === 'crosswalk' && selectedUrn)) &&
        <aside className="sw-card ont-detail" aria-label={words.details} tabIndex={-1} ref={detail}>
          <div className="ont-detail-header">
            <h2>{tab === 'conflicts' ? words.conflictDetails : words.identityDetails}</h2>
            <Button size="sm" variant="ghost" disabled={sending} aria-label={words.close} onClick={() => {
              resetSelection();
              opener.current?.focus();
            }}><X size={16} aria-hidden /></Button>
          </div>
          {tab === 'crosswalk' && selectedUrn && <>
            <dl className="ont-properties">
              <div><dt>{words.logicalUrn}</dt><dd>{selectedUrn.urn}</dd></div>
              <div><dt>{words.entity}</dt><dd>{selectedUrn.entity_id}</dd></div>
              <div><dt>{words.nativeId}</dt><dd>{selectedUrn.native_id}</dd></div>
            </dl>
          </>}
          {tab === 'conflicts' && selectedRow && <>
            <p className="ont-candidate">{selectedRow.candidate_a_urn}<br />{selectedRow.candidate_b_urn}</p>
            <WorkbenchTabs<'evidence' | 'audit'> label={words.reviewDetails} value={detailTab} onChange={setDetailTab}
              items={[{ key: 'evidence', label: words.evidence }, ...(canAudit ? [{ key: 'audit' as const, label: words.audit }] : [])]} />
            {detailTab === 'evidence' ? <Evidence row={selectedRow} words={words} /> : <>
              {audit?.error ? <ReadFailure result={audit} retry={reload} chinese={inChinese} /> :
                audit?.data ? <AuditRows items={audit.data.items} zh={inChinese} pagination={
                  <Pager offset={detailOffset} next={audit.data.nextOffset} onChange={setDetailOffset} words={words} />
                } /> : <WorkbenchLoading message={words.loading} />}
            </>}
            {selectedRow.decision_action && <p className="ont-muted">
              {selectedRow.decision_action === 'resolve' ? words.resolved : words.rejected}
              {selectedRow.resolution_payload_json?.reason && ' · ' + String(selectedRow.resolution_payload_json.reason)}
            </p>}
            {actions.includes('resolve') && review !== 'reject' && <DirectDecision key={selectedRow.id + ':' + selectedRow.lock_version}
              row={selectedRow} api={api} chinese={inChinese} disabled={sending}
              submit={decision => save(selectedRow, 'resolve', decision)} />}
            {!review && reviewActions.length > 0 && <div className="ont-actions">{reviewActions.map((name) =>
              <Button size="sm" key={name} variant={name === 'reject' || name === 'undo' ? 'outline' : 'default'}
                onClick={() => {
                  setRejectReason('');
                  dispatch({ type: 'review', row: selectedRow, transition: name });
                }}>{ACTION_LABEL[name]}</Button>)}</div>}
            {review && review !== 'resolve' && <form onSubmit={confirm}>
              <WorkbenchFormCard title={ACTION_LABEL[review]} actions={<>
                <Button variant="outline" disabled={sending} onClick={() => dispatch({ type: 'reset' })}>{words.cancel}</Button>
                <Button type="submit" disabled={sending || (review === 'reject' && !rejectReason.trim())}>
                  {sending ? words.saving : words.confirm}
                </Button>
              </>}>
                {review === 'assign' && <div>
                  <Label htmlFor={reviewFieldId}>{words.reviewerRole}</Label>
                  <Select id={reviewFieldId} label={words.reviewerRole} value={role} disabled={sending} onValueChange={setRole}
                    options={[{ value: 'ontology_reviewer', label: words.ontologyReviewer },
                      { value: 'ontology_steward', label: words.ontologySteward }]} />
                </div>}
                {review === 'reject' && <div>
                  <Label htmlFor={reviewFieldId}>{words.reason}</Label>
                  <textarea id={reviewFieldId} data-slot="input" required maxLength={500} disabled={sending}
                    value={rejectReason} onChange={event => setRejectReason(event.target.value)} />
                </div>}
                {review === 'undo' && selectedRow.resolution_payload_json?.action &&
                  <p>{words.undoScope}</p>}
              </WorkbenchFormCard>
            </form>}
          </>}
          {walk.message && <p className="ont-notice" role={walk.status === 'saved' ? 'status' : 'alert'}>{walk.status === 'saved' ? words.saved : walk.message}</p>}
        </aside>}
      </div>
      </>}
    </WorkbenchPageShell>
  </section>;
}
