import {
  toDisposable,
  type ContextKeyValue,
  type Disposable,
  type IContextKeyService,
} from '@looma/plugin-sdk';

type TokenKind =
  'ident' | 'string' | 'number' | 'not' | 'and' | 'or' | 'eq' | 'neq' | 'lparen' | 'rparen';

interface ExprToken {
  readonly kind: TokenKind;
  readonly value: string;
}

function tokenizeWhen(expr: string): ExprToken[] {
  const tokens: ExprToken[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i] ?? '';
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '&' && expr[i + 1] === '&') {
      tokens.push({ kind: 'and', value: '&&' });
      i += 2;
      continue;
    }
    if (ch === '|' && expr[i + 1] === '|') {
      tokens.push({ kind: 'or', value: '||' });
      i += 2;
      continue;
    }
    if (ch === '=' && expr[i + 1] === '=') {
      tokens.push({ kind: 'eq', value: '==' });
      i += 2;
      continue;
    }
    if (ch === '!' && expr[i + 1] === '=') {
      tokens.push({ kind: 'neq', value: '!=' });
      i += 2;
      continue;
    }
    if (ch === '!') {
      tokens.push({ kind: 'not', value: '!' });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let j = i + 1;
      let str = '';
      while (j < expr.length && expr[j] !== quote) {
        if (expr[j] === '\\' && j + 1 < expr.length) {
          str += expr[j + 1] ?? '';
          j += 2;
        } else {
          str += expr[j] ?? '';
          j++;
        }
      }
      if (j >= expr.length) {
        throw new Error(`Unterminated string literal in when expression "${expr}"`);
      }
      tokens.push({ kind: 'string', value: str });
      i = j + 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j] ?? '')) j++;
      tokens.push({ kind: 'number', value: expr.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z0-9_.:-]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_.:-]/.test(expr[j] ?? '')) j++;
      tokens.push({ kind: 'ident', value: expr.slice(i, j) });
      i = j;
      continue;
    }
    throw new Error(`Unexpected character "${ch}" in when expression "${expr}"`);
  }
  return tokens;
}

class WhenParser {
  private pos = 0;

  constructor(
    private readonly tokens: ReadonlyArray<ExprToken>,
    private readonly lookup: (key: string) => ContextKeyValue,
  ) {}

  parseOr(): boolean {
    let left = this.parseAnd();
    while (this.peek()?.kind === 'or') {
      this.pos++;
      const right = this.parseAnd();
      left = left || right;
    }
    return left;
  }

  private parseAnd(): boolean {
    let left = this.parseUnary();
    while (this.peek()?.kind === 'and') {
      this.pos++;
      const right = this.parseUnary();
      left = left && right;
    }
    return left;
  }

  private parseUnary(): boolean {
    if (this.peek()?.kind === 'not') {
      this.pos++;
      return !this.parseUnary();
    }
    return this.parsePrimary();
  }

  hasRemaining(): boolean {
    return this.pos < this.tokens.length;
  }

  private parsePrimary(): boolean {
    const tok = this.peek();
    if (!tok) throw new Error('Unexpected end of when expression');

    if (tok.kind === 'lparen') {
      this.pos++;
      const val = this.parseOr();
      if (this.peek()?.kind !== 'rparen') {
        throw new Error('Unclosed parenthesis in when expression');
      }
      this.pos++;
      return val;
    }

    const leftVal = this.readAtomValue();
    const op = this.peek();
    if (op && (op.kind === 'eq' || op.kind === 'neq')) {
      this.pos++;
      const rightVal = this.readAtomValue();
      const equal = leftVal === rightVal;
      return op.kind === 'eq' ? equal : !equal;
    }

    return Boolean(leftVal);
  }

  private readAtomValue(): ContextKeyValue {
    const tok = this.peek();
    if (!tok) throw new Error('Expected operand in when expression');
    if (tok.kind !== 'string' && tok.kind !== 'number' && tok.kind !== 'ident') {
      throw new Error(`Unexpected token "${tok.value}" in when expression`);
    }
    this.pos++;
    if (tok.kind === 'string') return tok.value;
    if (tok.kind === 'number') return Number(tok.value);
    if (tok.value === 'true') return true;
    if (tok.value === 'false') return false;
    if (tok.value === 'null') return null;
    return this.lookup(tok.value);
  }

  private peek(): ExprToken | undefined {
    return this.tokens[this.pos];
  }
}

/**
 * F4: Context Key Expression Engine powering `when` clauses for commands,
 * keybindings, slots, slash menus, and context menus.
 */
export class ContextKeyService implements IContextKeyService {
  private readonly values = new Map<string, ContextKeyValue>();
  private readonly listeners = new Set<(changedKeys: ReadonlyArray<string>) => void>();

  set(key: string, value: ContextKeyValue): void {
    const prev = this.values.get(key);
    if (prev === value) return;
    this.values.set(key, value);
    this.notify([key]);
  }

  delete(key: string): void {
    if (!this.values.has(key)) return;
    this.values.delete(key);
    this.notify([key]);
  }

  get(key: string): ContextKeyValue {
    return this.values.get(key);
  }

  getAll(): Readonly<Record<string, ContextKeyValue>> {
    const out: Record<string, ContextKeyValue> = {};
    for (const [k, v] of this.values) out[k] = v;
    return out;
  }

  evaluate(whenExpr?: string): boolean {
    if (!whenExpr || whenExpr.trim() === '') return true;
    try {
      const tokens = tokenizeWhen(whenExpr);
      if (tokens.length === 0) return true;
      const parser = new WhenParser(tokens, (k) => this.values.get(k));
      const result = parser.parseOr();
      if (parser.hasRemaining()) return false;
      return result;
    } catch {
      return false;
    }
  }

  onDidChange(listener: (changedKeys: ReadonlyArray<string>) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(changedKeys: ReadonlyArray<string>): void {
    for (const fn of [...this.listeners]) fn(changedKeys);
  }
}
