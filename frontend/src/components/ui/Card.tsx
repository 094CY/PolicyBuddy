interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  action?: React.ReactNode;
  onClick?: () => void;
  noPadding?: boolean;
}

export default function Card({ children, className = '', title, action, onClick, noPadding }: CardProps) {
  return (
    <div
      className={`bg-[var(--pc-card)] border border-[var(--pc-border)] rounded-lg overflow-hidden ${onClick ? 'cursor-pointer hover:border-[var(--pc-border-focus)] transition-colors' : ''} ${className}`}
      onClick={onClick}
    >
      {(title || action) && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--pc-border)]">
          {title && <h3 className="text-sm font-semibold text-[var(--pc-text-primary)]">{title}</h3>}
          {action && <div>{action}</div>}
        </div>
      )}
      <div className={noPadding ? '' : 'p-4'}>{children}</div>
    </div>
  );
}
