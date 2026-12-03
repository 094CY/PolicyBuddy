/**
 * 操作日志读取：设置页「操作日志」Tab 的数据来源。
 * 审计读取独立成端点，不依赖任何业务模块。
 */
import { Router } from 'express';
import db from '../db';
import { operatorFromReq } from '../utils/audit';

const router = Router();

/** 与设置页一致的中文动作名称 */
const ACTION_LABELS: Record<string, string> = {
  login: '登录', logout: '登出', change_password: '修改密码',
  user_create: '新建用户', user_status: '变更用户状态', user_reset_password: '重置密码', user_delete: '删除用户',
  task_delete: '删除任务', task_cleanup: '清理任务', task_retry: '重新分析',
  task_rename: '重命名任务', chat_rename: '重命名对话',
  analysis_run: '发起政策分析', material_generate: '生成材料', chat_session: '保存对话',
  export_report: '导出报告', knowledge_create: '新增知识',
  permission_update: '权限变更', department_create: '新增部门',
  department_delete: '停用部门', user_role_update: '调整用户角色/部门',
};

router.get('/', (req, res) => {
  const { action, userId, limit } = req.query;
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (action) { conditions.push('action = ?'); params.push(String(action)); }
  if (userId) { conditions.push('userId = ?'); params.push(String(userId)); }
  let sql = 'SELECT id, userId, userName, action, detail, time, ip, device FROM system_logs';
  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY time DESC LIMIT ?';
  params.push(Math.min(500, Math.max(1, parseInt(String(limit || '200'), 10) || 200)));
  res.json(db.prepare(sql).all(...params));
});


/** 导出全部操作日志：UTF-8 BOM + 中文表头 CSV，Excel 直接打开不乱码 */
router.get('/export', (req, res) => {
  // 导出属于审计数据读取，必须带有效身份且该角色的「操作日志」模块非无权限
  const op = operatorFromReq(req);
  const caller = op
    ? db.prepare('SELECT role FROM users WHERE id = ? AND status = ?').get(op.userId, 'active') as { role: string } | undefined
    : undefined;
  if (!op || !caller) { res.status(401).json({ error: '请先登录后再导出操作日志' }); return; }
  if (caller.role !== 'super') {
    const perm = db.prepare('SELECT level FROM role_permissions WHERE role = ? AND module = ?').get(caller.role, 'audit') as { level: string } | undefined;
    if (!perm || perm.level === 'none') { res.status(403).json({ error: '当前角色无权导出操作日志' }); return; }
  }
  const { action, userId } = req.query;
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (action) { conditions.push('action = ?'); params.push(String(action)); }
  if (userId) { conditions.push('userId = ?'); params.push(String(userId)); }
  let sql = 'SELECT id, userId, userName, action, detail, time, ip, device FROM system_logs';
  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY time DESC';
  const rows = db.prepare(sql).all(...params) as Array<{
    userId: string | null; userName: string | null; action: string;
    detail: string; time: string; ip: string | null; device: string | null;
  }>;
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  const lines = [
    ['时间', '操作人', '操作类型', '操作说明', '来源地址', '设备'].map(esc).join(','),
    ...rows.map((r) => [
      new Date(r.time).toLocaleString('zh-CN', { hour12: false }),
      r.userName || r.userId || '系统',
      ACTION_LABELS[r.action] || r.action,
      r.detail || '',
      r.ip || '本机',
      r.device === 'local' ? '本机' : (r.device || '本机'),
    ].map(esc).join(',')),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"');
  res.status(200).send('\uFEFF' + lines.join('\r\n'));
});

export default router;
