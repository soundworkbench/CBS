import { newsCatalogFields, newsReaderFields, productCatalogFields } from '../company-mirror';
import { MIRROR_TABLE_BY_SECTION, WATERMARK_TABLE } from '../collections';
import { digestIndexFields } from '../digest-index';
import { ProductPolicyModeSchema, type SyncSection } from './contracts';
import { SYNC_BATCH_SIZE, SyncError, type MirrorRow, type MirrorState, type SyncStorage, type SyncTransaction, type Watermark } from './sync-engine';
import { managedMirrorWrite } from './write-boundary';

export interface DbTransaction {
  id?: string;
  connection?: unknown;
  LOCK: { UPDATE: string };
}
interface ModelInstance<T> {
  get(options: { plain: true }): T;
  update(values: Partial<T>, options: { transaction: DbTransaction }): Promise<unknown>;
}
export interface NativeModel<T> {
  findOne(options: { where: Record<string, unknown>; transaction?: DbTransaction; lock?: string }): Promise<ModelInstance<T> | null>;
  findAll(options: {
    where: Record<string | symbol, unknown>; transaction: DbTransaction; raw: true;
    attributes?: string[]; limit?: number; order?: string[][]; lock?: string;
  }): Promise<T[]>;
  update(values: Partial<T>, options: { where: Record<string, unknown>; transaction: DbTransaction }): Promise<unknown>;
  bulkCreate(values: T[], options: {
    transaction: DbTransaction; conflictAttributes: string[]; updateOnDuplicate: string[];
    hooks: true; validate: true; returning: false;
  }): Promise<unknown>;
  create(values: T, options: { transaction: DbTransaction }): Promise<unknown>;
}
interface StoredMirrorRow {
  id?: number | string;
  published_at?: Date | null;
  company_ref_keys?: string | null;
  company_id?: string | null;
  company_name_key?: string | null;
  reader_visible?: boolean | null;
  reader_category?: string | null;
  reader_search?: string | null;
  digest_eligible?: boolean | null;
  digest_deadline?: Date | null;
  section: SyncSection;
  source_id: string;
  node_type?: string;
  snapshot_position?: number | null;
  content_hash: MirrorRow['contentHash'];
  changed_at: MirrorRow['changedAt'];
  deleted: boolean;
  image_proxy_url?: string | null;
  payload_json: MirrorRow['payload'];
}
interface StoredWatermark {
  section: SyncSection;
  as_of: string;
  last_successful_at: Date;
  revision: number;
  policy_mode: Watermark['policyMode'];
}
export interface NativeDatabase {
  getRepository?(name: 'rolesUsers'): {
    find(options: { filter: { userId: string }; fields: string[]; raw: true }): Promise<{ roleName: string }[]>;
  } | undefined;
  getCollection(name: string): { model: unknown };
  sequelize: {
    connectionManager?: { pool?: { available: number; size: number; maxSize: number } };
    getDialect(): string;
    literal(sql: string): unknown;
    escape?(value: string): string;
    query?(sql: string, options: { transaction: DbTransaction } | { type: 'SELECT'; bind: string[] }): Promise<unknown>;
    transaction<T>(handler: (transaction: DbTransaction) => Promise<T>): Promise<T>;
  };
}

export class NativeSyncStorage implements SyncStorage {
  constructor(private readonly db: NativeDatabase) {}

  private model<T>(name: string): NativeModel<T> {
    return this.db.getCollection(name).model as NativeModel<T>;
  }

  async readWatermark(section: SyncSection): Promise<Watermark | null> {
    const model = this.model<StoredWatermark>(WATERMARK_TABLE);
    const row = (await model.findOne({ where: { section } }))?.get({ plain: true });
    if (!row) return null;
    return {
      asOf: row.as_of, lastSuccessfulAt: row.last_successful_at.toISOString(), revision: row.revision,
      policyMode: ProductPolicyModeSchema.safeParse(row.policy_mode).data ?? null,
    };
  }

  async backfillCompanyCatalog() {
    const rowsPerBatch = 250;
    for (const [section, missing, fields] of [
      ['news', { [Symbol.for('or')]: [{ company_ref_keys: null }, { reader_visible: null }, { digest_eligible: null }] },
        (row: StoredMirrorRow) => ({
          ...(row.company_ref_keys == null && newsCatalogFields(row.payload_json ?? {})),
          ...(row.reader_visible == null && newsReaderFields(row.payload_json, row.source_id)),
          ...digestIndexFields('news', row.payload_json, row.source_id),
        })],
      ['tenders', { digest_eligible: null }, (row: StoredMirrorRow) => digestIndexFields('tenders', row.payload_json, row.source_id)],
      ['products', { company_name_key: null }, (row: StoredMirrorRow) => productCatalogFields(row.payload_json ?? {})],
    ] as const) {
      const model = this.model<StoredMirrorRow>(MIRROR_TABLE_BY_SECTION[section]);
      let last: StoredMirrorRow['id'];
      for (;;) {
        const rows = await this.db.sequelize.transaction(async (transaction) => {
          const batch = await model.findAll({
            where: { section, deleted: false, ...missing, ...(last === undefined ? {} : { id: { [Symbol.for('gt')]: last } }) },
            raw: true, limit: rowsPerBatch, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE,
          });
          for (const row of batch) {
            await managedMirrorWrite(model, transaction, () =>
              model.update(fields(row), { where: { id: row.id }, transaction }));
          }
          return batch;
        });
        if (rows.length < rowsPerBatch) break;
        last = rows.at(-1)?.id;
      }
    }
  }

