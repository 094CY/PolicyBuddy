/**
 * 审计日志：所有关键写操作统一落库到 system_logs，满足政务可追溯要求。
 * 写入失败只记日志、不阻断主流程（审计不应导致业务失败），但错误必须可见。
 */
import { randomUUID } from 'crypto';
import db from '../db';
import { resolveUser } from './session';

export type AuditAction =
  | 'login' | 'logout' | 'change_password'
  | 'user_create' | 'user_status' | 'user_reset_password' | 'user_delete'
  | 'task_delete' | 'task_cleanup' | 'task_retry' | 'task_rename' | 'chat_rename'
  | 'analysis_run' | 'material_generate' | 'chat_session' | 'export_report'
  | 'knowledge_create'
  | 'permission_update' | 'department_create' | 'department_delete' | 'user_role_update';

export interface AuditParams {
  userId?: string;
  userName?: string;
  action: AuditAction;
  detail?: string;
  ip?: string;
  paramsSnapshot?: unknown;
}

export function writeAudit(params: AuditParams): void {
  try {
    db.prepare(
      'INSERT INTO system_logs (id, userId, userName, action, detail, time, params_snapshot, ip, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      `log_${randomUUID()}`,
      params.userId || null,
      params.userName || null,
      params.action,
      params.detail || '',
      new Date().toISOString(),
      params.paramsSnapshot === undefined ? null : JSON.stringify(params.paramsSnapshot).slice(0, 4000),
      params.ip || null,
      'local',
    );
  } catch (e) {
    console.error('[Audit] 审计日志写入失败：', e);
  }
}

/** 从请求中安全提取操作者身份（仅 Authorization 头，不信任 body） */
export function operatorFromReq(req: { headers?: Record<string, unknown> }): { userId: string; userName?: string } | null {
  const auth = req.headers?.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return null;
  const user = resolveUser(auth.slice(7).trim());
  return user ? { userId: user.id } : null;
}
