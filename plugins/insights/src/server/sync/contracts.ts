import { relevanceField } from '../organization';
import { z } from 'zod';
import { redactCredentialText } from '../../shared/personal-text';

export const INSIGHTS_SYNC_SECTIONS = [
  'news', 'tenders', 'companies', 'products', 'industries', 'applications', 'exhibitions', 'taxonomy',
] as const;
export const DENIED_SYNC_SECTIONS = new Set<string>(['people']);
export const SyncSectionSchema = z.enum(INSIGHTS_SYNC_SECTIONS);
export type SyncSection = z.infer<typeof SyncSectionSchema>;
export type EntitySection = Exclude<SyncSection, 'taxonomy'>;

export function assertSyncSection(value: unknown): asserts value is SyncSection {
  if (typeof value !== 'string' || DENIED_SYNC_SECTIONS.has(value) || !SyncSectionSchema.safeParse(value).success) {
    throw new Error('Unsupported Insights sync section');
  }
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export const JsonSchema: z.ZodType<Json> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string(), z.array(JsonSchema), z.record(JsonSchema),
]));

const emailInId = /[^\s@]@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
const chineseMobileId = /^(?:\+86[ .-]?)?1[3-9]\d(?:\d{8}|[ .-]\d{4}[ .-]\d{4})$/;

function validSourceId(value: string): boolean {
  const normalized = value.normalize('NFKC').trim().toLowerCase();
  return normalized.length > 0 && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) &&
    ![...DENIED_SYNC_SECTIONS].some((section) => normalized.startsWith(section)) &&
    !chineseMobileId.test(normalized) &&
    !/^(?:ou|on)_/.test(normalized) &&
    !emailInId.test(normalized) && redactCredentialText(normalized) === normalized;
}

export const SourceIdSchema = z.string().refine((id) => {
  if (!validSourceId(id)) return false;
  if (!id.includes('%')) return true;
  try {
    return validSourceId(decodeURIComponent(id));
  } catch {
    return validSourceId(id.replace(/%40/gi, '@').replace(/%2e/gi, '.'));
  }
}, 'Invalid source identifier');
export const TimestampSchema = z.string().datetime({ offset: true });
const nullableText = z.string().nullable();
const nullableValue = z.union([z.string(), z.number().finite()]).nullable();
const strings = z.array(z.string());
const metric = z.object({
  value: nullableValue, unit: nullableText, currency: nullableText, period: nullableText,
});
const fact = z.object({
  code: nullableText, name: nullableText, value: JsonSchema, period: nullableText, sourceUrl: nullableText,
});
const spec = z.object({
  key: nullableText, label: nullableText, value: JsonSchema, unit: nullableText, condition: nullableText,
  sourceUrl: nullableText, sourceUrls: strings,
  verification: z.enum(['verified', 'partial', 'conflict', 'not_disclosed', 'not_applicable', 'pending']),
  normalized: JsonSchema.optional(),
});
const lifecycleEvidence = z.object({
  sourceUrl: z.string(), observedAt: nullableText, quote: nullableText,
});
const participant = z.object({ companyId: nullableText, companyName: nullableText, booth: nullableText });
const market = z.object({
  id: SourceIdSchema, name: nullableText, parentId: nullableText, kind: nullableText,
  description: nullableText, counts: JsonSchema, topCompanies: z.array(JsonSchema),
  taxonomyId: SourceIdSchema.nullish(), taxonomyIds: z.array(SourceIdSchema).optional(),
});

export const ProductProjectionSchema = z.object({
  id: SourceIdSchema, model: nullableText, name: nullableText, companyId: nullableText, companyName: nullableText,
  familyId: nullableText, familyName: nullableText, productLine: nullableText, aliases: strings,
  role: nullableText, scope: z.enum(['comparable', 'research_kit', 'not_applicable', 'identity_pending']).nullable(),
  statusVerifiedAt: nullableText,
  status: z.enum(['on_sale', 'suspected_discontinued', 'discontinued', 'not_launched', 'unknown']),
  statusEvidence: z.array(lifecycleEvidence).optional(),
  launchEvidence: z.array(lifecycleEvidence).optional(),
  launchedAt: nullableText, officialUrl: nullableText, imageUrl: nullableText, specs: z.array(spec),
  firstSeenAt: nullableText,
});
export const ProductPolicyModeSchema = z.enum(['internal', 'verified_only']);
export type ProductPolicyMode = z.infer<typeof ProductPolicyModeSchema>;

