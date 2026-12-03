/** 全文索引写入单一入口：所有知识库表的新增/更新/删除都必须同步 kb_fts。 */
import db from '../db';

export function upsertFts(sourceType: string, sourceId: string, title: string, content: string | null): void {
  db.prepare('DELETE FROM kb_fts WHERE source_type = ? AND source_id = ?').run(sourceType, sourceId);
  db.prepare('INSERT INTO kb_fts(source_type, source_id, title, content) VALUES (?, ?, ?, ?)')
    .run(sourceType, sourceId, title || '', content || '');
}

export function removeFts(sourceType: string, sourceId: string): void {
  db.prepare('DELETE FROM kb_fts WHERE source_type = ? AND source_id = ?').run(sourceType, sourceId);
}
