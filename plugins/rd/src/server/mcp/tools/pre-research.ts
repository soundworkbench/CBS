import { z } from 'zod/v4';
import { documentMeta, filters, getDocument, listDocuments, overview } from '../../pre-research/queries';
import { key, records, upsertRecord } from '../../pre-research/records';
import { readTool, writeTool } from './domain-tool';

const recordInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('topic'), record: records.topic }),
  z.strictObject({ kind: z.literal('document'), record: records.document }),
  z.strictObject({ kind: z.literal('review'), record: records.review }),
  z.strictObject({ kind: z.literal('patent'), record: records.patent }),
]);

export const preResearchTools = [
  readTool({
    name: 'rd_pre_research_list_topics', description: '查询本人负责的技术预研课题、评审与专利概况。',
    targetEntity: 'rd_pre_research_topics',
  }, z.strictObject({}), overview),
  readTool({
    name: 'rd_pre_research_list_documents', description: '按课题、分类、格式和关键词查询预研文档。',
    targetEntity: 'rd_pre_research_documents',
  }, filters, listDocuments),
  readTool({
    name: 'rd_pre_research_get_document', description: '按文档编号读取预研文档元数据、预览和所属课题。',
    targetEntity: 'rd_pre_research_documents',
  }, z.strictObject({ docKey: key }), async (db, { docKey }) => documentMeta(db, await getDocument(db, docKey))),
  writeTool({
    name: 'rd_pre_research_upsert_record', description: '按唯一编号写入预研课题、文档、评审或专利，可带 expected_updated_at 校验版本。',
    targetEntity: 'rd_pre_research', invalidateNamespaces: [],
  }, recordInput, (db, { kind, record }, auth, tx) => upsertRecord(db, kind, record, tx)),
].map(tool => ({ ...tool, ownerOnly: true }));