export const ENTITY_SCHEMAS = {
  news: z.object({
    id: SourceIdSchema, title: nullableText, summary: nullableText, category: nullableText,
    companies: z.array(JsonSchema), sourceName: nullableText, url: nullableText, siteUrl: nullableText,
    publishedAt: nullableText, sourceChannel: nullableText.optional(), sourceType: nullableText.optional(),
    insight: nullableText.optional(), aiInsight: nullableText.optional(), oneLineInsight: nullableText.optional(), takeaway: nullableText.optional(),
    sourceLogoUrl: nullableText.optional(), logoUrl: nullableText.optional(), brandLogoUrl: nullableText.optional(),
    thumbnailUrl: nullableText.optional(), coverUrl: nullableText.optional(), videoThumbnailUrl: nullableText.optional(), imageUrl: nullableText.optional(),
  }),
  tenders: z.object({
    id: SourceIdSchema, region: z.enum(['domestic', 'overseas']).nullable(), title: nullableText,
    buyer: nullableText, budget: nullableValue, currency: nullableText, deadline: nullableText,
    projectNo: nullableText, status: nullableText, requirement: nullableText, winners: strings,
    lots: z.array(JsonSchema), applications: z.array(JsonSchema), industries: z.array(JsonSchema),
    publishedAt: nullableText, sourceName: nullableText, url: nullableText, contacts: JsonSchema,
    companies: z.array(JsonSchema).optional(), productLines: z.array(JsonSchema).optional(),
    ...{ [relevanceField]: z.boolean().optional() },
  }),
  companies: z.object({
    id: SourceIdSchema, name: nullableText, registeredName: nullableText, shortName: nullableText,
    aliases: strings, region: nullableText, country: nullableText, website: nullableText,
    relation: nullableText, industries: z.array(JsonSchema), markets: z.array(JsonSchema),
    productCount: z.number().int().nonnegative().nullable(), revenue: metric.nullable(),
    headcount: metric.nullable(), facts: z.array(fact), logoUrl: nullableText.optional(), brandLogoUrl: nullableText.optional(),
  }),
  products: ProductProjectionSchema,
  industries: market,
  applications: market,
  exhibitions: z.object({
    id: SourceIdSchema, nameZh: nullableText, nameEn: nullableText, shortName: nullableText,
    edition: nullableValue, startDate: nullableText, endDate: nullableText, city: nullableText,
    country: nullableText, venue: nullableText, website: nullableText, lines: z.array(JsonSchema),
    industries: z.array(JsonSchema), applications: z.array(JsonSchema), participants: z.array(participant),
  }),
};

export const ListResponseSchema = z.object({
  section: SyncSectionSchema,
  items: z.array(z.unknown()).max(100),
  nextCursor: z.string().max(16384).regex(/^dv1\S+$/).nullable(),
  asOf: TimestampSchema,
  dataLag: z.literal('PT10M'),
});
export const ChangedAtSchema = z.object({ changedAt: TimestampSchema });
export const TombstoneSchema = ChangedAtSchema.extend({
  id: SourceIdSchema, section: SyncSectionSchema, deleted: z.literal(true),
}).strict();

const taxonomyNamed = z.object({ id: SourceIdSchema, name: z.string() });
const taxonomyCategory = taxonomyNamed.extend({ parentId: SourceIdSchema.nullable() });
const taxonomyOrdered = taxonomyNamed.extend({
  description: nullableText, order: z.number().int(), status: nullableText,
});
export const TaxonomySnapshotSchema = z.object({
  productLines: z.array(taxonomyOrdered),
  productFamilies: z.array(taxonomyOrdered.extend({
    productLineId: SourceIdSchema.nullable(), mergedInto: SourceIdSchema.optional(),
  })),
  segments: z.array(taxonomyNamed.extend({
    applicationId: SourceIdSchema.nullable(), industryId: SourceIdSchema.nullable(), status: nullableText,
  })),
  industries: z.array(taxonomyCategory),
  applications: z.array(taxonomyCategory),
  asOf: TimestampSchema,
});

export const TAXONOMY_GROUPS = ['productLines', 'productFamilies', 'segments', 'industries', 'applications'] as const;
export type TaxonomyGroup = typeof TAXONOMY_GROUPS[number];
