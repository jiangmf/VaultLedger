const cadFormatter = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const cadWholeFormatter = new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatCAD(value: number, options?: { compact?: boolean; whole?: boolean; signed?: boolean }): string {
  const safe = Number.isFinite(value) ? value : 0;
  const signPrefix = options?.signed && safe > 0 ? '+' : '';

  if (options?.compact) {
    const abs = Math.abs(safe);
    const neg = safe < 0 ? '-' : signPrefix;
    if (abs >= 1_000_000) {
      return `${neg}$${(abs / 1_000_000).toFixed(2)}M`;
    }
    if (abs >= 1_000) {
      return `${neg}$${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}k`;
    }
    return `${neg}${cadWholeFormatter.format(abs)}`;
  }

  const formatted = options?.whole ? cadWholeFormatter.format(safe) : cadFormatter.format(safe);
  return `${signPrefix}${formatted}`;
}

export function formatPercent(value: number | null, options?: { signed?: boolean; decimals?: number }): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const decimals = options?.decimals ?? 1;
  const prefix = options?.signed && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(decimals)}%`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!year || !month || !day) return isoDate;
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatChartDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-CA', {
    month: 'short',
    year: '2-digit',
  });
}

export function triggerTextDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
