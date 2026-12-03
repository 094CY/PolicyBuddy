import { activeUsableModel } from '../utils/model';
import { useState, useRef, useEffect, useCallback } from 'react';
import WorkbenchModeSwitch from '../components/layout/WorkbenchModeSwitch';
import UnifiedComposer from '../components/composer/UnifiedComposer';
import { useAppStore } from '../stores/appStore';
import { api } from '../utils/api';
import type { ChatSession } from '../types';
import MarkdownContent from '../components/MarkdownContent';
import {
  Bot,
  User,
  Loader2,
  AlertTriangle,
  FileText,
  Database,
} from 'lucide-react';

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  fileName?: string;
}

export default function ChatPage() {
  const {
    settings,
    policyDocs, localKnowledges, workDatas,
    currentUser,
    activeChatSessionId, setActiveChatSessionId,
    setChatSessions,
  } = useAppStore();

  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [selectedKbItems, setSelectedKbItems] = useState<Array<{ id: string; type: 'policy' | 'local' | 'workdata'; title: string }>>([]);

  /* 文件上传 */
  const [uploadedFile, setUploadedFile] = useState<{ name: string; content?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  /* 会话 */
  const [sessionTitle, setSessionTitle] = useState('新对话');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeModel = activeUsableModel(settings);

  /* 加载会话列表 */
  useEffect(() => {
    if (!currentUser.id) return;
    api.getChatSessions(currentUser.id)
      .then((sessions) => {
        setChatSessions(sessions as ChatSession[]);
      })
      .catch((e) => {
        console.warn('[Chat] 会话列表加载失败', e);
        setError('会话列表加载失败，请检查后端服务后重试');
      });
  }, [currentUser.id, setChatSessions]);

  /* 加载活跃会话 */
  useEffect(() => {
    if (!activeChatSessionId) {
      // 清空所有状态，进入干净的新对话页
      setMessages([]);
      setSessionTitle('新对话');
      setInput('');
      setUploadedFile(null);
      setSelectedSkillId(null);
      setSelectedKbItems([]);
      return;
    }
    api.getChatSession(activeChatSessionId)
      .then((session) => {
        const s = session as ChatSession;
        setSessionTitle(s.title);
        setMessages((s.messages || []).map((m, i) => ({
          id: `m_${i}`,
          role: m.role as 'user' | 'assistant',
          content: m.content,
          timestamp: m.timestamp || '',
          fileName: m.fileName,
        })));
      })
      .catch((e) => { console.warn('[Chat] 会话详情加载失败', e); setError('会话内容加载失败，请重新选择会话'); });
  }, [activeChatSessionId]);

  /* 滚动到底部 */
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  /* 文件上传处理 */
  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const textExts = ['.txt', '.md', '.json', '.csv', '.js', '.ts', '.jsx', '.tsx', '.html', '.css', '.xml'];
    const parseExts = ['.pdf', '.doc', '.docx']; // 后端解析提取文本
    const imgExts: string[] = []; // 图片模型尚未接入，不提供不可用的上传入口
    const lowerName = file.name.toLowerCase();

    const isText = textExts.some((ext) => lowerName.endsWith(ext));
    const needParse = parseExts.some((ext) => lowerName.endsWith(ext));
    const isImage = imgExts.some((ext) => lowerName.endsWith(ext));

    if (isText) {
      const reader = new FileReader();
      reader.onload = () => {
        setUploadedFile({ name: file.name, content: reader.result as string });
      };
      reader.readAsText(file);
    } else if (needParse) {
      // 上传文件并调用后端解析接口提取文本
      try {
        const uploadRes = await api.uploadFile(file, 'chat');
        const filePath = (uploadRes as { filePath?: string }).filePath || '';
        if (filePath) {
          const parsed = await api.parseKnowledgeFile(filePath);
          setUploadedFile({ name: file.name, content: parsed.content?.slice(0, 15000) || '' });
        } else {
          setUploadedFile({ name: file.name });
        }
      } catch {
        setError(`文件 ${file.name} 解析失败，请重试`);
      }
    } else if (isImage) {
      // 图片：上传后提示模型分析（模型需支持图片）
      try {
        await api.uploadFile(file, 'chat');
        setUploadedFile({ name: file.name, content: `（图片文件：${file.name}，已上传，如需分析图片内容请告知）` });
      } catch {
        setError(`图片 ${file.name} 上传失败`);
      }
    } else {
      try {
        await api.uploadFile(file, 'chat');
        setUploadedFile({ name: file.name });
      } catch {
        setError(`文件 ${file.name} 上传失败`);
      }
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const handleSend = useCallback(async () => {
    const text = input.trim();
    if ((!text && !uploadedFile) || loading) return;
    const isLocalModel = activeModel?.apiEndpoint && (
      activeModel.apiEndpoint.includes('localhost') || activeModel.apiEndpoint.includes('127.0.0.1')
    );
    if (!activeModel?.apiKey && !isLocalModel) {
      setError('当前模型未配置 API Key，请先到「设置」中配置');
      return;
    }

    let userContent = text;
    if (uploadedFile) {
      if (uploadedFile.content) {
        userContent = text
          ? `${text}\n\n【上传文件：${uploadedFile.name}】\n${uploadedFile.content}`
          : `【上传文件：${uploadedFile.name}】\n${uploadedFile.content}`;
      } else {
        userContent = text
          ? `${text}\n\n（用户上传了文件：${uploadedFile.name}，请结合文件内容回答）`
          : `（用户上传了文件：${uploadedFile.name}，请分析并回答）`;
      }
    }

    const userMsg: ChatMsg = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: userContent,
      timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
      fileName: uploadedFile?.name,
    };

    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setUploadedFile(null);
    setLoading(true);
    setError(null);

    const aiMsgId = `a_${Date.now()}`;
    // 立即插入 streaming 消息占位
    setMessages((prev) => [
      ...prev,
      {
        id: aiMsgId,
        role: 'assistant' as const,
        content: '',
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
        streaming: true,
      } as ChatMsg & { streaming?: boolean },
    ]);

    try {
      const history = newMessages.map((m) => ({ role: m.role, content: m.content }));
      let accumulated = '';

      // 流式接口边生成边展示；失败时降级到非流式并保留错误提示
      await api.chatStream(
        {
          messages: history,
          apiKey: activeModel.apiKey,
          apiEndpoint: activeModel.apiEndpoint,
          model: activeModel.model,
          userId: currentUser.id,
          kbRefs: selectedKbItems.length > 0 ? selectedKbItems : undefined,
          policyDocs: policyDocs.map((p) => ({ id: p.id, title: p.title, category: p.category, level: p.level, source: p.source, tags: p.tags })),
          localKnowledges: localKnowledges.map((k) => ({ id: k.id, title: k.title, category: k.category, content: k.content, source: k.source })),
          workDatas: workDatas.map((d) => ({ id: d.id, year: d.year, category: d.category, indicator: d.indicator, value: d.value, unit: d.unit, region: d.region })),
          skillId: selectedSkillId || undefined,
        },
        (event) => {
          if (event.type === 'skill_matched' && (event as any).skill?.name) {
            // 智能匹配：后端自动匹配到技能时通知前端
          } else if (event.type === 'delta' && event.content) {
            accumulated += event.content;
            setMessages((prev) =>
              prev.map((m) =>
                (m as ChatMsg & { streaming?: boolean }).id === aiMsgId
                  ? { ...m, content: accumulated }
                  : m
              )
            );
          }
        }
      );

      // 空流不是成功，交给非流式兜底；两者都为空时最终报错
      if (!accumulated.trim()) throw new Error('模型未返回内容，请重试');

      // 流结束，移除 streaming 标记
      setMessages((prev) =>
        prev.map((m) =>
          (m as ChatMsg & { streaming?: boolean }).id === aiMsgId
            ? { ...m, content: accumulated, streaming: false }
            : m
        )
      );

      const finalMessages = newMessages.concat({
        id: aiMsgId,
        role: 'assistant',
        content: accumulated,
        timestamp: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
      });

      // 自动保存会话（静默）
      if (currentUser.id) {
        const title = sessionTitle === '新对话' ? userMsg.content.substring(0, 20) + (userMsg.content.length > 20 ? '...' : '') : sessionTitle;
        const payload = {
          userId: currentUser.id,
          title,
          messages: finalMessages.map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, fileName: m.fileName })),
        };
        if (activeChatSessionId) {
          api.updateChatSession(activeChatSessionId, payload).catch((e) =>
            useAppStore.getState().addNotification({ title: '会话保存失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' }));
        } else {
          api.createChatSession(payload).then(({ id }) => {
            setActiveChatSessionId(id);
            api.getChatSessions(currentUser.id).then((s) => setChatSessions(s as ChatSession[])).catch((e) => console.warn('[Chat] 刷新会话列表失败', e));
          }).catch((e) => useAppStore.getState().addNotification({ title: '会话保存失败', body: e instanceof Error ? e.message : '未知错误', type: 'error' }));
        }

      }
    } catch (err) {
      // 如果流式接口失败，降级到非流式
      try {
        const history = newMessages.map((m) => ({ role: m.role, content: m.content }));
        const res = await api.chat({
          messages: history,
          apiKey: activeModel.apiKey,
          apiEndpoint: activeModel.apiEndpoint,
          model: activeModel.model,
          userId: currentUser.id,
          kbRefs: selectedKbItems.length > 0 ? selectedKbItems : undefined,
          policyDocs: policyDocs.map((p) => ({ id: p.id, title: p.title, category: p.category, level: p.level, source: p.source, tags: p.tags })),
          localKnowledges: localKnowledges.map((k) => ({ id: k.id, title: k.title, category: k.category, content: k.content, source: k.source })),
          workDatas: workDatas.map((d) => ({ id: d.id, year: d.year, category: d.category, indicator: d.indicator, value: d.value, unit: d.unit, region: d.region })),
          skillId: selectedSkillId || undefined,
        });
        if (!res.content?.trim()) throw new Error('模型未返回内容，请重试');
        setMessages((prev) =>
          prev.map((m) =>
            (m as ChatMsg & { streaming?: boolean }).id === aiMsgId
              ? { ...m, content: res.content, streaming: false }
              : m
          )
        );
      } catch (fallbackErr) {
        setError(fallbackErr instanceof Error ? fallbackErr.message : '请求失败');
        setMessages((prev) => prev.filter((m) => m.id !== aiMsgId));
      }
    } finally {
      setLoading(false);
      }
  }, [input, uploadedFile, loading, activeModel, messages, currentUser.id, selectedKbItems, policyDocs, localKnowledges, workDatas, selectedSkillId, sessionTitle, activeChatSessionId, setActiveChatSessionId, setChatSessions]);

  const isEmpty = messages.length === 0;
  // 三 tab 只属于「新任务」发起态；打开任务记录里的历史会话时一律不出现
  const showModeSwitch = !activeChatSessionId && isEmpty;

  return (
    <div className="h-full flex flex-col max-w-[820px] mx-auto">
      {/* 空态：三 tab + 输入卡片作为一组整体垂直居中（与校准/材料一致），组内不留白 */}
      <div className={isEmpty ? 'flex-1 flex flex-col justify-center gap-5 min-h-0' : 'contents'}>
      {showModeSwitch && (
        <div className="shrink-0 w-full"><WorkbenchModeSwitch /></div>
      )}
      {/* 消息列表 */}
      <div className={isEmpty ? 'hidden' : 'flex-1 overflow-y-auto py-4 space-y-4 min-h-0 scrollbar-none'} style={{ scrollbarWidth: 'none' }}>
        {messages.length > 0 && (
          messages.map((msg) => (
            <div key={msg.id} className={`group flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
              <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${
                msg.role === 'user' ? 'bg-[var(--pc-item)] border border-[var(--pc-border)]' : 'bg-[var(--pc-item)] border border-[var(--pc-border)]'
              }`}>
                {msg.role === 'user' ? (
                  <User className="w-3.5 h-3.5 text-[var(--pc-text-secondary)]" />
                ) : (
                  <Bot className="w-3.5 h-3.5 text-[var(--pc-text-secondary)]" />
                )}
              </div>
              <div className="flex flex-col max-w-[80%]">
                <div className={`relative px-4 py-3 pr-7 rounded-2xl text-[13px] leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[var(--pc-item)] text-[var(--pc-text-primary)] rounded-tr-sm whitespace-pre-wrap border border-[var(--pc-border)]'
                    : 'bg-transparent text-[var(--pc-text-primary)] rounded-tl-sm border border-transparent'
                }`}>
                  {msg.fileName && (
                    <div className={`flex items-center gap-1 mb-1.5 pb-1.5 border-b border-[var(--pc-border)]`}>
                      <FileText className="w-3 h-3 opacity-70" />
                      <span className="text-[11px] opacity-80">{msg.fileName}</span>
                    </div>
                  )}
                  {msg.role === 'assistant' ? (
                    (msg as ChatMsg & { streaming?: boolean }).streaming && !msg.content ? (
                      <div className="flex items-center gap-2 text-[var(--pc-text-subtle)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span className="text-[12px]">
                          {activeModel?.apiEndpoint?.includes('localhost') || activeModel?.apiEndpoint?.includes('127.0.0.1')
                            ? '本地模型加载中（首次调用约需 10-30 秒）...'
                            : '思考中...'}
                        </span>
                      </div>
                    ) : <MarkdownContent text={msg.content} />
                  ) : msg.content}
                  {/* 复制按钮 */}
                  {msg.content && (
                    <button
                      onClick={() => navigator.clipboard.writeText(msg.content)}
                      className="absolute top-2 right-2 p-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-[var(--pc-hover)]"
                      title="复制内容"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                    </button>
                  )}
                </div>
                {/* 时间戳 + 存入知识库（仅 AI 回复） */}
                <div className={`flex items-center gap-2 mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity ${msg.role === 'user' ? 'justify-end' : ''}`}>
                  <span className="text-[10px] text-[var(--pc-text-subtle)]">{msg.timestamp}</span>
                  {msg.role === 'assistant' && msg.content && (
                    <button
                      onClick={async () => {
                        const { addLocalKnowledge, addNotification } = useAppStore.getState();
                        const now = new Date().toISOString().slice(0, 10);
                        const title = `AI对话_${now}_${msg.timestamp}`;
                        try {
                          const saved = await api.createKnowledge({ category: 'AI对话', title, content: msg.content, source: 'AI对话', scope: 'personal' }) as { id?: string };
                          addLocalKnowledge({ id: saved?.id || `chat_${msg.id}`, category: 'AI对话', title, content: msg.content, source: 'AI对话', updatedAt: now, scope: 'personal' });
                          addNotification({ title: '已存入知识库', body: `「${title}」已保存到地方知识`, type: 'success' });
                        } catch (err) {
                          addNotification({ title: '存入知识库失败', body: err instanceof Error ? err.message : '服务端写入失败', type: 'error' });
                        }
                      }}
                      className="flex items-center gap-0.5 text-[10px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] transition-colors"
                      title="存入知识库"
                    >
                      <Database className="w-3 h-3" />
                      存入
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        {loading && (
          <div className="flex gap-3">
            <div className="w-7 h-7 rounded-full bg-[var(--pc-item)] border border-[var(--pc-border)] flex items-center justify-center shrink-0">
              <Bot className="w-3.5 h-3.5 text-[var(--pc-text-secondary)]" />
            </div>
            <div className="px-4 py-3 rounded-2xl rounded-tl-sm bg-transparent">
              <Loader2 className="w-4 h-4 text-[var(--pc-text-muted)] animate-spin" />
            </div>
          </div>
        )}
        {error && (
          <div className="flex items-center justify-center gap-1 text-[11px] text-red-500">
            <AlertTriangle className="w-3 h-3" /> {error}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <UnifiedComposer
        mode="chat"
        value={input}
        onChange={setInput}
        onSend={handleSend}
        loading={loading}
        canSend={!!(input.trim() || uploadedFile)}
        sendLabel="发送"
        kbItems={selectedKbItems}
        onKbItemsChange={setSelectedKbItems}
        skillId={selectedSkillId}
        onSkillChange={setSelectedSkillId}
        onUpload={() => fileInputRef.current?.click()}
        uploadedFileName={uploadedFile?.name}
        onClearUpload={() => setUploadedFile(null)}
        enterToSend
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.txt,.md,.csv,.json,.xml,.html,.css,.js,.ts,.jsx,.tsx,.log"
        onChange={handleFileSelect}
        className="hidden"
      />
      </div>
    </div>
  );
}
