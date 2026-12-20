import React, { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  DetailDrawer,
  EntityLink,
  Input,
  Label,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchLoading,
  WorkbenchPageTabs,
  WorkbenchPagination,
  WorkbenchStatCard,
  WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, BookOpen, Clock, ShieldCheck } from 'lucide-react';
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
import { EvidenceGradePill, Facet } from './TableControls';

const UUID_PATTERN = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
type KnowledgeSubTab = 'search' | 'health';
type LayerFilter = '' | KnowledgeLayer;

function formatPercent(rate: number) {
  return Math.round(rate * 100) + '%';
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
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('');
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
      ...(submittedQuery.trim() && { query: submittedQuery.trim() }),
      ...(domainFilter.trim() && { domain_id: domainFilter.trim() }),
    }),
    [offset, submittedQuery, domainFilter],
  );

  const healthRes = useResource<KnowledgeHealth>(api, 'listKnowledgeHealth', healthQuery, refresh, chinese);
  const searchRes = useResource<KnowledgeSearchResult>(api, 'searchKnowledge', searchQuery, refresh, chinese);

  const snippets = useMemo(() => {
    const items = Array.isArray(searchRes?.data?.snippets) ? searchRes.data.snippets : [];
    return layerFilter ? items.filter(item => item.layer === layerFilter) : items;
  }, [searchRes?.data?.snippets, layerFilter]);

  const entities = Array.isArray(searchRes?.data?.entities) ? searchRes.data.entities : [];
  const metrics = Array.isArray(searchRes?.data?.metrics) ? searchRes.data.metrics : [];

  const snippetGradeMap = useMemo(() => {
    const map = new Map<string, EvidenceGrade>();
    for (const item of Array.isArray(searchRes?.data?.snippets) ? searchRes.data.snippets : []) {
      map.set(item.id, item.evidence_grade ?? (item.layer === 'modeled' ? 'certified_rule' : 'empirical_estimate'));
    }
    return map;
  }, [searchRes?.data?.snippets]);

  const citationMap = useMemo(() => {
    const map = new Map<string, KnowledgeCitation>();
    for (const row of healthRes?.data?.topCited ?? []) {
      map.set(row.ref_type + ':' + row.ref_id, row);
    }
    for (const row of healthRes?.data?.frequentlyCorrected ?? []) {
      if (!map.has(row.ref_type + ':' + row.ref_id)) map.set(row.ref_type + ':' + row.ref_id, row);
    }
    return map;
  }, [healthRes?.data]);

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

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSubmittedQuery(searchInput.trim());
    setOffset(0);
  }

  const health = healthRes?.data;
  const totalApproved = health ? health.approvedModeledCount + health.approvedLearnedCount : 0;

  const pager = searchRes?.data && (offset > 0 || searchRes.data.nextOffset != null)
    ? <WorkbenchPagination
        label={words.pager}
        previous={words.previous}
        next={words.next}
        pageSize={30}
        offset={offset}
        nextOffset={searchRes.data.nextOffset ?? null}
        onChange={value => { setOffset(value); selectSnippet(null); }}
      />
    : null;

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
            <WorkbenchDataCard
              toolbar={
                <form onSubmit={handleSearchSubmit}>
                  <WorkbenchDataTableToolbar
                    search={{
                      'aria-label': words.knowledgeSearchPlaceholder,
                      placeholder: words.knowledgeSearchPlaceholder,
                      value: searchInput,
                      onChange: event => setSearchInput(event.target.value),
                    }}
                    filters={
                      <div className="ont-facets">
                        <Facet
                          chinese={chinese}
                          title={words.layer}
                          value={layerFilter}
                          onChange={value => setLayerFilter(value as LayerFilter)}
                          options={[
                            { value: 'modeled', label: words.layerModeled },
                            { value: 'learned', label: words.layerLearned },
                          ]}
                        />
                        <Input
                          aria-label={words.scopeDomain}
                          placeholder={words.domainFilterPlaceholder}
                          value={domainFilter}
                          onChange={event => { setDomainFilter(event.target.value); setOffset(0); }}
                        />
                      </div>
                    }
                    hasActiveFilters={Boolean(searchInput.trim() || submittedQuery.trim() || layerFilter || domainFilter.trim())}
                    onReset={() => {
                      setSearchInput('');
                      setSubmittedQuery('');
                      setLayerFilter('');
                      setDomainFilter('');
                      setOffset(0);
                    }}
                    resetLabel={chinese ? '重置' : 'Reset'}
                    actions={<Button size="sm" type="submit">{words.search}</Button>}
                  />
                </form>
              }
              pagination={pager}
            >
              {!searchRes && <WorkbenchLoading message={words.loading} />}
              {searchRes?.error && <ReadFailure result={searchRes} retry={onRefresh} chinese={chinese} />}
              {searchRes?.data && (
                <WorkbenchDataTable
                  label={words.searchResultsTab}
                  rows={snippets}
                  rowKey={row => row.id}
                  selected={row => selectedSnippet?.id === row.id}
                  empty={words.noKnowledgeResults}
                  pagination={null}
                  columns={[
                    {
                      key: 'title',
                      header: words.draftTitle,
                      hideable: false,
                      cell: row => (
                        <button
                          type="button"
                          className="ont-row-button"
                          aria-pressed={selectedSnippet?.id === row.id}
                          onClick={() => selectSnippet(row)}
                        >
                          <strong>{row.title}</strong>
                          <span className="ont-mono">{row.snippet_key}</span>
                        </button>
                      ),
                    },
                    {
                      key: 'layer',
                      header: words.layer,
                      cell: row => (
                        <StatusPill tone={row.layer === 'modeled' ? 'info' : 'neutral'}>
                          {row.layer === 'modeled' ? words.layerModeled : words.layerLearned}
                        </StatusPill>
                      ),
                    },
                    {
                      key: 'evidence_grade',
                      header: words.evidenceGrade,
                      cell: row => (
                        <EvidenceGradePill
                          grade={row.evidence_grade ?? (row.layer === 'modeled' ? 'certified_rule' : 'empirical_estimate')}
                          chinese={chinese}
                        />
                      ),
                    },
                    {
                      key: 'domain_id',
                      header: words.scopeDomain,
                      cell: row => <Badge variant="outline">{row.domain_id}</Badge>,
                    },
                    {
                      key: 'summary',
                      header: words.fullContent,
                      cell: row => (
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
                      header: words.citationCount,
                      cell: row => {
                        const stat = citationMap.get('snippet:' + row.id);
                        return <span className="ont-num">{stat ? stat.citations : 0}</span>;
                      },
                    },
                    {
                      key: 'actions',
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
              )}
            </WorkbenchDataCard>

            {submittedQuery.trim() && (entities.length > 0 || metrics.length > 0) && (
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
                          <EvidenceGradePill grade={entity.evidence_grade ?? 'certified_rule'} chinese={chinese} />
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
                          <EvidenceGradePill grade={metric.evidence_grade ?? 'certified_rule'} chinese={chinese} />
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
                      {
                        key: 'ref',
                        header: words.entityRef,
                        cell: row => (
                          <div className="ont-cell-summary">
                            <Badge variant="outline">{refTypeLabel(row.ref_type, chinese)}</Badge>
                            {row.ref_type === 'entity' && UUID_PATTERN.test(row.ref_id) ? (
                              <EntityLink
                                href={entityPath(row.ref_id)}
                                onClick={event => { event.preventDefault(); openEntity(row.ref_id); }}
                              >
                                {row.ref_id}
                              </EntityLink>
                            ) : <span className="ont-mono">{row.ref_id}</span>}
                          </div>
                        ),
                      },
                      {
                        key: 'grade',
                        header: words.evidenceGrade,
                        cell: row => (
                          <EvidenceGradePill
                            grade={row.ref_type === 'snippet' ? (snippetGradeMap.get(row.ref_id) ?? 'empirical_estimate') : 'certified_rule'}
                            chinese={chinese}
                          />
                        ),
                      },
                      {
                        key: 'citations',
                        header: words.citationCount,
                        cell: row => <span className="ont-num">{row.citations}</span>,
                      },
                      {
                        key: 'ratio',
                        header: words.feedbackRatio,
                        cell: row => (
                          <StatusPill tone={row.usefulRate <= 0.3 ? 'danger' : 'warn'}>
                            {row.usefulCount}/{row.citations} ({formatPercent(row.usefulRate)})
                          </StatusPill>
                        ),
                      },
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
                    columns={[
                      {
                        key: 'ref',
                        header: words.entityRef,
                        cell: row => (
                          <div className="ont-cell-summary">
                            <Badge variant="outline">{refTypeLabel(row.ref_type, chinese)}</Badge>
                            {row.ref_type === 'entity' && UUID_PATTERN.test(row.ref_id) ? (
                              <EntityLink
                                href={entityPath(row.ref_id)}
                                onClick={event => { event.preventDefault(); openEntity(row.ref_id); }}
                              >
                                {row.ref_id}
                              </EntityLink>
                            ) : <span className="ont-mono">{row.ref_id}</span>}
                          </div>
                        ),
                      },
                      {
                        key: 'grade',
                        header: words.evidenceGrade,
                        cell: row => (
                          <EvidenceGradePill
                            grade={row.ref_type === 'snippet' ? (snippetGradeMap.get(row.ref_id) ?? 'empirical_estimate') : 'certified_rule'}
                            chinese={chinese}
                          />
                        ),
                      },
                      {
                        key: 'citations',
                        header: words.citationCount,
                        cell: row => <span className="ont-num">{row.citations}</span>,
                      },
                      {
                        key: 'ratio',
                        header: words.feedbackRatio,
                        cell: row => (
                          <StatusPill tone={row.usefulRate >= 0.7 ? 'ok' : row.usefulRate > 0.5 ? 'neutral' : 'warn'}>
                            {row.usefulCount}/{row.citations} ({formatPercent(row.usefulRate)})
                          </StatusPill>
                        ),
                      },
                    ]}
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
                            <span className="ont-mono">{row.snippet_key}</span>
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
                  <EvidenceGradePill
                    grade={selectedSnippet.evidence_grade ?? (selectedSnippet.layer === 'modeled' ? 'certified_rule' : 'empirical_estimate')}
                    chinese={chinese}
                  />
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
