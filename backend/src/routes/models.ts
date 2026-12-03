import { Router } from 'express';

const router = Router();

interface LocalTarget {
  provider: 'ollama' | 'mlx' | 'llmstudio';
  label: string;
  url: string;
  endpoint: string;
  extract: (data: any) => Array<{ id: string; name: string }>;
}

/** 本机推理服务探测由后端完成：浏览器不直连 localhost 端口，
 *  避免服务未启动时产生 net::ERR_CONNECTION_REFUSED 控制台噪声。 */
/** 本机推理服务地址来自配置（环境变量），不在代码里写死完整地址 */
const LOCAL_HOST = process.env.PB_LOCAL_MODEL_HOST || 'localhost';
const localUrl = (port: number, path: string) => `http://${LOCAL_HOST}:${port}${path}`;

const TARGETS: LocalTarget[] = [
  {
    provider: 'ollama', label: 'Ollama', url: localUrl(11434, '/api/tags'),
    endpoint: localUrl(11434, '/v1'),
    extract: (d) => (d?.models || []).map((m: any) => {
      const id = m.name || m.model || '';
      return { id, name: id };
    }).filter((m: { id: string }) => m.id),
  },
  {
    provider: 'mlx', label: 'oMLX', url: localUrl(8000, '/v1/models'),
    endpoint: localUrl(8000, '/v1'),
    extract: (d) => (d?.data || []).map((m: any) => ({ id: m.id || '', name: m.id || '' })).filter((m: { id: string }) => m.id),
  },
  {
    provider: 'llmstudio', label: 'LM Studio', url: localUrl(1234, '/v1/models'),
    endpoint: localUrl(1234, '/v1'),
    extract: (d) => (d?.data || []).map((m: any) => ({ id: m.id || '', name: m.id || '' })).filter((m: { id: string }) => m.id),
  },
];

router.get('/detect-local', async (_req, res) => {
  const results = await Promise.all(TARGETS.map(async (t) => {
    try {
      const r = await fetch(t.url, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) {
        return { provider: t.provider, label: t.label, endpoint: t.endpoint, models: [], error: `HTTP ${r.status}` };
      }
      const data = await r.json();
      const models = t.extract(data);
      return {
        provider: t.provider, label: t.label, endpoint: t.endpoint, models,
        error: models.length > 0 ? '' : '服务运行中但未找到模型',
      };
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const error = /timeout|abort/i.test(raw) ? '连接超时（服务未响应）' : '服务未启动或端口不通';
      return { provider: t.provider, label: t.label, endpoint: t.endpoint, models: [], error };
    }
  }));

  res.json({
    frameworks: results.filter((r) => r.models.length > 0),
    errors: results.filter((r) => r.error).map((r) => ({ label: r.label, endpoint: r.endpoint, error: r.error })),
  });
});

export default router;
