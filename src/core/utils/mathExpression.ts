export type MathExpressionResult =
  | { ok: true; value: number; isExpression: boolean }
  | { ok: false; error: string; isExpression: boolean };

type Token =
  | { type: 'number'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'lparen' }
  | { type: 'rparen' };

/**
 * Safely evaluates simple arithmetic expressions such as:
 *   "100+200+300" -> 600
 *   "$1,250.50 + 400 - 50" -> 1600.5
 *   "(500 + 250) * 2" -> 1500
 *
 * Uses a deterministic tokenizer + recursive-descent parser (never eval/Function).
 */
export function evaluateMathExpression(rawInput: string): MathExpressionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a number or equation.', isExpression: false };
  }

  // Strip currency symbols and thousands separators cleanly
  const cleaned = trimmed.replace(/[$,\s]/g, '');
  const hasExpressionChars = /[+*/()]|(?<=.)-/u.test(cleaned);

  // Fast path for simple plain number
  if (!hasExpressionChars) {
    if (!/^-?\d*(\.\d+)?$/.test(cleaned) || cleaned === '' || cleaned === '-' || cleaned === '.') {
      return { ok: false, error: 'Invalid number.', isExpression: false };
    }
    const num = Number(cleaned);
    if (!Number.isFinite(num)) {
      return { ok: false, error: 'Number is out of range.', isExpression: false };
    }
    return { ok: true, value: roundCents(num), isExpression: false };
  }

  // Tokenize expression
  const tokens: Token[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dotCount = 0;
      while (i < cleaned.length && ((cleaned[i] >= '0' && cleaned[i] <= '9') || cleaned[i] === '.')) {
        if (cleaned[i] === '.') dotCount += 1;
        numStr += cleaned[i];
        i += 1;
      }
      if (dotCount > 1 || numStr === '.') {
        return { ok: false, error: 'Invalid decimal number in equation.', isExpression: true };
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        return { ok: false, error: 'Number out of range.', isExpression: true };
      }
      tokens.push({ type: 'number', value: parsed });
      continue;
    }

    return {
      ok: false,
      error: `Unexpected character "${ch}". Use numbers and + - * / ( ).`,
      isExpression: true,
    };
  }

  let cursor = 0;

  const peek = (): Token | undefined => tokens[cursor];
  const consume = (): Token => tokens[cursor++];

  // Grammar:
  // expr   := term (('+' | '-') term)*
  // term   := unary (('*' | '/') unary)*
  // unary  := ('+' | '-') unary | primary
  // primary := NUMBER | '(' expr ')'

  function parseExpr(): number {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseTerm();
        left = tok.value === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parseUnary();
        if (tok.value === '/') {
          if (right === 0) {
            throw new Error('Cannot divide by zero.');
          }
          left = left / right;
        } else {
          left = left * right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): number {
    const tok = peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const val = parseUnary();
      return tok.value === '-' ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) {
      throw new Error('Incomplete equation.');
    }
    if (tok.type === 'number') {
      consume();
      return tok.value;
    }
    if (tok.type === 'lparen') {
      consume();
      const val = parseExpr();
      const closing = peek();
      if (!closing || closing.type !== 'rparen') {
        throw new Error('Missing closing parenthesis ")".');
      }
      consume();
      return val;
    }
    throw new Error('Invalid equation syntax.');
  }

  try {
    const result = parseExpr();
    if (cursor < tokens.length) {
      return { ok: false, error: 'Unexpected token in equation.', isExpression: true };
    }
    if (!Number.isFinite(result)) {
      return { ok: false, error: 'Result is not a finite number.', isExpression: true };
    }
    return { ok: true, value: roundCents(result), isExpression: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid equation.',
      isExpression: true,
    };
  }
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
