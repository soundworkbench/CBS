# Planning Workbench

A NocoBase 2.2.57 workspace for annual chapters, approvals, target scenarios, architecture, product and technology trees, markets, budgets and personal MCP access.

The shell provides React, Workbench Kit and shared AMD modules. Map the grid and chart modules to the optional Workbench runtime assets. The server expects PostgreSQL and uses four ordered migrations. Keep legacy inputs separate from the target database. Review and run migration tools only against authorized datasets.

The default organization in `src/shared/default-organization.json` supplies synthetic line definitions, support units, table references and local route aliases. Replace it and `src/server/workbench/default-tech-tree.json` in an isolated build checkout to assemble another organization. Optional scoped theme overrides go in `src/client/organization-tokens.css`. Never include credentials in build inputs. Configure membership verification and allowed MCP origins in the server environment.

From the repository root, install locked dependencies with `npm ci --ignore-scripts`. In this directory run `npm run typecheck`, `npm run build`, `npm test` and `npm run pack:tgz`. Tests use synthetic data and an embedded PostgreSQL fixture by default.

## Product and technology data

Planning reads the Product Workbench tables in the host schema or `PLANNING_RD_SCHEMA`. The catalog, technology tree, architecture, search and MCP use the same read-only bridge. A missing or empty tree falls back to the frozen Planning archive. Once a catalog is populated, empty lines and search misses stay empty. Set `PLANNING_USE_RD_SSOT=0` to read the archives during rollback. Editing remains in Product Workbench.

The migration skips catalog versions and audits by default. Only use `--legacy-import` for an explicit archive restore. With `--legacy-checkout`, the flag also permits importing catalog baselines and the technology snapshot. The standard migration still imports strategic architecture and market data.
