# ADR 0002 · Open-source-first UI and data grids

Accepted for Phase 1.

Use native NocoBase blocks for ordinary table, form, filtering, export and workflow needs. Where native blocks fall short, prefer MIT AG Grid Community for complex grids and AG Charts Community for analytical charts. Prefer simple semantic tables for small datasets.

Build the cross-record triage panel with React 18 and scoped Tailwind styles. Apply the organization theme at assembly with a neutral default. Render the workbench as a host route and an embeddable panel. Keep Ant Design 5 in the host shell and externalize host libraries in the plugin bundle.

Verify build and AMD loading in automation. For release, exercise the panel in a real desktop browser and verify the host serves the current plugin asset hash.
