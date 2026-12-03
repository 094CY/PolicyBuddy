interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info';
  className?: string;
}

const variantMap = {
  default: 'bg-[var(--pc-item)] text-[var(--pc-text-muted)] border border-[var(--pc-border)]',
  success: 'bg-[var(--pc-accent-soft)] text-[var(--pc-text-primary)] dark:text-[var(--pc-text-secondary)]',
  warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  danger:  'bg-red-500/10 text-red-600 dark:text-red-400',
  info:    'bg-sky-500/10 text-sky-600 dark:text-sky-400',
};

export default function Badge({ children, variant = 'default', className = '' }: BadgeProps) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${variantMap[variant]} ${className}`}>
      {children}
    </span>
  );
}
