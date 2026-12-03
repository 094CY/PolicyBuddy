import { useState } from 'react';
import MarkdownContent from '../MarkdownContent';
import { Bot, User, Copy, Check, Clock } from 'lucide-react';

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp?: string;
  fileName?: string;
}

interface Props {
  messages: ConversationMessage[];
  /** 只读记录场景：不显示「继续对话」等交互，仅展示 */
  title?: string;
}

/**
 * 统一对话阅读视图。
 * 修复前 ChatPage / HomePage 材料区 / TaskDetailPage 三处各写一套气泡，
 * 样式、时间戳、复制反馈都不一致；任务记录里的对话还用纯 pre-wrap 丢掉 Markdown。
 * 本组件是唯一的「只读对话」实现：Markdown 渲染、角色可辨、复制有成功反馈、时间戳按需。
 */
export default function ConversationView({ messages, title }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1600);
    } catch {
      // 剪贴板不可用时保持静默，不弹错误打断阅读
    }
  };

  if (!messages || messages.length === 0) {
    return (
      <div className="max-w-[820px] mx-auto px-6 py-12 text-center text-[12.5px] text-[var(--pc-text-subtle)]">
        该记录没有保存对话内容。
      </div>
    );
  }

  return (
    <div className="max-w-[820px] mx-auto">
      {title && (
        <div className="mb-4 flex items-center gap-2 text-[12px] text-[var(--pc-text-subtle)]">
          <Clock className="w-3.5 h-3.5" />{title}
          <span>·</span><span>{messages.length} 条消息</span>
        </div>
      )}
      <div className="space-y-5">
        {messages.map((m) => {
          const isUser = m.role === 'user';
          const Icon = isUser ? User : Bot;
          return (
            <div key={m.id} className={`group flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
              <span className={`shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${
                isUser ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)]' : 'bg-[var(--pc-item)] text-[var(--pc-text-secondary)]'
              }`}>
                <Icon className="w-3.5 h-3.5" />
              </span>
              <div className={`min-w-0 max-w-[85%] ${isUser ? 'text-right' : ''}`}>
                <div className={`inline-block rounded-2xl px-4 py-3 text-left ${
                  isUser
                    ? 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] rounded-tr-sm'
                    : 'bg-[var(--pc-card)] border border-[var(--pc-border)] text-[var(--pc-text-primary)] rounded-tl-sm'
                }`}>
                  {m.fileName && (
                    <div className="mb-2 pb-2 border-b border-[var(--pc-border)] text-[11px] text-[var(--pc-text-subtle)]">{m.fileName}</div>
                  )}
                  {isUser ? (
                    <div className="text-[13px] leading-relaxed whitespace-pre-wrap break-words">{m.content}</div>
                  ) : (
                    <div className="text-[13px] leading-relaxed break-words"><MarkdownContent text={m.content} /></div>
                  )}
                </div>
                <div className={`mt-1.5 flex items-center gap-2 ${isUser ? 'justify-end' : ''}`}>
                  {m.timestamp && <span className="text-[10.5px] text-[var(--pc-text-subtle)]">{m.timestamp}</span>}
                  <button onClick={() => void handleCopy(m.id, m.content)} title="复制" aria-label="复制消息"
                    className="p-1 rounded text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] opacity-0 group-hover:opacity-100 transition-opacity">
                    {copiedId === m.id ? <Check className="w-3 h-3 text-[var(--pc-success)]" /> : <Copy className="w-3 h-3" />}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
