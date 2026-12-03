import { useState, useCallback, useRef } from 'react';
import { api } from '../utils/api';
import { useAppStore } from '../stores/appStore';
import type { AnalysisResult } from '../types';
import { activeUsableModel } from '../utils/model';

export function useAnalysis() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [progress, setProgress] = useState(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const analyze = useCallback(async (file: File, scene: string, userParams: Record<string, unknown>, kbRefs?: Array<{ id: string; type: string; title: string }>) => {
    setLoading(true);
    setError(null);
    setResult(null);
    setProgress(0);

    // 获取当前状态（避免闭包问题）
    const state = useAppStore.getState();
    const { settings, policyDocs, localKnowledges, workDatas, currentUser } = state;
    const updateTask = state.updateTask;
    const setHomeUIState = state.setHomeUIState;
    const addTask = state.addTask;

    // 获取当前启用的模型配置
    const activeModel = activeUsableModel(settings);

    try {
      const uploadRes = await api.uploadFile(file, scene);
      const { taskId, filePath: fp, absolutePath } = uploadRes;

      // 添加任务到 store（包含 filePath）
      addTask({
        id: taskId,
        taskType: 'policy',
        fileName: file.name,
        scene,
        filePath: fp,
        status: 'uploading',
        progress: 10,
        createdAt: new Date().toLocaleString('zh-CN'),
        createdBy: currentUser?.name || '',
      });

      setProgress(15);

      // 构建完整参数
      // @知识库勾选必须真实生效：优先取显式第 4 参，其次取 userParams.kbRefs，
      // 修复前 `kbRefs || []` 覆盖了 userParams 里的勾选，导致选择入口无效。
      const effectiveKbRefs = kbRefs ?? (userParams.kbRefs as Array<{ id: string; type: string; title: string }> | undefined) ?? [];
      const fullParams: Record<string, unknown> = {
        ...userParams,
        apiKey: activeModel?.apiKey || '',
        apiEndpoint: activeModel?.apiEndpoint || '',
        model: activeModel?.model || '',
        kbRefs: effectiveKbRefs,
        // 让后端 TF-IDF 按本次文件/附加要求筛选知识，而不是全量塞前 N 条
        semanticQuery: `${file.name} ${String(userParams.extraPrompt || '')}`.trim().slice(0, 200),
        policyDocs: policyDocs.map((p) => ({
          id: p.id,
          title: p.title,
          category: p.category,
          level: p.level,
          source: p.source,
          tags: p.tags,
          content: (p as { content?: string }).content || '',
        })),
        localKnowledges: localKnowledges.map((k) => ({
          id: k.id,
          title: k.title,
          category: k.category,
          content: k.content,
          source: k.source,
        })),
        workDatas: workDatas.map((d) => ({
          id: d.id,
          year: d.year,
          category: d.category,
          indicator: d.indicator,
          value: d.value,
          unit: d.unit,
          region: d.region,
        })),
      };

      await api.analyze(taskId, fullParams);
      setProgress(30);

      // 轮询状态
      const poll = setInterval(async () => {
        try {
          const status = await api.getTaskStatus(taskId);
          setProgress(status.progress);

          if (status.status === 'completed' && status.result) {
            clearInterval(poll);
            pollRef.current = null;
            if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
            const resultData = typeof status.result === 'string' ? JSON.parse(status.result) : status.result;
            if (absolutePath) resultData.absolutePath = absolutePath;
            setResult(resultData as AnalysisResult);
            setHomeUIState({ result: resultData });
            setLoading(false);
            updateTask(taskId, { status: 'completed', progress: 100, result: resultData });
          } else if (status.status === 'error') {
            clearInterval(poll);
            pollRef.current = null;
            if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
            setError((status as { error?: string }).error || '分析过程中出现错误');
            setLoading(false);
            updateTask(taskId, { status: 'error' });
          }
        } catch {
          clearInterval(poll);
          pollRef.current = null;
          if (timeoutRef.current) { clearTimeout(timeoutRef.current); timeoutRef.current = null; }
          setError('获取分析状态失败');
          setLoading(false);
        }
      }, 2000);
      pollRef.current = poll;

      // 10分钟超时（使用 ref 避免闭包问题）
      timeoutRef.current = setTimeout(() => {
        if (pollRef.current) {
          clearInterval(pollRef.current);
          pollRef.current = null;
          setError('分析超时，请重试');
          setLoading(false);
          updateTask(taskId, { status: 'error' });
        }
      }, 600000);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误');
      setLoading(false);
    }
  }, []);

  const reset = useCallback(() => {
    setLoading(false);
    setError(null);
    setResult(null);
    setProgress(0);
    useAppStore.getState().setHomeUIState({ result: null, showResult: false });
  }, []);

  return { analyze, loading, error, result, progress, reset, setResult };
}
