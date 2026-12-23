# Operations Workbench

NocoBase 2.x plugin for the workbench shell. The shell provides the UI kit and icons through AMD.
Open /hub for the catalog or /hub/build for progress. All reads require an authenticated member.

The neutral build reads org/default/organization.json or its active replacement through the common builder.
To customize, supply src/server/catalog.json and stages.json in a disposable checkout before building.
Each entry has a unique lower-case slug id, a name and a group. Stage keys must refer to existing entries.
Only supply non-personal business labels. The server validates data before registering any actions.

At runtime wb_platform_configs takes precedence. A hub/read rule in platform/rbac_policies replaces the default
read roles, and a valid hub/module_stages entry replaces stages.json. A corrupt or unreadable policy denies all reads.

A domain adapter can supply a richer directory through the same directory() projection and replace
the two views, presentation constants and server actions at assembly. Keep the session, request
ownership, registration lifecycle and privacy checks shared. Never commit deployment data here.

Run npm run build, npm test and npm run pack:tgz in this workspace after installing from the root.