  async transaction<T>(callback: (transaction: SyncTransaction) => Promise<T>): Promise<T> {
    return this.db.sequelize.transaction(async (transaction) => callback({
      writeWatermark: async (section, previousRevision, watermark) => {
        const model = this.model<StoredWatermark>(WATERMARK_TABLE);
        const existing = await model.findOne({
          where: { section }, transaction, lock: transaction.LOCK.UPDATE,
        });
        if ((existing?.get({ plain: true }).revision ?? null) !== previousRevision) {
          throw new SyncError('sync_stale_round');
        }
        const values = {
          section, as_of: watermark.asOf, last_successful_at: new Date(watermark.lastSuccessfulAt),
          revision: watermark.revision, policy_mode: watermark.policyMode,
        };
        if (existing) {
          await managedMirrorWrite(model, transaction, () => existing.update(values, { transaction }));
        } else {
          await managedMirrorWrite(model, transaction, () => model.create(values, { transaction }));
        }
      },
      readRows: (section, sourceIds) => this.readRows(transaction, section, sourceIds),
      writeRows: async (rows) => {
        if (!rows.length) return;
        const { section } = rows[0];
        if (rows.some(row => row.section !== section)) throw new SyncError('sync_storage_error');
        const model = this.model<StoredMirrorRow>(MIRROR_TABLE_BY_SECTION[section]);
        const conflictAttributes = section === 'taxonomy' ? ['section', 'node_type', 'source_id'] : ['section', 'source_id'];
        const values = rows.map(storedValues);
        // Every row in a section projects the same columns, including nulls for tombstones.
        const updateOnDuplicate = Object.keys(values[0]).filter(field => !conflictAttributes.includes(field));
        await managedMirrorWrite(model, transaction, () => model.bulkCreate(values, {
          transaction, conflictAttributes, updateOnDuplicate, hooks: true, validate: true, returning: false,
        }));
      },
    }));
  }

  private async *readRows(
    transaction: DbTransaction, section: SyncSection, sourceIds: readonly string[] | null,
  ): AsyncGenerator<MirrorState[]> {
    const model = this.model<StoredMirrorRow>(MIRROR_TABLE_BY_SECTION[section]);
    const attributes = ['source_id', 'content_hash', 'deleted'];
    if (section === 'taxonomy') attributes.push('node_type', 'snapshot_position');
    const options = { attributes, transaction, raw: true as const };
    if (sourceIds !== null) {
      for (let i = 0; i < sourceIds.length; i += SYNC_BATCH_SIZE) {
        const ids = sourceIds.slice(i, i + SYNC_BATCH_SIZE);
        const batch = await model.findAll({ ...options, where: { section, source_id: { [Symbol.for('in')]: ids } } });
        yield batch.map(mirrorState);
      }
      return;
    }

    let last: StoredMirrorRow['id'];
    for (;;) {
      const batch = await model.findAll({
        ...options, attributes: ['id', ...attributes], limit: SYNC_BATCH_SIZE, order: [['id', 'ASC']],
        where: { section, ...(last === undefined ? {} : { id: { [Symbol.for('gt')]: last } }) },
      });
      yield batch.map(mirrorState);
      if (batch.length < SYNC_BATCH_SIZE) return;
      last = batch.at(-1)?.id;
      if (last == null) throw new SyncError('sync_storage_error');
    }
  }
}

function mirrorState(row: StoredMirrorRow): MirrorState {
  return {
    sourceId: row.source_id, nodeType: row.node_type ?? '', snapshotPosition: row.snapshot_position ?? null,
    contentHash: row.content_hash, deleted: row.deleted,
  };
}

function storedValues(row: MirrorRow): StoredMirrorRow {
  const { section, payload, sourceId } = row;
  return {
    section, source_id: sourceId, content_hash: row.contentHash, changed_at: row.changedAt,
    deleted: row.deleted, payload_json: payload,
    ...(section === 'news' && { ...newsCatalogFields(payload), ...newsReaderFields(payload, sourceId) }),
    ...((section === 'news' || section === 'tenders') && digestIndexFields(section, payload, sourceId)),
    ...(section === 'products' && {
      ...productCatalogFields(payload), image_proxy_url: typeof payload?.imageUrl === 'string' ? payload.imageUrl : null,
    }),
    ...(section === 'taxonomy' && { node_type: row.nodeType, snapshot_position: row.snapshotPosition }),
  };
}
