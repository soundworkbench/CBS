import { serverAttachments } from '../../../workbench-shell/src/shared/attachments';
import { referenceDomain } from '../shared/ipd/reviewReferences';
import { referencePolicy } from './ipd/review-references';
import { registerDeliverableDomain } from './ipd/deliverable-attachments';
import { registerWorkItemAttachments } from './ipd-ops/work-item-attachments';
import { registerTestEvidence } from './test-mgmt/evidence';
import { registerWorkItemNotices } from './ipd-ops/work-item-notices';
import { allProjects, forProjectViewer, projectScope } from './project-scope';
import { resolveSafeUserDisplayName } from './mcp/key-service';
import type { Database } from '@nocobase/database';
import { hasFinancialViewRole } from '../shared/access-control/types';
import {
  RD_PRE_RESEARCH_LINK,
  RD_SHELL_DOMAIN,
  registerRdNavigation,
  type RdShellRegistry,
  type ShellActorContext,
} from '../shared/shell-domain';
import { queryCanonicalDbRoles } from './access-control/auth-resolver';
import { isPreResearchOwner, personalOwnerIdentity } from './pre-research/auth';
import { selectRows, type Row } from './part-selector/db';
import {
  catalogId, CATALOG_ID_MAX_LENGTH, CATALOG_ID_PATTERN, CATALOG_ID_TRIM_CHARS,
  ENGINEERING_AMOUNT_MARKERS, ENGINEERING_LABEL_MAX_LENGTH, ENGINEERING_TEXT_CONTROL_CHARS,
  ENGINEERING_TEXT_FORMATTING_CHARS, ENGINEERING_TEXT_MAX_LENGTH,
  sanitizeEngineeringText, SENSITIVE_EMAIL_ADDRESS, SENSITIVE_ENGINEERING_MIN_DIGITS,
  SENSITIVE_ENGINEERING_NUMERIC_TEXT, SENSITIVE_ENGINEERING_WORD_MARKERS, SENSITIVE_ENGINEERING_WORD_TEXT, SENSITIVE_PERSONAL_TOOL_ID,
} from './part-selector/projection';
import { isPostgresDb } from './sap-plm-service';
import { getWorkboxSummary } from './workbox/workbox-service';

