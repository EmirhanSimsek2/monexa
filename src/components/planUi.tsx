import React from 'react';

/** Small pieces that the planning screens for wide displays share. */

export const Panel: React.FC<{ title?: string; action?: React.ReactNode; className?: string; children: React.ReactNode }> = ({
  title,
  action,
  className = '',
  children,
}) => (
  <section className={`surface-bg rounded-2xl border subtle-border p-4 min-w-0 ${className}`}>
    {(title || action) && (
      <div className="flex items-center justify-between gap-3 mb-3">
        {title && <h2 className="text-sm font-semibold">{title}</h2>}
        {action}
      </div>
    )}
    {children}
  </section>
);

export const Tile: React.FC<{ label: string; value: string; sub?: React.ReactNode; isBad?: boolean }> = ({
  label,
  value,
  sub,
  isBad = false,
}) => (
  <div className="surface-bg rounded-2xl border subtle-border p-4 min-w-0">
    <div className="text-xs text-muted">{label}</div>
    <div className={`text-xl font-bold mt-1 truncate ${isBad ? 'text-expense' : 'text-primary'}`}>{value}</div>
    {sub && <div className="text-xs text-secondary mt-1">{sub}</div>}
  </div>
);

export function Segments<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: T; text: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap rounded-xl input-bg p-1 text-xs font-medium">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
            option.value === value ? 'bg-expense-fill text-white' : 'text-secondary hover:text-primary'
          }`}
        >
          {option.text}
        </button>
      ))}
    </div>
  );
}

export const LinkButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button type="button" onClick={onClick} className="py-2 -my-2 text-xs font-semibold text-income hover:underline cursor-pointer">
    {children}
  </button>
);
