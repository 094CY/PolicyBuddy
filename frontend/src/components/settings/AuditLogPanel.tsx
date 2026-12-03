import { useState, useEffect, useCallback } from 'react';
import { api } from '../../utils/api';
import { Loader2, RefreshCw, Shield, Download } from 'lucide-react';
import Button from '../ui/Button';

interface AuditLog {
  id: string; userId: string | null; userName: string | null; action: string;
  detail: string; time: string; ip: string | null; device: string | null;
}

const ACTION_LABELS: Record<string, string> = {
  login: '登录', logout: '登出', change_password: '修改密码',
  user_create: '新建用户', user_status: '变更用户状态', user_reset_password: '重置密码', user_delete: '删除用户',
  db_backup: '数据备份', db_restore: '数据恢复',
  task_delete: '删除任务', task_cleanup: '清理任务', task_retry: '重新分析',
  task_rename: '重命名任务', chat_rename: '重命名对话',
  analysis_run: '发起政策分析', material_generate: '生成材料', chat_session: '保存对话',
  export_report: '导出报告', knowledge_create: '新增知识',
  permission_update: '权限变更', department_create: '新增部门',
  department_delete: '停用部门', user_role_update: '调整用户角色/部门',
};

/** 操作日志：读取后端 system_logs（补齐「只写不读」的半闭环） */
export default function AuditLogPanel() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const rows = await api.getAuditLogs({ limit: 200 });
      setLogs(rows as AuditLog[]);
    } catch (e) {
      setError('操作日志加载失败：' + (e instanceof Error ? e.message : String(e)));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleExport = async () => {
    setExporting(true); setError('');
    try { await api.exportAuditLogs(); }
    catch (e) { setError('操作日志导出失败：' + (e instanceof Error ? e.message : String(e))); }
    finally { setExporting(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="pc-section-title mb-1">操作日志</div>
          <p className="text-[11.5px] text-[var(--pc-text-muted)]">变更类操作自动留痕，数据来自服务端审计表；页面显示最近 200 条，可导出中文日志</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />刷新
          </Button>
          <Button size="sm" onClick={() => void handleExport()} disabled={exporting}>
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            导出日志
          </Button>
        </div>
      </div>

      {error && <div className="px-4 py-3 rounded-xl bg-[var(--pc-danger-soft)] text-[12px] text-[var(--pc-danger)]">{error}</div>}

      {loading ? (
        <div className="flex items-center justify-center py-12 gap-2 text-[var(--pc-text-subtle)]">
          <Loader2 className="w-4 h-4 animate-spin" /><span className="text-[12px]">正在读取审计日志…</span>
        </div>
      ) : !error && logs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-[var(--pc-text-subtle)]">
          <Shield className="w-8 h-8 mb-2 opacity-30" />
          <p className="text-[12px]">暂无操作日志</p>
          <p className="text-[11px] mt-1">用户与权限变更、任务与分析、材料生成、知识写入等变更类操作将在此留痕</p>
        </div>
      ) : !error ? (
        <div className="bg-[var(--pc-item)] rounded-2xl overflow-hidden">
          <div className="divide-y divide-[var(--pc-border)]/40">
            {logs.map((log) => (
              <div key={log.id} className="flex items-start gap-3 px-4 py-2.5">
                <span className="shrink-0 mt-0.5 text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--pc-card)] border border-[var(--pc-border)] text-[var(--pc-text-primary)]">
                  {ACTION_LABELS[log.action] || log.action}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] text-[var(--pc-text-primary)] truncate">{log.detail || '—'}</p>
                  <p className="text-[10.5px] text-[var(--pc-text-subtle)] mt-0.5">
                    {log.userName || log.userId || '系统'} · {log.device === 'local' ? '本机' : (log.device || '本机')}
                  </p>
                </div>
                <span className="shrink-0 text-[10.5px] text-[var(--pc-text-subtle)] tabular-nums">
                  {new Date(log.time).toLocaleString('zh-CN')}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
