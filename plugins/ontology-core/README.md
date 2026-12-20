# Ontology Workbench

Native plugin for NocoBase 2.2.57. Install the tarball through the host plugin manager alongside the R&D plugin. Open the Ontology Workbench route from a host menu or add the `OntologyWorkbenchBlock` component to a page. See the repository README for role setup and API contracts.

`ontologyWorkbench:listEntities` returns a directory page with `entity_id`, `canonical_code`, `display_name`, `entity_type`, `owner_line` and `status`. Use the boolean `includeAttributes: true` for full rows, or `getEntity360` for one entity. The default page size is 30 and `include_total` counts the full filtered result.

The browser reuses landing pages and summary counts for 20 seconds per viewer handle. Returning to an older page shows its cached data while it refreshes. Explicit refresh, writes and sign-out invalidate the cache. Search text, decision lookups, session and audit data are excluded.

## Read-only projections

The source plugin owns edits to `rd_project`, `business_case`, `hardware_baseline`, `test_station` and `failure_case`. An active `ontology_integration` role can refresh local copies through `ingestBatch`. Directory queries, crosswalks and relations use the existing ontology actions. Manual upserts and conflict decisions cannot create master records of these types.

## Confirmation policies

Register a server-side `PolicyGateEvaluator` with `const unregister = ontologyPlugin.policyGate.register(evaluator)` on the host's ontology plugin instance. Call `unregister()` when disabling the provider. Each evaluator receives its own copy of the validated action payload and actor, the action name as `actionType`, the target `entityType` and the `entityId`. For new records without an ID, the confirmation target identifies the request. Keep evaluators read-only.

Return `{ passed, violatedRules, proofHash, summary? }` synchronously or asynchronously. Use public rule identifiers and opaque proof hashes. All evaluators must pass. With no registrations, existing actions and audit entries remain unchanged. The hook covers all confirmation-capable mutations, even when tokens are optional. Batch synchronization uses its own role check.

The action audit stores `decision_trace_json.policyGate` without the optional summary. Multiple results include the individual proofs and a digest over the ordered results. A denial commits a `policyGateBlocked` entry and leaves the token pending. Evaluation errors and malformed results stop execution.

Only the confirmation owner with the active `root` role can override a denial. Supply the same top-level `ownerOverride: { reason: "Verified against the source record" }` when requesting a new confirmation and when executing it. The reason is required, trimmed and limited to 500 characters. The action audit retains the failed decision and the reason. Override never bypasses role checks, separation of duties, token validation or optimistic locking.

## Knowledge and metrics

POST JSON-RPC 2.0 messages to `ontologyWorkbench:mcp` with the same host authentication and active role as the workbench. The stateless Streamable HTTP endpoint uses protocol `2025-03-26`, returns JSON for requests and HTTP 202 for notifications. Use `tools/list` for the argument schemas.

- `ontology_search` accepts `query`, `domain_id`, `offset` and `limit`. The page applies separately to entities, snippets and metrics. Entity domains use `owner_line`. Use `ontology_list_domains` to discover visible domains.
- `ontology_get_entity_360` accepts an entity ID or URN. An approved modeled snippet suppresses learned snippets with the same key across all filters. Visibility checks apply to the winning records.
- `ontology_propose_draft` creates a learned draft. A separate root, steward or reviewer uses the workbench actions `listDrafts` and `reviewDraft` with `id`, `action` and `lock_version`. The actions are approve, reject and archive.
- `ontology_submit_feedback` records usefulness by entity ID, snippet ID or metric view ID. The `listKnowledgeHealth` action ranks visible references by citation count and identifies those rated useful at most half the time. The stale list contains visible approved snippets without feedback.
- `ontology_query_metric` takes a metric code and an optional array of dimension names. Each row contains grouped `dimensions` and a numeric `value`. Use `listMetrics` to discover active views. Root and stewards use `upsertMetricView` to define a view and must supply the current lock version for updates.

The built-in sources count current entities by `entity_type`, `owner_line` or `status`, and conflicts by `entity_type`, `conflict_kind` or `state`. The respective keys are `ontology_entity_counts` and `ontology_conflict_summary`. Measure specifications are descriptive JSON. Only server-registered executors run. A host provider can register a read-only executor with `ontologyPlugin.metricQueries.register(name, dimensions, execute)` and call the returned function on disable.

An empty visibility list allows all ontology readers. A nonempty list requires an active granted role in the list or root. The shared audit chain stores digests of knowledge, feedback and metric records to keep restricted content out of audit views.

## Organization owner-line labels

Keep this public plugin organization-neutral. Product-line display names for `owner_line` values are resolved in the following order:

1. Runtime injection via `window.__WORKBENCH_ORG__.ownerLineLabels` (highest priority; populated by the private deployment assembler).
2. Build-time configuration via `ownerLineLabels` in `org/default/organization.json`.
3. Neutral fallback: returns the trimmed raw value in English mode, and masks unmapped bare 2–4 letter English abbreviations with a neutral placeholder in Chinese mode.

Each dictionary entry accepts either a plain string or a locale object `{ zh?: string, en?: string }`:

```json
{
  "ownerLineLabels": {
    "LINE_A": { "zh": "标准产线 A", "en": "Product Line A" },
    "LINE_B": "Product Line B"
  }
}
```
