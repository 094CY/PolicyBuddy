import { useState } from 'react';
import { GitMerge, FileText, Check, Copy, ChevronDown } from 'lucide-react';
import type { ConversationMessage } from './ConversationView';
import MarkdownContent from '../MarkdownContent';

/**
 * 材料记录结果视图：一份成稿 + 一份默认收起的轻量生成过程。
 * 商业化文档视图的核心是不重复贴同一篇正文：过程里只保留用户的每轮指令，
 * AI 的成稿只在上方文档卡里出现一次，不用气泡和卡片各铺一遍。
 */
export default function MaterialResultView({
  messages, content, fileName,
}: {
  messages: ConversationMessage[];
  content: string;
  fileName: string;
}) {
  const [copied, setCopied] = useState(false);
  const [showProcess, setShowProcess] = useState(false);
  const userTurns = messages.filter((m) => m.role === 'user');

  const copyDeliverable = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { /* 剪贴板不可用时静默，不伪造成功反馈 */ }
  };

  return (
    <div className="max-w-[980px] mx-auto w-full space-y-4">
      {content && (
        <section className="rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-card)] pc-shadow overflow-hidden">
          <div className="flex items-center gap-2 px-5 py-3.5">
            <FileText className="w-4 h-4 text-[var(--pc-text-subtle)] shrink-0" />
            <span className="text-[13px] font-semibold text-[var(--pc-text-primary)] truncate">{fileName}</span>
            <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-[var(--pc-item)] text-[var(--pc-text-subtle)]">AI 生成</span>
            <button onClick={() => void copyDeliverable()}
              className="ml-auto shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? '已复制' : '复制成稿'}
            </button>
          </div>
          <div className="px-6 pb-6 pt-1 text-[13px] leading-[1.8] text-[var(--pc-text-primary)]">
            <MarkdownContent text={content} />
          </div>
        </section>
      )}

      {userTurns.length > 0 && (
        <section>
          <button onClick={() => setShowProcess((v) => !v)} aria-expanded={showProcess}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--pc-text-subtle)] hover:text-[var(--pc-text-primary)] hover:bg-[var(--pc-hover)] transition-colors">
            <GitMerge className="w-3.5 h-3.5" />
            生成过程
            <span className="text-[11px] text-[var(--pc-text-muted)]">{userTurns.length} 轮指令</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${showProcess ? 'rotate-180' : ''}`} />
          </button>
          {showProcess && (
            <ol className="mt-2 space-y-1.5">
              {userTurns.map((m, i) => (
                <li key={m.id} className="flex items-start gap-2 px-3 py-2 rounded-lg bg-[var(--pc-item)] text-[12px]">
                  <span className="shrink-0 text-[var(--pc-text-muted)]">第 {i + 1} 轮</span>
                  <span className="flex-1 min-w-0 text-[var(--pc-text-secondary)] leading-relaxed">{m.content}</span>
                  {m.timestamp && <span className="shrink-0 text-[10.5px] text-[var(--pc-text-subtle)]">{m.timestamp}</span>}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
