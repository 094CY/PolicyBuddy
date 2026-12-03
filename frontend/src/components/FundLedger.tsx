/**
 * 资金流向台账组件
 * 支持录入资金记录、AI合规检测
 */
import { useState, useEffect, useCallback } from 'react';
import { api } from '../utils/api';
import { useAppStore } from '../stores/appStore';
import { isModelReady, activeUsableModel } from '../utils/model';
import {
  DollarSign, Plus, Trash2, AlertTriangle, CheckCircle2,
  Zap, BarChart3, X, FileText,
} from 'lucide-react';
import Button from './ui/Button';

interface FundRecord {
  id: string;
  year: number;
  batch?: string;
  source: string;
  purpose: string;
  budgetAmount: number;
  allocatedAmount: number;
  usedAmount: number;
  balanceAmount: number;
  actualUsage?: string;
  complianceStatus: 'pending' | 'compliant' | 'partial' | 'violation';
  complianceIssues?: string;
  policyBasis?: string;
  region?: string;
  department?: string;
  note?: string;
  createdAt: string;
}

interface FundStats {
  total: number;
  used: number;
  balance: number;
  usageRate: number;
  violations: number;
  partial: number;
  compliant: number;
  total_count: number;
  compliance_rate: number;
}

const statusConfig = {
  pending: { label: '待检测', color: 'text-[var(--pc-text-subtle)]', bg: 'bg-[var(--pc-item)]' },
  compliant: { label: '合规', color: 'text-[var(--pc-text-primary)]', bg: 'bg-[var(--pc-accent-soft)]' },
  partial: { label: '部分合规', color: 'text-amber-500', bg: 'bg-amber-500/10' },
  violation: { label: '违规', color: 'text-red-500', bg: 'bg-red-500/10' },
};

const emptyForm = {
  year: new Date().getFullYear(),
  batch: '',
  source: '',
  purpose: '',
  budgetAmount: '',
  allocatedAmount: '',
  usedAmount: '',
  actualUsage: '',
  policyBasis: '',
  region: '',
  department: '',
  note: '',
};

