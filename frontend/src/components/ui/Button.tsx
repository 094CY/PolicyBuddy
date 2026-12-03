import { Loader2 } from 'lucide-react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  children: React.ReactNode;
}

const variantMap = {
  primary: 'bg-[var(--pc-accent)] hover:bg-[var(--pc-accent-hover)] text-[var(--pc-text-inverse)] shadow-sm',
  secondary: 'bg-[var(--pc-item)] hover:bg-[var(--pc-hover)] text-[var(--pc-text-secondary)] border border-[var(--pc-border)]',
  ghost: 'hover:bg-[var(--pc-hover)] text-[var(--pc-text-muted)] hover:text-[var(--pc-text-primary)]',
  danger: 'bg-[var(--pc-danger)] hover:opacity-90 text-[var(--pc-bg)] shadow-sm',
};

const sizeMap = {
  sm: 'px-3 py-1.5 text-xs gap-1.5',
  md: 'px-4 py-2 text-sm gap-2',
  lg: 'px-5 py-2.5 text-sm gap-2',
};

export default function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  children,
  className = '',
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      className={`inline-flex items-center justify-center rounded-md font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed ${variantMap[variant]} ${sizeMap[size]} ${className}`}
      disabled={disabled || loading}
      {...props}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  );
}
