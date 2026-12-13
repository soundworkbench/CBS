import { describe, expect, it } from 'vitest';
import {
  CONVERSION_TABLE, INSIGHTS_COLLECTIONS, MIRROR_TABLE_BY_SECTION, READONLY_COLLECTION_NAMES, SEARCH_COLUMNS_BY_TABLE, WATERMARK_TABLE,
} from '../src/server/collections';

describe('NocoBase Collections', () => {
  it('registers only the eight protected and four staff-owned collections', () => {
    expect(INSIGHTS_COLLECTIONS).toHaveLength(12);
    expect([...READONLY_COLLECTION_NAMES].sort()).toEqual([
      'ins_news_items', 'ins_tenders', 'ins_companies', 'ins_products',
      'ins_taxonomy_nodes', 'ins_markets', 'ins_exhibitions', WATERMARK_TABLE,
    ].sort());
    const writable = INSIGHTS_COLLECTIONS.filter((collection) => !collection.readOnly);
    expect(writable.map((collection) => collection.name)).toEqual([
      'ins_user_follows', 'ins_triage_records', CONVERSION_TABLE, 'ins_digest_editions',
    ]);
    for (const collection of writable) {
      expect(collection.fields).toContainEqual(expect.objectContaining({ name: 'user_id', type: 'bigInt', allowNull: false }));
    }
    expect(JSON.stringify(INSIGHTS_COLLECTIONS)).not.toMatch(/people|(?:open|union)_id/);
  });

  it('defines explicit fields and valid idempotency keys for every collection', () => {
    const shared = ['section', 'source_id', 'deleted', 'content_hash', 'changed_at', 'payload_json'];
    const expected = {
      ins_news_items: ['section', 'source_id'],
      ins_tenders: ['section', 'source_id'],
      ins_companies: ['section', 'source_id'],
      ins_products: ['section', 'source_id'],
      ins_taxonomy_nodes: ['section', 'node_type', 'source_id'],
      ins_markets: ['section', 'source_id'],
      ins_exhibitions: ['section', 'source_id'],
      ins_sync_watermarks: ['section'],
      ins_user_follows: ['user_id', 'source_urn'],
      ins_triage_records: ['user_id', 'source_urn'],
      ins_ontology_conversions: ['idempotency_key'],
      ins_digest_editions: ['edition_key'],
    };
    expect(new Set(INSIGHTS_COLLECTIONS.map(({ name }) => name)).size).toBe(12);
    expect(MIRROR_TABLE_BY_SECTION.industries).toBe(MIRROR_TABLE_BY_SECTION.applications);
    for (const collection of INSIGHTS_COLLECTIONS) {
      const names = collection.fields.map((field) => field.name);
      expect(collection.tableName).toBe(collection.name);
      expect(collection.autoGenId).toBe(true);
      expect(new Set(names).size).toBe(names.length);
      expect(collection.indexes).toContainEqual({ unique: true, fields: expected[collection.name as keyof typeof expected] });
      for (const index of collection.indexes) {
        expect([...names, 'id']).toEqual(expect.arrayContaining(index.fields));
      }
      if (collection.readOnly && collection.name !== WATERMARK_TABLE) expect(names).toEqual(expect.arrayContaining(shared));
    }
    const taxonomy = INSIGHTS_COLLECTIONS.find((collection) => collection.name === 'ins_taxonomy_nodes');
    expect(taxonomy?.fields.map(({ name }) => name)).toEqual(expect.arrayContaining(['node_type', 'snapshot_position']));
    const digests = INSIGHTS_COLLECTIONS.find((collection) => collection.name === 'ins_digest_editions');
    expect(digests?.fields.filter((field) => field.allowNull).map(({ name, type }) => [name, type])).toEqual(expect.arrayContaining([
      ['kind', 'string'], ['period_label', 'string'], ['issue_no', 'integer'], ['highlights_json', 'json'], ['sections_json', 'json'],
      ['item_count', 'integer'], ['source_count', 'integer'], ['read_minutes', 'integer'], ['origin', 'string'],
    ]));
  });

  it('keeps search projections within each mirror table schema', () => {
    for (const [name, columns] of Object.entries(SEARCH_COLUMNS_BY_TABLE)) {
      const collection = INSIGHTS_COLLECTIONS.find((item) => item.name === name);
      expect(collection).toBeDefined();
      const schema = new Set(['id', ...collection!.fields.map((field) => field.name)]);
      expect(columns.every((column) => schema.has(column))).toBe(true);
      if (name === 'ins_news_items' || name === 'ins_tenders') expect(columns).toContain('published_at');
      else expect(columns).not.toContain('published_at');
    }
  });
});
