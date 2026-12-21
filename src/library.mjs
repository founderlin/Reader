import { failure } from './responses.mjs';

export const limit = 1_200_000;

export function library(db) {
  const query = (sql, ...values) => db.prepare(sql).bind(...values);
  return {
    async list(owner) {
      return (await query(
        'SELECT id, title, changed, max(revision) AS revision FROM work_versions WHERE owner = ? GROUP BY id ORDER BY changed DESC LIMIT 100',
        owner
      ).all()).results;
    },
    async get(owner, id, revision) {
      const row = revision
        ? await query('SELECT * FROM work_versions WHERE owner = ? AND id = ? AND revision = ?', owner, id, revision).first()
        : await query('SELECT * FROM work_versions WHERE owner = ? AND id = ? ORDER BY revision DESC LIMIT 1', owner, id).first();
      if (!row) throw failure(404, '没有找到这份作品。');
      return { id, revision: row.revision, changed: row.changed, ...JSON.parse(row.snapshot) };
    },
    async history(owner, id) {
      return (await query(
        'SELECT revision, title, changed FROM work_versions WHERE owner = ? AND id = ? ORDER BY revision DESC',
        owner, id
      ).all()).results;
    },
    async save(owner, id, base, snapshot) {
      const { revision: _revision, id: _id, changed: _changed, ...clean } = snapshot;
      const serialized = JSON.stringify(clean);
      if (new TextEncoder().encode(serialized).length > limit) throw failure(413, '作品超出单稿容量，请分篇处理。');
      const now = Date.now();
      const result = await query(
        'INSERT OR IGNORE INTO work_versions (owner,id,revision,title,changed,snapshot) SELECT ?,?,?,?,?,? WHERE COALESCE((SELECT max(revision) FROM work_versions WHERE owner=? AND id=?), 0)=?',
        owner, id, base + 1, String(clean.title || '未命名').slice(0, 180), now, serialized, owner, id, base
      ).run();
      if (!result.meta.changes) throw failure(409, '另一台设备已保存新版。请先查看最新稿。');
      return { ...clean, id, revision: base + 1, changed: now };
    },
    async run(owner, requestId, execute) {
      const old = await query('SELECT status,result,changed FROM run_usage WHERE owner=? AND request_id=?', owner, requestId).first();
      if (old?.status === 'done') return JSON.parse(old.result);
      if (old) throw failure(409, '这次请求已提交。若长时间没有返回，请重新发起当前小批次。');
      const claim = await query('INSERT OR IGNORE INTO run_usage VALUES (?,?,?,?,?)', owner, requestId, 'pending', Date.now(), null).run();
      if (!claim.meta.changes) throw failure(409, '这次请求正在执行。');
      try {
        const result = await execute();
        await query('UPDATE run_usage SET status=?,result=? WHERE owner=? AND request_id=?', 'done', JSON.stringify(result), owner, requestId).run();
        return result;
      } catch (error) {
        await query('DELETE FROM run_usage WHERE owner=? AND request_id=?', owner, requestId).run();
        throw error;
      }
    }
  };
}
