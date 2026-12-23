import React, { useMemo, useState } from 'react';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import {
  Badge,
  Button,
  DetailDrawer,
  EntityLink,
  Input,
  Label,
  StatusPill,
  type WorkbenchColumn,
  WorkbenchDataCard,
  WorkbenchDataTable,
  WorkbenchLoading,
  WorkbenchPageTabs,
  WorkbenchStatCard,
  WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, BookOpen, Clock, ShieldCheck } from 'lucide-react';
import { EVIDENCE_GRADE } from '../contracts';
import type {
  EvidenceGrade,
  Graded,
  KnowledgeCitation,
  KnowledgeFeedbackRefType,
  KnowledgeHealth,
  KnowledgeLayer,
  KnowledgeSearchResult,
  KnowledgeSnippet,
} from '../contracts';
import { createOntologyApi, type WorkbenchApi } from './host-api';
import { formatEntityType, ontologyWords } from './i18n';
import { ReadFailure, failureMessage, useResource } from './resources';
import { entityPath } from './route';
import { EvidenceGradePill } from './TableControls';

const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
type KnowledgeSubTab = 'search' | 'health';
type LayerFilter = '' | KnowledgeLayer;
type KnowledgeSnippetHit = KnowledgeSearchResult['snippets'][number];

function citationCount(value?: number | null) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : '—';
}

function summarize(text: string, max = 96) {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > max ? singleLine.slice(0, max - 1) + '…' : singleLine;
}

function refTypeLabel(type: KnowledgeFeedbackRefType, chinese: boolean) {
  if (type === 'entity') return chinese ? '主实体' : 'Entity';
  if (type === 'metric') return chinese ? '认证指标' : 'Metric';
  return chinese ? '知识片段' : 'Snippet';
}

