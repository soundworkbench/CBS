import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { McpServiceError } from '../mcp/types';
import { runPgSelect } from '../sap-plm-service';
import { invalid, key, projectDocument } from './records';

function requiredKey(value: unknown) {
  const parsed = key.safeParse(value);
  return parsed.success ? parsed.data : invalid();
}

export async function overview(db: Database) {
  const [topics, reviews, patents, [stats]] = await Promise.all([
    runPgSelect(db, 'SELECT * FROM rd_pre_research_topics ORDER BY topic_key'),
    runPgSelect(db, 'SELECT * FROM rd_pre_research_reviews ORDER BY review_key'),
    runPgSelect(db, 'SELECT * FROM rd_pre_research_patents ORDER BY patent_key'),
    runPgSelect(db, `SELECT COUNT(*)::int AS "documentCount", COALESCE(SUM(file_size_bytes),0) AS "totalBytes",
      COUNT(*) FILTER (WHERE is_inline_html)::int AS "htmlCount" FROM rd_pre_research_documents`),
  ]);
  return { topics, reviews, patents, stats: {
    topicCount: topics.length, reviewCount: reviews.length, patentCount: patents.length, ...stats,
    totalBytes: Number(stats.totalBytes),
  } };
}

async function getTopic(db: Database, topicKey: unknown) {
  const [topic] = await runPgSelect(db, 'SELECT * FROM rd_pre_research_topics WHERE topic_key=$1', [requiredKey(topicKey)]);
  if (!topic) throw new McpServiceError('NOT_FOUND', 404, '课题不存在');
  return topic;
}

const listColumns = `doc_key, topic_key, category, title, file_name, file_format, file_size_bytes, sha256,
  summary, is_inline_html, version_tag, status, source_updated_at, created_at, updated_at`;

export async function topicDetail(db: Database, topicKey: unknown) {
  const topic = await getTopic(db, topicKey);
  const bind = [topic.topic_key];
  const [documents, reviews, patents] = await Promise.all([
    runPgSelect(db, `SELECT ${listColumns} FROM rd_pre_research_documents WHERE topic_key=$1 ORDER BY doc_key`, bind),
    runPgSelect(db, 'SELECT * FROM rd_pre_research_reviews WHERE topic_key=$1 ORDER BY review_key', bind),
    runPgSelect(db, 'SELECT * FROM rd_pre_research_patents WHERE topic_key=$1 ORDER BY patent_key', bind),
  ]);
  return { topic, documents, reviews, patents };
}

const filter = z.string().trim().max(512).optional();
export const filters = z.strictObject({ topicKey: filter, category: filter, format: filter, q: filter });

export async function listDocuments(db: Database, input: unknown) {
  const parsed = filters.safeParse(input);
  if (!parsed.success) invalid();
  const { topicKey, category, format, q } = parsed.data;
  const bind: string[] = [];
  const where: string[] = [];
  if (category) where.push(`category=$${bind.push(category)}`);
  if (format) where.push(`lower(file_format)=lower($${bind.push(format)})`);
  if (q) where.push(`strpos(lower(concat_ws(' ',doc_key,title,file_name,summary)),lower($${bind.push(q)}))>0`);
  const from = ' FROM rd_pre_research_documents' + (where.length ? ' WHERE ' + where.join(' AND ') : '');
  const topicFacets = await runPgSelect(db,
    'SELECT topic_key, COUNT(*)::int AS count' + from + ' GROUP BY topic_key ORDER BY topic_key', [...bind]);
  const topic = topicKey ? (where.length ? ' AND ' : ' WHERE ') + 'topic_key=$' + bind.push(topicKey) : '';
  const items = await runPgSelect(db, 'SELECT ' + listColumns + from + topic + ' ORDER BY doc_key', bind);
  return { items, total: items.length, topicFacets };
}

export async function getDocument(db: Database, docKey: unknown) {
  const [doc] = await runPgSelect(db, 'SELECT * FROM rd_pre_research_documents WHERE doc_key=$1', [requiredKey(docKey)]);
  if (!doc) throw new McpServiceError('NOT_FOUND', 404, '文档不存在');
  return doc;
}

export async function documentMeta(db: Database, doc: Record<string, any>) {
  return { document: projectDocument(doc), preview_markdown: doc.preview_markdown, topic: await getTopic(db, doc.topic_key) };
}
