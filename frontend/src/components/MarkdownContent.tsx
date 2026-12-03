import React from 'react';

function inlineFormat(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*([^*]+)\*\*)|(`([^`]+)`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    if (match[1]) {
      parts.push(<strong key={match.index} className="font-semibold text-[var(--pc-text-primary)]">{match[2]}</strong>);
    } else if (match[3]) {
      parts.push(<code key={match.index} className="px-1 py-0.5 rounded bg-[var(--pc-item)] text-[var(--pc-accent)] text-[11px] font-mono border border-[var(--pc-border)]">{match[4]}</code>);
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

export default function MarkdownContent({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 代码块
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      let code = '';
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        code += lines[i] + '\n';
        i++;
      }
      blocks.push(
        <pre key={blockKey++} className="my-2 p-2.5 rounded-lg bg-[var(--pc-item)] border border-[var(--pc-border)] overflow-x-auto">
          {lang && <div className="text-[10px] text-[var(--pc-text-subtle)] mb-1 font-mono">{lang}</div>}
          <code className="text-[12px] font-mono text-[var(--pc-text-primary)] whitespace-pre">{code}</code>
        </pre>
      );
      i++;
      continue;
    }

    // 标题 ### ## #
    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = inlineFormat(headingMatch[2]);
      const sizeClass = level === 1 ? 'text-[15px]' : level === 2 ? 'text-[14px]' : 'text-[13px]';
      blocks.push(
        <div key={blockKey++} className={`${sizeClass} font-semibold text-[var(--pc-text-primary)] mt-3 mb-1`}>
          {content}
        </div>
      );
      i++;
      continue;
    }

    // 无序列表
    if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <ul key={blockKey++} className="my-1.5 space-y-0.5 list-disc list-inside marker:text-[var(--pc-text-subtle)]">
          {items.map((item, idx) => (
            <li key={idx} className="text-[13px] text-[var(--pc-text-primary)] leading-relaxed pl-1">
              {inlineFormat(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // 有序列表
    if (/^\d+\.\s/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s/, ''));
        i++;
      }
      blocks.push(
        <ol key={blockKey++} className="my-1.5 space-y-0.5 list-decimal list-inside marker:text-[var(--pc-text-subtle)]">
          {items.map((item, idx) => (
            <li key={idx} className="text-[13px] text-[var(--pc-text-primary)] leading-relaxed pl-1">
              {inlineFormat(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // 引用块
    if (line.trim().startsWith('> ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        items.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote key={blockKey++} className="my-1.5 pl-3 border-l-2 border-[var(--pc-accent)]/40 text-[13px] text-[var(--pc-text-subtle)] italic">
          {items.map((item, idx) => <div key={idx}>{inlineFormat(item)}</div>)}
        </blockquote>
      );
      continue;
    }

    // 分隔线
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push(<hr key={blockKey++} className="my-2 border-[var(--pc-border)]" />);
      i++;
      continue;
    }

    // 空行
    if (line.trim() === '') {
      blocks.push(<div key={blockKey++} className="h-1.5" />);
      i++;
      continue;
    }

    // 普通段落
    blocks.push(
      <p key={blockKey++} className="text-[13px] text-[var(--pc-text-primary)] leading-relaxed">
        {inlineFormat(line)}
      </p>
    );
    i++;
  }

  return <div className="markdown-content">{blocks}</div>;
}
