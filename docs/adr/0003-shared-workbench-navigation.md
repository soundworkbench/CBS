# Shared business navigation

## Decision

The host shell renders one persistent frame for authorized workbenches. The server
filters the registered domains and settings against the active grants before sending
the bootstrap response. The browser uses that response for navigation, search menus
and settings. A browser registration alone cannot add a destination.

The old personal home is an entry alias. Existing preference rows remain intact.
The shell ignores obsolete home selections and leaves stored favorites untouched.
Users with no granted business domain see a permission notice without a redirect.

## Consequences

New integrations supply menus and settings through the shared registration contract.
The shell loads the kit styles. The ontology page uses the registered links and reads
the host router location on navigation. Standalone blocks retain local view tabs.
The legacy portal slot remains connected during mobile drawer transitions for
workbenches migrating separately.

## Main content and governance

The kit root, its `patterns` entry and the shell client expose the same page, card,
tab, control and table components. The shell supplies the scoped styles. Standalone
ontology blocks also load the styles and map the same tokens to their host theme.
Use one page header per view. Keep form actions outside the field grid.

The system audit log is a registered system setting in the gear. Its existing
route and server grant checks remain in effect. Reviewers can inspect the history
of a single conflict inside its detail view. The queue counters and candidate
search describe only the returned page. State, kind and URN filters run on the
server and reset the page offset.
