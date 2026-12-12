# ADR 0001 · Shared platform and ontology core

Accepted for Phase 1.

Use NocoBase 2.2.57 as the common host. The neutral platform provides the product-model ontology and an OIDC reservation. Organization overlays inject branding and environment references at build time, pin the core commit and publish the host-specific plugin artifact. Domain workbenches retain ownership of their collections.

Begin with six native collections for model revisions, SKU links, URN identity, reconciliation review, immutable audit and one-time confirmations. Keep logical URNs separate from physical keys. Record both effective dates and the time the system learned or superseded each revision. Query existing R&D tables through an allowlisted, read-only bridge.

Treat reconciliation scores as evidence. Route writes through validated transactional actions with role membership, separation of duties, version checks, statement hashes and confirmation. Chain audit events with SHA-256 and support external HMAC checkpointing. Defer additional object stores and OIDC implementation to subsequent deliveries.