const registryKey = Symbol.for('soundworkbench.shell.registries');
const runtime = globalThis as typeof globalThis & { [registryKey]?: WeakMap<object, RdShellRegistry> };
const SEARCH_LIMIT = 5;
const CANDIDATE_LIMIT = 64;
const SEARCH_TIMEOUT_MS = 300;
const ENGINEERING_CHARS = ENGINEERING_TEXT_CONTROL_CHARS + ENGINEERING_TEXT_FORMATTING_CHARS;
const FORMATTING_GAP = `[${ENGINEERING_TEXT_FORMATTING_CHARS}]*`;
const formatAwareAmountPattern = (marker: string) =>
  Array.from(marker, (char) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(FORMATTING_GAP);
const [COMMON_AMOUNT_LEAD, COMMON_AMOUNT_REST] = Array.from(ENGINEERING_AMOUNT_MARKERS[0]);
const COMMON_AMOUNT_TAILS = [`${COMMON_AMOUNT_REST}%`,
  ...Array.from(ENGINEERING_TEXT_FORMATTING_CHARS, (format) => `${format}${COMMON_AMOUNT_REST}`)];
const AMOUNT_PATTERN = ENGINEERING_AMOUNT_MARKERS.map(formatAwareAmountPattern).join('|');
const AMOUNT_LEADS = `[${Array.from(ENGINEERING_AMOUNT_MARKERS, (marker) => marker[0]).join('')}]`;
const RAW_AMOUNT_BINDS = Object.fromEntries(ENGINEERING_AMOUNT_MARKERS
  .map((marker, index) => [`amount${index}`, marker]));
const RAW_AMOUNT_SQL = Object.keys(RAW_AMOUNT_BINDS).map((key) => `strpos(src.name, $${key}) > 0`).join(' OR ');
const sensitiveWordPattern = (marker: string) => '%' + marker.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
const SENSITIVE_WORD_PATTERNS = SENSITIVE_ENGINEERING_WORD_MARKERS.map(sensitiveWordPattern);
const SENSITIVE_CODE_WORD_PATTERNS = SENSITIVE_ENGINEERING_WORD_MARKERS
  .filter((marker) => CATALOG_ID_PATTERN.test('A' + marker)).map(sensitiveWordPattern);
// Index actual folds by their decomposed characters so invariant punctuation stays literal.
const NAME_COMPATIBILITY = new Map<string, string[]>();
for (let codePoint = 0x80; codePoint <= 0x10ffff; codePoint++) {
  const char = String.fromCodePoint(codePoint);
  // The literal pattern already covers wide ASCII and the ideographic space.
  if (char === '\u3000' || (char >= '\uff01' && char <= '\uff5e')) continue;
  const folded = char.normalize('NFKC').toLowerCase();
  if (folded === char) continue;
  for (const component of new Set(folded.normalize('NFKD'))) {
    const variants = NAME_COMPATIBILITY.get(component) ?? [];
    variants.push(char);
    NAME_COMPATIBILITY.set(component, variants);
  }
}

const SEARCH_SOURCES = [
  {
    kind: 'part', table: 'rd_plm_parts', code: 'sap_code', scope: 'TRUE',
    path: '/plm/plm', param: 'q',
  },
  {
    // rd_projects is the IPD master table. The client uses work_item_id as its public project ID.
    kind: 'project', table: 'rd_projects', code: 'work_item_id', scope: 'is_test IS NOT TRUE AND src.deleted_at IS NULL',
    path: '/plm/ipd', param: 'project',
  },
] as const;

function normalizedSql(value: string) {
  const normalized = `normalize(${value}, NFKC)`;
  return `btrim(CASE WHEN ${value} COLLATE "C" ~ $engineeringCleanup
    THEN translate(${normalized}, $engineeringChars, $controlSpaces)
    ELSE ${normalized} END, $catalogIdTrimChars)`;
}

function safeTextSql(value: string, markers: 'sensitiveWordMarkers' | 'sensitiveCodeWordMarkers' = 'sensitiveWordMarkers') {
  return `(CASE WHEN lower(${value} COLLATE "C") LIKE ANY ($${markers}::text[])
      THEN ${value} COLLATE "C" !~* $sensitiveWords ELSE TRUE END
    AND CASE WHEN strpos(${value}, '@') > 0 THEN ${value} COLLATE "C" !~* $sensitiveEmail ELSE TRUE END
    AND CASE WHEN strpos(${value}, '_') > 0 THEN ${value} COLLATE "C" !~* $sensitiveToolId ELSE TRUE END
    AND CASE WHEN octet_length(${value}) - octet_length(translate(${value}, '0123456789', ''))
        >= ${SENSITIVE_ENGINEERING_MIN_DIGITS}
      THEN ${value} COLLATE "C" !~* $sensitiveNumbers ELSE TRUE END)`;
}

function nameCandidatePattern(term: string) {
  const prefix = Array.from(term).slice(0, 6);
  const compatibility = new Set(ENGINEERING_TEXT_FORMATTING_CHARS);
  for (const component of prefix.join('').normalize('NFKD')) {
    for (const char of NAME_COMPATIBILITY.get(component) ?? []) compatibility.add(char);
    // A composed character may be stored as a combining mark or as Hangul jamo.
    if (/[\p{M}\u1100-\u11ff]/u.test(component)) compatibility.add(component);
  }
  if (prefix.includes(' ')) {
    for (const char of ENGINEERING_TEXT_CONTROL_CHARS) compatibility.add(char);
  }
  const literal = prefix.map((char) => {
    if (char === ' ') return '[ \u3000]';
    // Lowercasing ASCII I in a Turkish database can produce a dotless i.
    if (char === '\u0131') return '[IＩ\u0131]';
    if (char < '!' || char > '~') return char;
    const width = String.fromCharCode(char.charCodeAt(0) + 0xfee0);
    const escaped = `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    return char >= 'a' && char <= 'z'
      ? `[${char}${char.toUpperCase()}${width}${width.toUpperCase()}]`
      : `[${escaped}${width}]`;
  }).join('');
  return `${literal}|[${[...compatibility].join('')}]`;
}

function searchResult(source: typeof SEARCH_SOURCES[number], row: Row) {
  const code = catalogId(row.code);
  const safeName = sanitizeEngineeringText(row.name);
  const label = sanitizeEngineeringText(Array.from(safeName).slice(0, ENGINEERING_LABEL_MAX_LENGTH).join(''));
  if (!code || !sanitizeEngineeringText(code) || !label) return null;
  return {
    id: `rd:${source.kind}:${code}`,
    label,
    detail: code,
    path: `${source.path}?${source.param}=${encodeURIComponent(code)}`,
  };
}

async function shellViewer(db: Database, context?: ShellActorContext) {
  const userId = String(context?.userId ?? '').trim();
  const roles = context?.roles?.length ? context.roles
    : userId ? (await queryCanonicalDbRoles(db, userId)).roles : [];
  return { userId, roles, displayName: userId && !allProjects({ userId, roles }) ? await resolveSafeUserDisplayName(db, userId) : '' };
}

async function findEngineeringResults(db: Database, source: typeof SEARCH_SOURCES[number], term: string, context?: ShellActorContext) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error('RD search timed out'));
    }, SEARCH_TIMEOUT_MS);
  });
  const rawCode = `src.${source.code}`;
  const trimmedCode = `btrim(${rawCode}, $catalogIdTrimChars)`;
  const prefix = term.replace(/[\\%_]/g, '\\$&') + '%';
  try {
    const scope = source.kind === 'project'
      ? projectScope(forProjectViewer(db, await Promise.race([deadline, shellViewer(db, context)]))) : undefined;
    const allowed = scope ? (await Promise.race([deadline, scope.visible()])).codes : undefined;
    if (allowed && !allowed.size) return [];
    return await Promise.race([deadline, db.sequelize.transaction(async (transaction) => {
      if (expired) return [];
      await db.sequelize.query(`SET LOCAL statement_timeout = ${SEARCH_TIMEOUT_MS}`, { transaction });
      if (expired) return [];
      // A large catalog scan returns few rows. Favor eligible parallel scans in this transaction.
      await db.sequelize.query(`SELECT set_config('parallel_setup_cost', '100', true),
        set_config('parallel_tuple_cost', '0.01', true),
        set_config('min_parallel_table_scan_size', '1MB', true)`, { transaction });
      if (expired) return [];
      // Check a short slice after the first 金 during the scan. The complete amount pattern
      // handles later occurrences and longer formatting runs before full normalization.
      // The tuple minimum retains the lowest rank (0–2), then the code and name tie-breakers.
      const rows = await selectRows(db, `
        SELECT best.hit[2] AS code, best.hit[3] AS name
        FROM (
          SELECT min(ARRAY[candidate.rank::text, src.${source.code}, src.name]) AS hit
          FROM ${source.table} AS src
          CROSS JOIN LATERAL (
            SELECT CASE
              WHEN nullif(left(split_part(src.name, $commonAmountLead, 2), 2), '')
                COLLATE "C" LIKE ANY ($commonAmountTails::text[]) THEN NULL
              WHEN lower((CASE WHEN ascii(${rawCode}) BETWEEN 33 AND 126
                THEN ${rawCode} ELSE ${trimmedCode} END) COLLATE "C") LIKE $prefix ESCAPE E'\\\\'
                THEN CASE WHEN lower(${trimmedCode} COLLATE "C") = $term THEN 0 ELSE 1 END
              WHEN src.name COLLATE "C" ~ $nameCandidate THEN 2
            END AS rank
          ) AS candidate
          CROSS JOIN LATERAL (
            SELECT ${trimmedCode} AS code, ${normalizedSql('src.name')} AS name
            LIMIT 1
          ) AS clean
          WHERE ${source.scope}
            ${allowed ? 'AND src.work_item_id = ANY($allowedProjects::text[])' : ''}
            AND CASE
              WHEN candidate.rank IS NULL THEN FALSE
              WHEN src.name COLLATE "C" !~ $amountLeads THEN TRUE
              WHEN src.name COLLATE "C" ~ $engineeringFormatting THEN src.name COLLATE "C" !~ $amounts
              ELSE NOT (${RAW_AMOUNT_SQL})
            END
            AND (candidate.rank < 2 OR strpos(lower(left(clean.name, ${ENGINEERING_TEXT_MAX_LENGTH})), $term) > 0)
            AND clean.name <> ''
            AND ${safeTextSql('clean.name')}
            AND (length(clean.name) <= ${ENGINEERING_LABEL_MAX_LENGTH}
              OR ${safeTextSql(normalizedSql(`left(clean.name, ${ENGINEERING_LABEL_MAX_LENGTH})`))})
            AND ${safeTextSql('clean.code', 'sensitiveCodeWordMarkers')}
            AND length(clean.code) <= ${CATALOG_ID_MAX_LENGTH}
            AND clean.code COLLATE "C" ~* $catalogIdPattern
          GROUP BY clean.code COLLATE "C"
        ) AS best
        ORDER BY best.hit[1], best.hit[2], best.hit[3]
        LIMIT ${CANDIDATE_LIMIT}`, {
        term,
        ...(allowed && { allowedProjects: [...allowed] }),
        commonAmountLead: COMMON_AMOUNT_LEAD,
        commonAmountTails: COMMON_AMOUNT_TAILS,
        amounts: AMOUNT_PATTERN,
        amountLeads: AMOUNT_LEADS,
        ...RAW_AMOUNT_BINDS,
        prefix,
        nameCandidate: nameCandidatePattern(term),
        engineeringChars: ENGINEERING_CHARS,
        engineeringFormatting: `[${ENGINEERING_TEXT_FORMATTING_CHARS}]`,
        engineeringCleanup: `[${ENGINEERING_CHARS}]`,
        controlSpaces: ' '.repeat(ENGINEERING_TEXT_CONTROL_CHARS.length),
        catalogIdTrimChars: CATALOG_ID_TRIM_CHARS,
        catalogIdPattern: CATALOG_ID_PATTERN.source,
        sensitiveWordMarkers: SENSITIVE_WORD_PATTERNS,
        sensitiveCodeWordMarkers: SENSITIVE_CODE_WORD_PATTERNS,
        sensitiveWords: SENSITIVE_ENGINEERING_WORD_TEXT.source,
        sensitiveEmail: SENSITIVE_EMAIL_ADDRESS.source,
        sensitiveToolId: SENSITIVE_PERSONAL_TOOL_ID.source,
        sensitiveNumbers: SENSITIVE_ENGINEERING_NUMERIC_TEXT.source,
      }, transaction);
      const hits = new Map<string, NonNullable<ReturnType<typeof searchResult>>>();
      for (const row of rows) {
        if (allowed && !allowed.has(String(row.code))) continue;
        const result = searchResult(source, row);
        if (result && !hits.has(result.id)) hits.set(result.id, result);
        if (hits.size >= SEARCH_LIMIT) break;
      }
      return [...hits.values()];
    })]);
  } finally {
    clearTimeout(timer);
  }
}

const FINANCIAL_MENU_LABEL_RE = /商业论证|投资组合|盈利分析/;

export function registerRdShellDomain(resourceManager: object | undefined, db: Database): (() => void) | undefined {
  // A separate application proxy is passed to each plugin. The shell keys the registry by the shared resource manager.
  const registry = resourceManager && runtime[registryKey]?.get(resourceManager);
  const unregisterNavigation = registerRdNavigation(registry, {
    async resolveMenus(ctx, menus) {
      try {
        const uid = ctx.userId?.trim();
        if (!uid) return menus;
        const identity = await personalOwnerIdentity(db, uid);
        if (!isPreResearchOwner({ userId: uid, ...identity })) return menus;
        return menus.map(group => group.key !== 'plan' ? group : {
          ...group,
          children: [...(group.children ?? []), { ...RD_PRE_RESEARCH_LINK }],
        });
      } catch {
        return menus;
      }
    },
    async searchAdapter(query, signal?: AbortSignal, context?: ShellActorContext) {
      if (signal?.aborted) return [];
      const term = sanitizeEngineeringText(query).toLowerCase();
      if (!term) return [];
      const canViewFinancials = hasFinancialViewRole(context?.roles ?? []);
      const menus = RD_SHELL_DOMAIN.menus
        .filter(({ label, key }) => {
          if (!canViewFinancials && FINANCIAL_MENU_LABEL_RE.test(label)) return false;
          return label.toLowerCase().includes(term) || key.includes(term);
        })
        .map(({ key, label, path }) => ({ id: `rd:${key}`, label, path }));
      // The shared shell calls this adapter only for authenticated users with a visible RD domain.
      // Financial tables (`rd_business_cases`, `rd_post_launch_reviews`, `rd_commercial_simulations`,
      // `rd_product_lead_attributions`, `rd_gtm_sales_kits`) are NEVER indexed here.
      if (!isPostgresDb(db)) return menus;
      const batches = await Promise.allSettled(
        SEARCH_SOURCES.map((source) => findEngineeringResults(db, source, term, context)),
      );
      // The shell drops rejected adapters. Report a safe, scoped result so the
      // failure remains visible alongside successful results from either source.
      const unavailable = batches.some((batch) => batch.status === 'rejected')
        ? [{ id: 'rd:search-unavailable', label: '研发搜索暂不可用', detail: '请重新搜索，或打开物料台账查找。', path: '/plm/plm#plm/parts' }]
        : [];
      const hits = batches.flatMap((batch) => batch.status === 'fulfilled' ? batch.value : []);
      return [...unavailable, ...menus, ...hits].slice(0, 12);
    },
    async pendingCountAdapter(context?: ShellActorContext) {
      // Strictly actionable-only personal inbox: NEVER count unassigned `rd_insight_recommendations`.
      const rawUserId =
        context?.userId !== undefined && context?.userId !== null
          ? String(context.userId).trim()
          : '';
      if (!rawUserId || !/^\d+$/.test(rawUserId)) {
        return { count: 0, items: [] };
      }

      let roles = Array.isArray(context?.roles) ? [...context.roles] : [];
      let dbRolesVerified = false;
      if (roles.length === 0) {
        try {
          const canonical = await queryCanonicalDbRoles(db, rawUserId);
          if (canonical.verifiedFromDb) {
            roles = canonical.roles;
            dbRolesVerified = true;
          }
        } catch {
          roles = [];
        }
      } else {
        dbRolesVerified = true;
      }

      try {
        const displayName = await resolveSafeUserDisplayName(db, rawUserId);
        const scoped = forProjectViewer(db, { userId: rawUserId, roles, displayName, pendingOnly: true });
        const summary = await getWorkboxSummary(scoped, {
          userId: rawUserId,
          name: displayName,
          roles,
          dbRolesVerified,
        }, { pendingOnly: true });
        const taskCount = summary.myTasks.filter((t) => t.source === 'task').length;
        const issueCount = summary.myTasks.filter((t) => t.source === 'issue').length;
        const approvalCount = summary.myApprovals.length;
        const total = taskCount + issueCount + approvalCount;
        if (total < 1) return { count: 0, items: [] };

        const items: Array<{ id: string; label: string; path: string; count: number }> = [];
        if (taskCount > 0) {
          items.push({ id: 'rd:tasks', label: '我的任务', path: '/plm/ipd/tasks', count: taskCount });
        }
        if (issueCount > 0) {
          items.push({ id: 'rd:issues', label: '我的问题', path: '/plm/ipd/issues', count: issueCount });
        }
        if (approvalCount > 0) {
          items.push({ id: 'rd:approvals', label: '待我审批', path: '/plm/workbox', count: approvalCount });
        }
        return { count: total, items };
      } catch {
        return { count: 0, items: [] };
      }
    },
  });
  if (!resourceManager || !unregisterNavigation) return unregisterNavigation;
  const unregisterReferences = serverAttachments({ resourceManager }).registerDomain(referenceDomain, referencePolicy(db));
  const unregisterFiles = registerDeliverableDomain(resourceManager, db);
  const unregisterWorkItemFiles = registerWorkItemAttachments({ resourceManager }, db);
  const unregisterEvidence = registerTestEvidence(resourceManager, db);
  const unregisterNotices = registerWorkItemNotices({ resourceManager }, db);
  return () => {
    unregisterNotices();
    unregisterEvidence();
    unregisterWorkItemFiles();
    unregisterFiles();
    unregisterReferences();
    unregisterNavigation();
  };
}