export default function FundLedger() {
  const { settings } = useAppStore();
  const activeModel = activeUsableModel(settings);

  const [records, setRecords] = useState<FundRecord[]>([]);
  const [stats, setStats] = useState<FundStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [checkResult, setCheckResult] = useState<{ id: string; result: Record<string, unknown> } | null>(null);
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      const [rows, s] = await Promise.all([
        api.getFundRecords() as Promise<FundRecord[]>,
        api.getFundStats(),
      ]);
      setRecords(rows);
      setStats(s);
      setLoadError('');
    } catch (e) {
      setLoadError('资金台账加载失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async () => {
    if (!form.source || !form.purpose || !form.budgetAmount) {
      setFormError('请填写资金来源、用途和预算金额');
      return;
    }
    setFormError('');
    setLoading(true);
    try {
      await api.createFundRecord({
        ...form,
        year: Number(form.year),
        budgetAmount: Number(form.budgetAmount),
        allocatedAmount: Number(form.allocatedAmount) || 0,
        usedAmount: Number(form.usedAmount) || 0,
      });
      setShowForm(false);
      setForm(emptyForm);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '添加失败');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确认删除此条资金记录？')) return;
    try {
      await api.deleteFundRecord(id);
      setRecords((prev) => prev.filter((r) => r.id !== id));
      setStats(await api.getFundStats());
      setLoadError('');
    } catch (e) {
      setLoadError('删除失败：' + (e instanceof Error ? e.message : String(e)));
    }
  };

  const handleCheck = async (id: string) => {
    // 统一口径：本地端点模型无需 apiKey 也可执行语义合规检测
    if (!activeModel || !isModelReady(activeModel)) { setLoadError('请先在设置中接入一个可用模型（云端需 API Key，本地模型需端点与模型名）'); return; }
    setLoadError('');
    setCheckingId(id);
    setCheckResult(null);
    try {
      const resp = await api.checkFundCompliance(id, {
        apiKey: activeModel.apiKey,
        apiEndpoint: activeModel.apiEndpoint,
        model: activeModel.model,
      });
      setCheckResult({ id, result: resp.result as Record<string, unknown> });
      await load();
    } catch (e) {
      alert(`检测失败：${e instanceof Error ? e.message : e}`);
    } finally {
      setCheckingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {loadError && (
        <div className="px-3 py-2 rounded-lg bg-[var(--pc-danger-soft)] text-[12px] text-[var(--pc-danger)]">{loadError}</div>
      )}
      {/* 统计卡片 */}
      {stats && stats.total_count > 0 && (
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: '预算总额', value: `${(stats.total / 10000).toFixed(1)}万`, icon: DollarSign, color: 'text-sky-500' },
            { label: '已用金额', value: `${(stats.used / 10000).toFixed(1)}万`, sub: `使用率 ${stats.usageRate}%`, icon: BarChart3, color: 'text-amber-500' },
            { label: '结余金额', value: `${(stats.balance / 10000).toFixed(1)}万`, icon: DollarSign, color: 'text-[var(--pc-text-primary)]' },
            { label: '合规率', value: `${stats.compliance_rate}%`, sub: `${stats.violations}项违规`, icon: CheckCircle2, color: stats.violations > 0 ? 'text-red-500' : 'text-[var(--pc-text-primary)]' },
          ].map((s) => (
            <div key={s.label} className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl p-3">
              <div className="flex items-center gap-1.5 mb-1">
                <s.icon className={`w-3.5 h-3.5 ${s.color}`} />
                <span className="text-[11px] text-[var(--pc-text-subtle)]">{s.label}</span>
              </div>
              <p className={`text-[18px] font-bold ${s.color}`}>{s.value}</p>
              {s.sub && <p className="text-[10px] text-[var(--pc-text-subtle)] mt-0.5">{s.sub}</p>}
            </div>
          ))}
        </div>
      )}

      {/* 操作栏 */}
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-[var(--pc-text-subtle)]">共 {records.length} 条资金记录</span>
        <Button size="sm" onClick={() => { setShowForm(true); setFormError(''); }}>
          <Plus className="w-3.5 h-3.5" />
          新增记录
        </Button>
      </div>

      {/* 新增表单 */}
      {showForm && (
        <div className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">新增资金台账</span>
            <button onClick={() => setShowForm(false)} className="p-1 rounded hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)]">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { key: 'year', label: '年度', type: 'number', placeholder: '2024' },
              { key: 'batch', label: '批次', type: 'text', placeholder: '如：第一批' },
              { key: 'region', label: '地区', type: 'text', placeholder: '如：某县' },
            ].map(({ key, label, type, placeholder }) => (
              <div key={key}>
                <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">{label}</label>
                <input type={type} placeholder={placeholder} value={(form as Record<string, string | number>)[key] as string} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">资金来源 *</label>
              <input placeholder="如：省财政厅涉农专项资金" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}
                className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]" />
            </div>
            <div>
              <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">资金用途 *</label>
              <input placeholder="如：人居环境整治项目补贴" value={form.purpose} onChange={(e) => setForm((f) => ({ ...f, purpose: e.target.value }))}
                className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[
              { key: 'budgetAmount', label: '预算金额（元）*', placeholder: '1000000' },
              { key: 'allocatedAmount', label: '拨付金额（元）', placeholder: '980000' },
              { key: 'usedAmount', label: '已用金额（元）', placeholder: '750000' },
            ].map(({ key, label, placeholder }) => (
              <div key={key}>
                <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">{label}</label>
                <input type="number" placeholder={placeholder} value={(form as Record<string, string | number>)[key] as string} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]" />
              </div>
            ))}
          </div>
          <div>
            <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">实际使用情况说明</label>
            <textarea placeholder="请描述资金实际使用情况（用于AI合规检测时提供上下文）" value={form.actualUsage} onChange={(e) => setForm((f) => ({ ...f, actualUsage: e.target.value }))} rows={2}
              className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)] resize-none" />
          </div>
          <div>
            <label className="text-[11px] text-[var(--pc-text-subtle)] mb-0.5 block">政策依据</label>
            <input placeholder="如：《省财政厅农业专项资金管理办法》第五条" value={form.policyBasis} onChange={(e) => setForm((f) => ({ ...f, policyBasis: e.target.value }))}
              className="w-full px-2 py-1.5 bg-[var(--pc-item)] border border-[var(--pc-border)] rounded text-[12px] text-[var(--pc-text-primary)] placeholder:text-[var(--pc-text-subtle)] focus:outline-none focus:border-[var(--pc-accent)]" />
          </div>
          {formError && <p className="text-[11px] text-red-500 flex items-center gap-1"><AlertTriangle className="w-3 h-3" />{formError}</p>}
          <div className="flex gap-2 justify-end">
            <Button size="sm" variant="secondary" onClick={() => setShowForm(false)}>取消</Button>
            <Button size="sm" disabled={loading} loading={loading} onClick={handleAdd}>保存记录</Button>
          </div>
        </div>
      )}

      {/* AI检测结果弹窗 */}
      {checkResult && (
        <div className="bg-[var(--pc-card)] border border-[var(--pc-accent)]/20 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-[var(--pc-accent)]" />
              <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">AI 合规检测结果</span>
              <span className={`text-[11px] px-2 py-0.5 rounded-full ${statusConfig[(checkResult.result.complianceStatus as keyof typeof statusConfig) || 'pending'].bg} ${statusConfig[(checkResult.result.complianceStatus as keyof typeof statusConfig) || 'pending'].color}`}>
                {statusConfig[(checkResult.result.complianceStatus as keyof typeof statusConfig) || 'pending'].label}
              </span>
            </div>
            <button onClick={() => setCheckResult(null)} className="p-1 rounded hover:bg-[var(--pc-hover)] text-[var(--pc-text-subtle)]">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[12px] text-[var(--pc-text-primary)] leading-relaxed">{checkResult.result.summary as string}</p>
          {Array.isArray(checkResult.result.issues) && (checkResult.result.issues as Record<string, string>[]).length > 0 && (
            <div className="space-y-1.5">
              {(checkResult.result.issues as Record<string, string>[]).map((issue, i) => (
                <div key={i} className={`px-3 py-2 rounded-lg text-[12px] border-l-2 ${issue.severity === 'critical' ? 'border-red-500 bg-red-500/5' : issue.severity === 'warning' ? 'border-amber-500 bg-amber-500/5' : 'border-blue-500 bg-blue-500/5'}`}>
                  <span className="font-medium">[{issue.type}]</span> {issue.description}
                  {issue.policyBasis && <p className="text-[11px] text-[var(--pc-text-subtle)] mt-0.5">依据：{issue.policyBasis}</p>}
                </div>
              ))}
            </div>
          )}
          {Array.isArray(checkResult.result.suggestions) && (
            <div>
              <p className="text-[11px] font-medium text-[var(--pc-text-subtle)] mb-1">整改建议</p>
              <ul className="space-y-1">
                {(checkResult.result.suggestions as string[]).map((s, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-[12px] text-[var(--pc-text-secondary)]">
                    <span className="shrink-0 w-4 h-4 rounded-full bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] text-[10px] flex items-center justify-center font-bold">{i + 1}</span>
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* 记录列表 */}
      {records.length === 0 ? (
        <div className="text-center py-12 text-[var(--pc-text-subtle)]">
          <DollarSign className="w-10 h-10 mx-auto mb-3 opacity-30" />
          <p className="text-sm">暂无资金台账记录</p>
          <p className="text-xs mt-1">点击「新增记录」录入资金拨付和使用情况</p>
        </div>
      ) : (
        <div className="space-y-2">
          {records.map((r) => {
            const sc = statusConfig[r.complianceStatus] || statusConfig.pending;
            const usageRate = r.budgetAmount > 0 ? Math.round((r.usedAmount / r.budgetAmount) * 100) : 0;
            let issues: Record<string, string>[] = [];
            try { if (r.complianceIssues) issues = JSON.parse(r.complianceIssues); } catch { /* skip */ }
            return (
              <div key={r.id} className="bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[13px] font-medium text-[var(--pc-text-primary)]">{r.purpose}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${sc.bg} ${sc.color}`}>{sc.label}</span>
                      <span className="text-[11px] text-[var(--pc-text-subtle)]">{r.year}年{r.batch ? ` · ${r.batch}` : ''}</span>
                    </div>
                    <p className="text-[12px] text-[var(--pc-text-muted)] flex items-center gap-1">
                      <FileText className="w-3 h-3 shrink-0" />
                      {r.source}{r.region ? ` · ${r.region}` : ''}{r.department ? ` · ${r.department}` : ''}
                    </p>
                    <div className="flex items-center gap-4 mt-2">
                      <span className="text-[12px]"><span className="text-[var(--pc-text-subtle)]">预算：</span><span className="text-[var(--pc-text-primary)] font-medium">{r.budgetAmount.toLocaleString()}元</span></span>
                      <span className="text-[12px]"><span className="text-[var(--pc-text-subtle)]">已用：</span><span className="text-amber-500 font-medium">{r.usedAmount.toLocaleString()}元</span></span>
                      <span className="text-[12px]"><span className="text-[var(--pc-text-subtle)]">结余：</span><span className="text-[var(--pc-text-primary)] font-medium">{r.balanceAmount.toLocaleString()}元</span></span>
                      <span className="text-[12px]"><span className="text-[var(--pc-text-subtle)]">使用率：</span><span className={`font-medium ${usageRate > 95 ? 'text-[var(--pc-text-primary)]' : usageRate > 60 ? 'text-amber-500' : 'text-red-500'}`}>{usageRate}%</span></span>
                    </div>
                    {issues.length > 0 && (
                      <div className="mt-2 space-y-0.5">
                        {issues.slice(0, 2).map((issue, i) => (
                          <p key={i} className="text-[11px] text-red-500 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            {issue.description}
                          </p>
                        ))}
                        {issues.length > 2 && <p className="text-[11px] text-[var(--pc-text-subtle)]">还有 {issues.length - 2} 个问题...</p>}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={checkingId === r.id}
                      loading={checkingId === r.id}
                      onClick={() => handleCheck(r.id)}
                      title="AI合规检测"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      {checkingId === r.id ? '检测中' : 'AI检测'}
                    </Button>
                    <button
                      onClick={() => handleDelete(r.id)}
                      className="p-1.5 rounded-md hover:bg-red-500/10 text-[var(--pc-text-subtle)] hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