export function KnowledgeHealthPanel({
  api,
  chinese,
  refresh,
  onRefresh,
  openEntity,
}: {
  api: WorkbenchApi;
  chinese: boolean;
  refresh: number;
  onRefresh(): void;
  openEntity(id: string): void;
}) {
  const words = ontologyWords(chinese);
  const ontology = useMemo(() => createOntologyApi(api), [api]);

  const [subTab, setSubTab] = useState<KnowledgeSubTab>('search');
  const [search, setSearch] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('');
  const [sort, setSort] = useState<CollectionSort | null>(null);
  const [offset, setOffset] = useState(0);
  const [selectedSnippet, setSelectedSnippet] = useState<Graded<KnowledgeSnippet> | null>(null);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'status' | 'alert'; text: string } | null>(null);

  const healthQuery = useMemo(
    () => ({ limit: 20, ...(domainFilter.trim() && { domain_id: domainFilter.trim() }) }),
    [domainFilter],
  );
  const searchQuery = useMemo(
    () => ({
      offset,
      limit: 30,
      ...(search.trim() && { query: search.trim() }),
      ...(domainFilter.trim() && { domain_id: domainFilter.trim() }),
    }),
    [offset, search, domainFilter],
  );

  const healthRes = useResource<KnowledgeHealth>(api, 'listKnowledgeHealth', healthQuery, refresh, chinese);
  const searchRes = useResource<KnowledgeSearchResult>(api, 'searchKnowledge', searchQuery, refresh, chinese);

  const rawSnippets = useMemo(
    () => (Array.isArray(searchRes?.data?.snippets) ? searchRes.data.snippets : []),
    [searchRes?.data?.snippets],
  );

  const domains = useMemo(() => {
    const collected = new Set(rawSnippets.flatMap(item => item.domain_id ? [item.domain_id] : []));
    if (domainFilter.trim()) collected.add(domainFilter.trim());
    return Array.from(collected).sort((a, b) => a.localeCompare(b));
  }, [rawSnippets, domainFilter]);

  const sortOptions: CollectionSortOption<KnowledgeSnippetHit>[] = useMemo(() => [
    { key: 'title', label: words.draftTitle, getValue: row => row.title },
    { key: 'layer', label: words.layer, getValue: row => row.layer },
    { key: 'domain_id', label: words.scopeDomain, getValue: row => row.domain_id },
  ], [words.draftTitle, words.layer, words.scopeDomain]);

  const snippets = useMemo(() => {
    let list = layerFilter ? rawSnippets.filter(item => item.layer === layerFilter) : rawSnippets;
    if (sort) {
      const option = sortOptions.find(entry => entry.key === sort.key);
      if (option?.getValue) {
        const sign = sort.direction === 'asc' ? 1 : -1;
        const read = option.getValue;
        list = [...list].sort((a, b) => {
          const left = read(a);
          const right = read(b);
          if (left == null || right == null) return Number(left == null) - Number(right == null);
          if (typeof left === 'number' && typeof right === 'number') return sign * (left - right);
          return sign * String(left).localeCompare(String(right), chinese ? 'zh-CN' : 'en-US', { numeric: true });
        });
      }
    }
    return list;
  }, [rawSnippets, layerFilter, sort, sortOptions, chinese]);

  const entities = Array.isArray(searchRes?.data?.entities) ? searchRes.data.entities : [];
  const metrics = Array.isArray(searchRes?.data?.metrics) ? searchRes.data.metrics : [];

  function gradePill(grade?: EvidenceGrade | null) {
    return grade && EVIDENCE_GRADE.includes(grade)
      ? <EvidenceGradePill grade={grade} chinese={chinese} />
      : <span className="ont-muted">{words.notProvided}</span>;
  }

  function healthColumns(corrected: boolean): WorkbenchColumn<KnowledgeCitation>[] {
    return [
      {
        key: 'ref',
        header: words.knowledgeObject,
        cell: row => {
          const name = row.displayName?.trim() || words.notProvided;
          return (
            <div className="ont-cell-summary">
              <span className="ont-muted ont-compact-cell">{refTypeLabel(row.ref_type, chinese)}</span>
              {row.ref_type === 'entity' && UUID_PATTERN.test(row.ref_id) ? (
                <EntityLink
                  href={entityPath(row.ref_id)}
                  onClick={event => { event.preventDefault(); openEntity(row.ref_id); }}
                >
                  {name}
                </EntityLink>
              ) : <strong>{name}</strong>}
              <span className="ont-mono" title={row.ref_id}>{row.ref_id}</span>
            </div>
          );
        },
      },
      {
        key: 'grade',
        header: words.evidenceGrade,
        cell: row => gradePill(row.trustTier ?? row.authorityLevel),
      },
      {
        key: 'citations',
        header: words.citationCount,
        align: 'right',
        cell: row => <span className="ont-num">{citationCount(row.citations)}</span>,
      },
      {
        key: 'ratio',
        header: words.feedbackRatio,
        cell: row => {
          const rate = Math.round(row.usefulRate * 100) + '%';
          const fraction = row.usefulCount + '/' + row.citations;
          const tone = corrected ? (row.usefulRate <= 0.3 ? 'danger' : 'warn')
            : row.usefulRate >= 0.7 ? 'ok' : row.usefulRate > 0.5 ? 'neutral' : 'warn';
          return <StatusPill tone={tone}>{chinese ? rate + '（' + fraction + '）' : rate + ' (' + fraction + ')'}</StatusPill>;
        },
      },
    ];
  }

  async function sendFeedback(
    refType: KnowledgeFeedbackRefType,
    refId: string,
    useful: boolean,
    note?: string,
  ) {
    if (submittingId) return;
    setSubmittingId(refId);
    setNotice(null);
    try {
      await ontology.submitFeedback({
        ref_type: refType,
        ref_id: refId,
        tool_name: 'ontology_workbench_health',
        useful,
        note: note?.trim() || null,
      });
      setFeedbackNote('');
      setNotice({ kind: 'status', text: words.feedbackSubmitted });
      onRefresh();
    } catch (error) {
      const failure = failureMessage(error, chinese, words);
      setNotice({ kind: 'alert', text: failure.message });
    } finally {
      setSubmittingId(null);
    }
  }

  function selectSnippet(snippet: Graded<KnowledgeSnippet> | null) {
    setSelectedSnippet(snippet);
    setFeedbackNote('');
  }

  const searchFilters: CollectionFilterDef<KnowledgeSnippetHit>[] = [
    {
      key: 'layer',
      label: words.layer,
      pinned: true,
      options: [
        { value: 'modeled', label: words.layerModeled },
        { value: 'learned', label: words.layerLearned },
      ],
    },
    {
      key: 'domain_id',
      label: words.scopeDomain,
      pinned: true,
      searchable: true,
      options: domains.map(value => ({ value, label: value })),
    },
  ];

  const searchFilterValues = useMemo<CollectionFilterValues>(() => ({
    ...(layerFilter ? { layer: [layerFilter] } : {}),
    ...(domainFilter.trim() ? { domain_id: [domainFilter.trim()] } : {}),
  }), [layerFilter, domainFilter]);

  function handleSearchFilterValuesChange(next: CollectionFilterValues) {
    const nextDomain = next.domain_id?.at(-1) ?? '';
    if (nextDomain !== domainFilter) {
      setDomainFilter(nextDomain);
      setOffset(0);
    }
    setLayerFilter((next.layer?.at(-1) ?? '') as LayerFilter);
  }

  const searchColumns: CollectionColumnOption<KnowledgeSnippetHit>[] = [
    {
      key: 'title',
      label: words.draftTitle,
      primary: true,
      locked: true,
      render: row => (
        <span className="ont-metric-primary" title={`${row.title} (${row.snippet_key})`}>
          <strong>{row.title}</strong>
          <span className="ont-mono" title={row.snippet_key}>{row.snippet_key}</span>
        </span>
      ),
    },
    {
      key: 'layer',
      label: words.layer,
      render: row => (
        <StatusPill tone={row.layer === 'modeled' ? 'info' : 'neutral'}>
          {row.layer === 'modeled' ? words.layerModeled : words.layerLearned}
        </StatusPill>
      ),
    },
    {
      key: 'evidence_grade',
      label: words.evidenceGrade,
      render: row => gradePill(row.evidence_grade),
    },
    {
      key: 'domain_id',
      label: words.scopeDomain,
      render: row => <span className="ont-compact-cell">{row.domain_id}</span>,
    },
    {
      key: 'summary',
      label: words.fullContent,
      render: row => (
        <div className="ont-cell-summary">
          <span>{summarize(row.content)}</span>
          {row.entity_ref && UUID_PATTERN.test(row.entity_ref) && (
            <EntityLink
              href={entityPath(row.entity_ref)}
              onClick={event => { event.preventDefault(); openEntity(row.entity_ref!); }}
            >
              {row.entity_ref.slice(0, 8)}
            </EntityLink>
          )}
        </div>
      ),
    },
    {
      key: 'citations',
      label: words.citationCount,
      align: 'right',
      render: row => <span className="ont-num">{citationCount(row.citationCount ?? row.referenceCount)}</span>,
    },
    {
      key: 'actions',
      label: words.flagForReview,
      render: row => (
        <Button
          size="sm"
          variant="outline"
          disabled={submittingId === row.id}
          onClick={() => sendFeedback('snippet', row.id, false)}
        >
          {words.flagForReview}
        </Button>
      ),
    },
  ];

  const health = healthRes?.data;
  const totalApproved = health ? health.approvedModeledCount + health.approvedLearnedCount : 0;

  const searchTotalCount = searchRes?.data
    ? (searchRes.data.nextOffset != null ? offset + 31 : offset + snippets.length)
    : undefined;
  const searchError = searchRes?.error ? failureMessage(searchRes.error, chinese, words).message : undefined;

  const selectedIndex = selectedSnippet ? snippets.findIndex(item => item.id === selectedSnippet.id) : -1;

  return (
    <div className="ont-gov-stack">
      {notice && (
        <p className="ont-notice" role={notice.kind === 'status' ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}

      {health && (
        <WorkbenchStatGrid>
          <WorkbenchStatCard
            label={words.totalApproved}
            icon={BookOpen}
            value={totalApproved}
            description={`${words.layerLearned}: ${health.approvedLearnedCount}`}
          />
          <WorkbenchStatCard
            label={words.modeledCertified}
            icon={ShieldCheck}
            value={health.approvedModeledCount}
          />
          <WorkbenchStatCard
            label={words.pendingReview}
            icon={Clock}
            value={health.pendingDraftCount}
          />
          <WorkbenchStatCard
            label={words.highNegativeFeedback}
            icon={AlertTriangle}
            value={health.frequentlyCorrected.length}
            description={`${words.zeroCitationStale}: ${health.zeroCitationStale.length}`}
          />
        </WorkbenchStatGrid>
      )}

      {healthRes?.error && <ReadFailure result={healthRes} retry={onRefresh} chinese={chinese} />}

      <WorkbenchPageTabs<KnowledgeSubTab>
        label={words.knowledge}
        value={subTab}
        onChange={setSubTab}
        items={[
          { key: 'search', label: words.searchResultsTab, count: snippets.length },
          {
            key: 'health',
            label: words.healthGovernanceTab,
            count: health ? health.frequentlyCorrected.length + health.zeroCitationStale.length : undefined,
          },
        ]}
      >
        {subTab === 'search' ? (
          <div className="ont-gov-stack">
            <CollectionView<KnowledgeSnippetHit>
              label={words.searchResultsTab}
              manual
              items={snippets}
              getItemId={row => row.id}
              totalCount={searchTotalCount}
              loading={!searchRes}
              loadingMessage={words.loading}
              error={searchError}
              onRetry={onRefresh}
              emptyTitle={words.noKnowledgeResults}
              searchable
              searchPlaceholder={words.knowledgeSearchPlaceholder}
              search={search}
              onSearchChange={value => { setSearch(value); setOffset(0); }}
              filters={searchFilters}
              filterValues={searchFilterValues}
              onFilterValuesChange={handleSearchFilterValuesChange}
              sortOptions={sortOptions}
              sort={sort}
              onSortChange={setSort}
              columns={searchColumns}
              pageSize={30}
              offset={offset}
              onPageChange={value => { setOffset(value); selectSnippet(null); }}
              activeId={selectedSnippet?.id ?? null}
              onActiveIdChange={id => {
                if (!id) {
                  selectSnippet(null);
                  return;
                }
                const matched = snippets.find(item => item.id === id) ?? null;
                selectSnippet(matched);
              }}
            />

            {search.trim() && (entities.length > 0 || metrics.length > 0) && (
              <div className="ont-search-related">
                {entities.length > 0 && (
                  <WorkbenchDataCard title={words.matchedEntities}>
                    <ul className="ont-related-list">
                      {entities.map(entity => (
                        <li key={entity.entity_id}>
                          <EntityLink
                            href={entityPath(entity.entity_id)}
                            onClick={event => { event.preventDefault(); openEntity(entity.entity_id); }}
                          >
                            {entity.display_name} ({entity.canonical_code})
                          </EntityLink>
                          <Badge variant="outline">{formatEntityType(entity.entity_type, chinese)}</Badge>
                          {gradePill(entity.evidence_grade)}
                        </li>
                      ))}
                    </ul>
                  </WorkbenchDataCard>
                )}
                {metrics.length > 0 && (
                  <WorkbenchDataCard title={words.matchedMetrics}>
                    <ul className="ont-related-list">
                      {metrics.map(metric => (
                        <li key={metric.id}>
                          <strong>{metric.display_name}</strong>
                          <span className="ont-mono">{metric.metric_code}</span>
                          <Badge variant="outline">{metric.domain_id}</Badge>
                          {gradePill(metric.evidence_grade)}
                        </li>
                      ))}
                    </ul>
                  </WorkbenchDataCard>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="ont-gov-stack">
            {!health && !healthRes?.error && <WorkbenchLoading message={words.loading} />}
            {health && (
              <>
                <WorkbenchDataCard title={words.frequentlyCorrectedTitle}>
                  <WorkbenchDataTable
                    label={words.frequentlyCorrectedTitle}
                    rows={health.frequentlyCorrected}
                    rowKey={row => row.ref_type + ':' + row.ref_id}
                    empty={words.noHealthData}
                    pagination={null}
                    columns={[
                      ...healthColumns(true),
                      {
                        key: 'action',
                        header: words.flagForReview,
                        cell: row => (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={submittingId === row.ref_id}
                            onClick={() => sendFeedback(row.ref_type, row.ref_id, false)}
                          >
                            {words.flagForReview}
                          </Button>
                        ),
                      },
                    ]}
                  />
                </WorkbenchDataCard>

                <WorkbenchDataCard title={words.topCitedTitle}>
                  <WorkbenchDataTable
                    label={words.topCitedTitle}
                    rows={health.topCited}
                    rowKey={row => row.ref_type + ':' + row.ref_id}
                    empty={words.noHealthData}
                    pagination={null}
                    columns={healthColumns(false)}
                  />
                </WorkbenchDataCard>

                <WorkbenchDataCard title={words.staleSnippetsTitle}>
                  <WorkbenchDataTable
                    label={words.staleSnippetsTitle}
                    rows={health.zeroCitationStale}
                    rowKey={row => row.id}
                    empty={words.noHealthData}
                    pagination={null}
                    columns={[
                      {
                        key: 'title',
                        header: words.draftTitle,
                        cell: row => (
                          <div className="ont-cell-summary">
                            <strong>{row.title}</strong>
                            <span className="ont-mono" title={row.snippet_key}>{row.snippet_key}</span>
                          </div>
                        ),
                      },
                      {
                        key: 'action',
                        header: words.flagForReview,
                        cell: row => (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={submittingId === row.id}
                            onClick={() => sendFeedback('snippet', row.id, false)}
                          >
                            {words.flagForReview}
                          </Button>
                        ),
                      },
                    ]}
                  />
                </WorkbenchDataCard>
              </>
            )}
          </div>
        )}
      </WorkbenchPageTabs>

      <DetailDrawer
        open={Boolean(selectedSnippet)}
        onOpenChange={open => { if (!open) selectSnippet(null); }}
        size="md"
        title={selectedSnippet?.title ?? words.knowledge}
        code={selectedSnippet?.snippet_key}
        status={selectedSnippet
          ? <StatusPill tone={selectedSnippet.layer === 'modeled' ? 'info' : 'neutral'}>
              {selectedSnippet.layer === 'modeled' ? words.layerModeled : words.layerLearned}
            </StatusPill>
          : undefined}
        closeLabel={words.close}
        onPrev={selectedIndex > 0 ? () => selectSnippet(snippets[selectedIndex - 1]!) : undefined}
        onNext={selectedIndex >= 0 && selectedIndex < snippets.length - 1
          ? () => selectSnippet(snippets[selectedIndex + 1]!)
          : undefined}
      >
        {selectedSnippet && (
          <div className="ont-drawer-sections">
            <dl className="ont-properties">
              <div>
                <dt>{words.evidenceGrade}</dt>
                <dd>
                  {gradePill(selectedSnippet.evidence_grade)}
                </dd>
              </div>
              <div><dt>{words.scopeDomain}</dt><dd>{selectedSnippet.domain_id}</dd></div>
              <div><dt>{words.proposer}</dt><dd>{selectedSnippet.created_by}</dd></div>
              {selectedSnippet.entity_ref && (
                <div>
                  <dt>{words.entityRef}</dt>
                  <dd>
                    {UUID_PATTERN.test(selectedSnippet.entity_ref) ? (
                      <EntityLink
                        href={entityPath(selectedSnippet.entity_ref)}
                        onClick={event => {
                          event.preventDefault();
                          selectSnippet(null);
                          openEntity(selectedSnippet.entity_ref!);
                        }}
                      >
                        {selectedSnippet.entity_ref}
                      </EntityLink>
                    ) : selectedSnippet.entity_ref}
                  </dd>
                </div>
              )}
            </dl>
            <section className="ont-section">
              <h3>{words.fullContent}</h3>
              <div className="ont-content-box">{selectedSnippet.content}</div>
            </section>
            <section className="ont-section ont-review-box">
              <div className="ont-field">
                <Label htmlFor="ont-feedback-note">{words.flagForReview}</Label>
                <Input
                  id="ont-feedback-note"
                  maxLength={2000}
                  placeholder={words.feedbackNotePlaceholder}
                  value={feedbackNote}
                  onChange={event => setFeedbackNote(event.target.value)}
                />
              </div>
              <div className="ont-actions">
                <Button
                  size="sm"
                  disabled={submittingId === selectedSnippet.id}
                  onClick={() => sendFeedback('snippet', selectedSnippet.id, true, feedbackNote)}
                >
                  {words.usefulVote}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={submittingId === selectedSnippet.id}
                  onClick={() => sendFeedback('snippet', selectedSnippet.id, false, feedbackNote)}
                >
                  {words.flagForReview}
                </Button>
              </div>
            </section>
          </div>
        )}
      </DetailDrawer>
    </div>
  );
}
