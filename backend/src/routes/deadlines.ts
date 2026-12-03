/**
 * 时间节点预警路由
 * 支持增删改查 + 从分析结果自动提取 + 统计
 */
import { Router } from 'express';
import db from '../db';
import { v4 as uuidv4 } from 'uuid';

const router = Router();


// ─────────────────────────────────────────────
// CRUD
// ─────────────────────────────────────────────
router.get('/', (_req, res) => {
  const rows = db.prepare(`
    SELECT * FROM deadlines
    ORDER BY dueDate ASC
  `).all();
  res.json(rows);
});

router.post('/', (req, res) => {
  const { title, description, dueDate, category, priority, source, taskId } = req.body;
  if (!title || !dueDate) {
    res.status(400).json({ error: '缺少必要字段' });
    return;
  }
  const id = uuidv4();
  db.prepare(
    'INSERT INTO deadlines (id, title, description, dueDate, category, priority, source, taskId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, title, description || '', dueDate, category || '一般事项', priority || 'normal', source || '', taskId || '');
  res.json({ id });
});

router.put('/:id', (req, res) => {
  const { title, description, dueDate, category, priority, status } = req.body;
  db.prepare(
    'UPDATE deadlines SET title=?, description=?, dueDate=?, category=?, priority=?, status=? WHERE id=?'
  ).run(title, description || '', dueDate, category || '一般事项', priority || 'normal', status || 'pending', req.params.id);
  res.json({ success: true });
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM deadlines WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// ─────────────────────────────────────────────
// 从分析结果批量导入时间节点
// ─────────────────────────────────────────────
router.post('/import-from-task', (req, res) => {
  const { taskId } = req.body as { taskId: string };
  const task = db.prepare('SELECT result, fileName FROM tasks WHERE id = ?').get(taskId) as
    | { result: string; fileName: string } | undefined;
  if (!task?.result) {
    res.status(404).json({ error: '任务不存在或无结果' });
    return;
  }

  let result: any;
  try { result = JSON.parse(task.result); } catch { res.status(400).json({ error: '结果解析失败' }); return; }

  const actionList = result.actionList || [];
  let importedCount = 0;

  for (const action of actionList) {
    if (!action.deadline) continue;
    // 检查是否已导入（同一任务+内容）
    const existing = db.prepare('SELECT id FROM deadlines WHERE taskId = ? AND title = ?').get(taskId, action.content);
    if (existing) continue;

    db.prepare(
      'INSERT INTO deadlines (id, title, description, dueDate, category, priority, source, taskId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      uuidv4(),
      action.content,
      action.responsible || '',
      action.deadline,
      '分析任务',
      action.status === 'urgent' ? 'high' : 'normal',
      task.fileName,
      taskId
    );
    importedCount++;
  }

  res.json({ imported: importedCount });
});

// ─────────────────────────────────────────────
// 预警统计（首页 Dashboard 使用）
// ─────────────────────────────────────────────
router.get('/stats', (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const in7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const in30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const overdue = db.prepare("SELECT COUNT(*) as c FROM deadlines WHERE dueDate < ? AND status = 'pending'").get(today) as { c: number };
  const urgent = db.prepare("SELECT COUNT(*) as c FROM deadlines WHERE dueDate BETWEEN ? AND ? AND status = 'pending'").get(today, in7) as { c: number };
  const upcoming = db.prepare("SELECT COUNT(*) as c FROM deadlines WHERE dueDate BETWEEN ? AND ? AND status = 'pending'").get(today, in30) as { c: number };
  const total = db.prepare("SELECT COUNT(*) as c FROM deadlines WHERE status = 'pending'").get() as { c: number };

  // 最近3条紧急预警
  const urgentList = db.prepare(
    "SELECT * FROM deadlines WHERE dueDate <= ? AND status = 'pending' ORDER BY dueDate ASC LIMIT 3"
  ).all(in7);

  res.json({
    overdue: overdue.c,
    urgent: urgent.c,
    upcoming: upcoming.c,
    total: total.c,
    urgentList,
  });
});


export default router;
