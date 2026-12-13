# Ontology Workbench

Native plugin for NocoBase 2.2.57. Install the tarball through the host plugin manager alongside the R&D plugin. Open the Ontology Workbench route from a host menu or add the `OntologyWorkbenchBlock` component to a page. See the repository README for role setup and API contracts.

`ontologyWorkbench:listEntities` returns a directory page with `entity_id`, `canonical_code`, `display_name`, `entity_type`, `owner_line` and `status`. Use the boolean `includeAttributes: true` for full rows, or `getEntity360` for one entity. The default page size is 30 and `include_total` counts the full filtered result.

The browser reuses landing pages and summary counts for 20 seconds per viewer handle. Returning to an older page shows its cached data while it refreshes. Explicit refresh, writes and sign-out invalidate the cache. Search text, decision lookups, session and audit data are excluded.
