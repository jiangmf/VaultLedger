import React, { useEffect, useRef, useState } from 'react';
import { Calculator } from 'lucide-react';
import { formatCAD } from '../../core/utils/format';
import { evaluateMathExpression } from '../../core/utils/mathExpression';

interface CurrencyExpressionInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  allowEmpty?: boolean;
  allowNegative?: boolean;
  preventEnterSubmit?: boolean;
  id?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  onValidityChange?: (isValid: boolean) => void;
}

function formatRawNumber(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export const CurrencyExpressionInput: React.FC<CurrencyExpressionInputProps> = ({
  value,
  onChange,
  placeholder = '0.00 or 100+200+300',
  allowEmpty = false,
  allowNegative = false,
  preventEnterSubmit = false,
  id,
  ariaLabel,
  className = '',
  disabled = false,
  onValidityChange,
}) => {
  const [text, setText] = useState<string>(() => formatRawNumber(value));
  const [isFocused, setIsFocused] = useState(false);

  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;
  const lastReportedValidRef = useRef<boolean | null>(null);

  // Sync external value updates when user is not actively typing an expression
  useEffect(() => {
    if (!isFocused) {
      setText(formatRawNumber(value));
    }
  }, [value, isFocused]);

  const trimmed = text.trim();
  const evalResult = trimmed === '' ? null : evaluateMathExpression(trimmed);

  const negativeViolation =
    !allowNegative && evalResult?.ok && evalResult.value < 0;

  const isValid =
    trimmed === ''
      ? allowEmpty
      : Boolean(evalResult?.ok) && !negativeViolation;

  const errorMessage =
    trimmed === ''
      ? null
      : evalResult && !evalResult.ok
        ? evalResult.error
        : negativeViolation
          ? 'Value cannot be negative.'
          : null;

  useEffect(() => {
    if (!onValidityChangeRef.current) return;
    if (lastReportedValidRef.current !== isValid) {
      lastReportedValidRef.current = isValid;
      onValidityChangeRef.current(isValid);
    }
  }, [isValid]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    setText(next);

    if (next.trim() === '') {
      onChange(allowEmpty ? null : 0);
      return;
    }

    const res = evaluateMathExpression(next);
    if (res.ok && (allowNegative || res.value >= 0)) {
      onChange(res.value);
    }
  };

  const commitExpression = () => {
    if (trimmed === '') {
      setText('');
      onChange(allowEmpty ? null : 0);
      return;
    }
    const res = evaluateMathExpression(trimmed);
    if (res.ok && (allowNegative || res.value >= 0)) {
      setText(formatRawNumber(res.value));
      onChange(res.value);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (evalResult?.isExpression || preventEnterSubmit) {
        e.preventDefault();
        e.stopPropagation();
        commitExpression();
      }
    }
  };

  return (
    <div className={`w-full ${className}`}>
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-3 text-sm font-medium text-ink-muted">
          $
        </span>
        <input
          id={id}
          type="text"
          inputMode="text"
          aria-label={ariaLabel}
          disabled={disabled}
          value={text}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            setIsFocused(false);
            commitExpression();
          }}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`w-full rounded-lg border bg-surface-subtle/60 py-2 pl-7 pr-9 font-mono text-sm tabular-nums text-ink-primary placeholder:font-sans placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 transition ${
            errorMessage
              ? 'border-rose-500/70 focus:border-rose-500 focus:ring-rose-500/20'
              : 'border-border-subtle focus:border-emerald-500 focus:ring-emerald-500/20'
          }`}
        />
        <span
          title="Supports simple equations like 100+200+300 or (500+250)*2"
          className={`pointer-events-none absolute right-2.5 transition ${
            evalResult?.isExpression
              ? 'text-emerald-400'
              : 'text-ink-muted/50'
          }`}
        >
          <Calculator className="h-3.5 w-3.5" />
        </span>
      </div>

      {evalResult?.ok && evalResult.isExpression && !negativeViolation && (
        <div className="mt-1 flex items-center justify-between text-xs">
          <span className="font-mono font-medium text-emerald-400 tabular-nums">
            = {formatCAD(evalResult.value)}
          </span>
          <span className="text-ink-muted">Press Enter to apply</span>
        </div>
      )}

      {errorMessage && (
        <p className="mt-1 text-xs text-rose-400">{errorMessage}</p>
      )}
    </div>
  );
};
