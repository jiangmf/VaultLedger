import React from 'react';
import {
  SUBTYPE_LABELS,
  type AccountCategory,
  type AccountSubType,
} from '../../core/types/vault';

interface BadgeProps {
  children: React.ReactNode;
  variant?: 'default' | 'emerald' | 'sky' | 'amber' | 'violet' | 'rose' | 'slate' | 'teal' | 'orange';
  className?: string;
}

const VARIANT_CLASSES: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'bg-surface-subtle text-ink-secondary border-border-subtle',
  emerald: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  sky: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  amber: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  violet: 'bg-violet-500/15 text-violet-400 border-violet-500/30',
  rose: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  slate: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
  teal: 'bg-teal-500/15 text-teal-400 border-teal-500/30',
  orange: 'bg-orange-500/15 text-orange-400 border-orange-500/30',
};

export const Badge: React.FC<BadgeProps> = ({
  children,
  variant = 'default',
  className = '',
}) => (
  <span
    className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${VARIANT_CLASSES[variant]} ${className}`}
  >
    {children}
  </span>
);

export function getSubTypeBadgeVariant(
  category: AccountCategory,
  subType: AccountSubType,
): NonNullable<BadgeProps['variant']> {
  if (category === 'liability') return 'rose';
  if (category === 'banking') return 'sky';
  switch (subType) {
    case 'tfsa':
      return 'emerald';
    case 'fhsa':
      return 'amber';
    case 'rrsp':
      return 'violet';
    case 'margin':
      return 'slate';
    case 'insurance_cash_value':
      return 'teal';
    case 'loan_receivable':
      return 'orange';
    default:
      return 'default';
  }
}

export const AccountTypeBadge: React.FC<{
  category: AccountCategory;
  subType: AccountSubType;
}> = ({ category, subType }) => (
  <Badge variant={getSubTypeBadgeVariant(category, subType)}>
    {SUBTYPE_LABELS[subType]}
  </Badge>
);
