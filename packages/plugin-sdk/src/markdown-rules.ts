import type { LineEnding } from './document.ts';
import type { IndexHeading } from './views-and-extensions.ts';

/**
 * Pure Markdown & Path boundary utilities inheriting MarkPad-1.0.0 Invariants #1–#8, #15, #17.
 */

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function detectLineEnding(text: string): LineEnding {
  return /\r\n/.test(text) ? 'CRLF' : 'LF';
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/** MarkPad Invariant #3: restore original CRLF or LF on disk write. */
export function applyLineEnding(text: string, eol: LineEnding): string {
  const lf = normalizeLineEndings(text);
  return eol === 'CRLF' ? lf.replace(/\n/g, '\r\n') : lf;
}

/**
 * MarkPad Invariants #1 & #2:
 * Compare document equality by normalizing line endings and ignoring ONLY trailing blank lines
 * (`\n+$`), while strictly preserving trailing spaces on lines (such as hard breaks `  \n`).
 */
export function isContentModified(current: string, saved: string): boolean {
  const normCurrent = normalizeLineEndings(current).replace(/\n+$/, '');
  const normSaved = normalizeLineEndings(saved).replace(/\n+$/, '');
  return normCurrent !== normSaved;
}

const ASCII_MD_ESCAPABLE = /^[\\`*_{}[\]()#+\-.!~|<>]/;

/**
 * MarkPad Invariant #4:
 * Escape inline text conservatively so snake_case, LaTeX backslashes (`\alpha`),
 * Windows paths (`C:\Users\demo`), bracket citations (`[1]`), and standalone `2 * 3`
 * remain intact without spurious escaping.
 */
export function escapeInlineMarkdown(text: string): string {
  // First escape backslashes ONLY when followed by an ASCII Markdown punctuation char
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (ch === '\\' && next && ASCII_MD_ESCAPABLE.test(next)) {
      out += '\\\\';
    } else {
      out += ch;
    }
  }

  // Escape paired asterisks that would actually trigger emphasis (e.g. `a *b* c`),
  // while leaving standalone math multiplication `2 * 3` untouched.
  const starPositions: number[] = [];
  for (let i = 0; i < out.length; i++) {
    if (out[i] !== '*') continue;
    // Count preceding backslashes
    let bs = 0;
    for (let j = i - 1; j >= 0 && out[j] === '\\'; j--) bs++;
    if (bs % 2 === 1) continue;
    const prev = out[i - 1] ?? '';
    const next = out[i + 1] ?? '';
    // Ignore isolated math operator surrounded by whitespace
    if ((prev === ' ' || prev === '\t') && (next === ' ' || next === '\t')) continue;
    starPositions.push(i);
  }

  if (starPositions.length >= 2) {
    const toEscape = new Set(starPositions);
    let rebuilt = '';
    for (let i = 0; i < out.length; i++) {
      if (toEscape.has(i)) {
        rebuilt += '\\*';
      } else {
        rebuilt += out[i] ?? '';
      }
    }
    out = rebuilt;
  }

  return out;
}

/**
 * MarkPad Invariant #5:
 * Compute safe code fence marker = longest contiguous backtick run inside body + 1 (at least 3).
 */
export function computeFenceMarker(body: string): string {
  let maxRun = 0;
  let current = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '`') {
      current++;
      if (current > maxRun) maxRun = current;
    } else {
      current = 0;
    }
  }
  return '`'.repeat(Math.max(3, maxRun + 1));
}

export interface FrontmatterEntry {
  readonly key: string;
  readonly value: string;
}

export interface ExtractedFrontmatter {
  readonly entries: ReadonlyArray<FrontmatterEntry>;
  readonly lineCount: number;
  readonly rest: string;
}

/**
 * MarkPad Invariant #6:
 * Parse YAML Frontmatter while tracking exact lineCount so heading / scroll line numbers never drift.
 * Horizontal rules (`---\n\n---`) with no key-value metadata return null.
 */
export function extractFrontmatter(doc: string): ExtractedFrontmatter | null {
  const text = normalizeLineEndings(doc);
  if (!text.startsWith('---\n')) return null;
  const lines = text.split('\n');
  let closeIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === '---' || lines[i] === '...') {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx <= 1) return null;

  const blockLines = lines.slice(1, closeIdx);
  const entries: FrontmatterEntry[] = [];
  let currentKey: string | null = null;
  let currentList: string[] = [];

  const flushList = (): void => {
    if (currentKey !== null && currentList.length > 0) {
      entries.push({ key: currentKey, value: currentList.join(', ') });
      currentKey = null;
      currentList = [];
    }
  };

  for (const raw of blockLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const listMatch = /^\s+-\s+(.*)$/.exec(raw);
    if (listMatch && currentKey !== null) {
      currentList.push((listMatch[1] ?? '').trim());
      continue;
    }
    flushList();
    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!kvMatch) continue;
    const key = kvMatch[1] ?? '';
    const val = (kvMatch[2] ?? '').trim();
    if (val === '') {
      currentKey = key;
      currentList = [];
    } else {
      entries.push({ key, value: val.replace(/^["']|["']$/g, '') });
    }
  }
  flushList();

  if (entries.length === 0) return null;

  return {
    entries,
    lineCount: closeIdx + 1,
    rest: lines.slice(closeIdx + 1).join('\n'),
  };
}

export interface FootnoteDefinition {
  readonly id: string;
  readonly line: number;
  readonly text: string;
}

export interface ExtractedFootnotes {
  readonly text: string;
  readonly defs: ReadonlyMap<string, FootnoteDefinition>;
}

/**
 * CommonMark §4.5 compliant fence line detector:
 * - Opening backtick fences cannot contain backticks in their info string (guards ```inline```).
 * - Closing fences must match fence char, have length >= opening length, and have only trailing spaces.
 */
export function parseFenceTransition(
  line: string,
  current: { char: string; len: number } | null,
): { char: string; len: number } | null | 'unchanged' {
  if (!current) {
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) return 'unchanged';
    const marker = open[1] ?? '';
    const info = open[2] ?? '';
    const ch = marker[0] ?? '';
    if (ch === '`' && info.includes('`')) return 'unchanged';
    return { char: ch, len: marker.length };
  }
  const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (close) {
    const marker = close[1] ?? '';
    if (marker[0] === current.char && marker.length >= current.len) {
      return null;
    }
  }
  return 'unchanged';
}

/**
 * MarkPad Invariant #6:
 * Strip GFM footnote definitions outside code fences while preserving exact total line count.
 */
export function extractFootnotes(doc: string, lineOffset = 0): ExtractedFootnotes {
  const lines = normalizeLineEndings(doc).split('\n');
  const outLines: string[] = [];
  const defs = new Map<string, FootnoteDefinition>();

  let fence: { char: string; len: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const transition = parseFenceTransition(line, fence);
    if (transition !== 'unchanged') {
      fence = transition;
      outLines.push(line);
      continue;
    }

    if (fence) {
      outLines.push(line);
      continue;
    }

    const fnMatch = /^\[\^([^\]\s]+)\]:\s*(.*)$/.exec(line);
    if (fnMatch) {
      const id = fnMatch[1] ?? '';
      const parts: string[] = [fnMatch[2] ?? ''];
      const startLine = i + lineOffset;
      outLines.push('');

      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1] ?? '';
        if (/^(?: {2,}|\t)\S/.test(nextLine)) {
          parts.push(nextLine.trim());
          outLines.push('');
          i++;
        } else {
          break;
        }
      }
      defs.set(id, { id, line: startLine, text: parts.join('\n').trim() });
      continue;
    }

    outLines.push(line);
  }

  return { text: outLines.join('\n'), defs };
}

/**
 * Extract ATX & Setext headings outside code fences and frontmatter with accurate 1-based line numbers.
 */
export function extractHeadings(doc: string): ReadonlyArray<IndexHeading> {
  const text = normalizeLineEndings(doc);
  const fm = extractFrontmatter(text);
  const startIdx = fm ? fm.lineCount : 0;
  const lines = text.split('\n');
  const headings: IndexHeading[] = [];

  let fence: { char: string; len: number } | null = null;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const transition = parseFenceTransition(line, fence);
    if (transition !== 'unchanged') {
      fence = transition;
      continue;
    }
    if (fence) continue;

    const hMatch = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (hMatch) {
      headings.push({
        level: (hMatch[1] ?? '#').length,
        text: (hMatch[2] ?? '').trim(),
        line: i + 1,
      });
      continue;
    }

    // CommonMark Setext headings (non-empty paragraph line followed by === or ---; exclude thematic breaks like `---`)
    const nextLine = lines[i + 1];
    if (
      nextLine !== undefined &&
      line.trim().length > 0 &&
      !/^ {0,3}(?:>|[-*+] |\d+\. |`{3,}|~{3,})/.test(line) &&
      !/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)
    ) {
      const setext = /^ {0,3}(=+|-+)[ \t]*$/.exec(nextLine);
      if (setext) {
        headings.push({
          level: (setext[1] ?? '')[0] === '=' ? 1 : 2,
          text: line.trim(),
          line: i + 1,
        });
        i++;
      }
    }
  }

  return headings;
}

/**
 * MarkPad Invariant #8:
 * Compute link insertion text and exact selection offsets (selecting URL when text was selected,
 * or selecting label placeholder when selection was empty).
 */
export function buildLinkInsertion(
  selectedText: string,
  placeholderLabel = '链接文字',
): {
  readonly insert: string;
  readonly selectionStartOffset: number;
  readonly selectionEndOffset: number;
} {
  const url = 'https://';
  if (selectedText.length > 0) {
    const insert = `[${selectedText}](${url})`;
    const selectionStartOffset = selectedText.length + 3;
    return {
      insert,
      selectionStartOffset,
      selectionEndOffset: selectionStartOffset + url.length,
    };
  }
  const insert = `[${placeholderLabel}](${url})`;
  return {
    insert,
    selectionStartOffset: 1,
    selectionEndOffset: 1 + placeholderLabel.length,
  };
}

/**
 * Platform-aware path case sensitivity helper (B-14):
 * Windows drive paths (`C:\...`) and Win32/macOS runtimes are case-insensitive;
 * Linux POSIX filesystems preserve case so `README.md` and `readme.md` never collide.
 */
export function isCaseInsensitivePathPlatform(samplePath?: string): boolean {
  if (samplePath && /^[A-Za-z]:[\\/]/.test(samplePath)) return true;
  if (typeof process !== 'undefined' && typeof process.platform === 'string') {
    return process.platform === 'win32' || process.platform === 'darwin';
  }
  if (typeof navigator !== 'undefined' && typeof navigator.platform === 'string') {
    return /win|mac/i.test(navigator.platform);
  }
  return false;
}

export function normalizePathKey(p: string, caseInsensitive?: boolean): string {
  const slashes = p.replace(/[\\/]+/g, '/');
  const trimmed = slashes.length > 1 ? slashes.replace(/\/$/, '') : slashes;
  const ci = caseInsensitive ?? isCaseInsensitivePathPlatform(trimmed);
  return ci ? trimmed.toLowerCase() : trimmed;
}

/**
 * MarkPad Invariant #15:
 * Replace path prefix safely using separator boundaries so renaming `old-sub`
 * NEVER corrupts sibling `old-sub2`.
 */
export function replacePathPrefixSafe(
  fullPath: string,
  oldRoot: string,
  newRoot: string,
  isDir: boolean,
  caseInsensitive?: boolean,
): string {
  const ci =
    caseInsensitive ??
    (isCaseInsensitivePathPlatform(fullPath) || isCaseInsensitivePathPlatform(oldRoot));
  const sep = fullPath.includes('\\') || oldRoot.includes('\\') ? '\\' : '/';
  const norm = (p: string): string => {
    const cleaned = p.replace(/[\\/]+/g, sep).replace(/[\\/]$/, '');
    return ci ? cleaned.toLowerCase() : cleaned;
  };

  const fullKey = norm(fullPath);
  const oldKey = norm(oldRoot);
  if (fullKey === oldKey) return newRoot;

  if (isDir) {
    const prefix = oldKey + sep;
    if (fullKey.startsWith(prefix)) {
      const normalizedFull = fullPath.replace(/[\\/]+/g, sep);
      const normalizedOld = oldRoot.replace(/[\\/]+/g, sep).replace(/[\\/]$/, '');
      const rel = normalizedFull.slice(normalizedOld.length + 1);
      const cleanNew = newRoot.replace(/[\\/]$/, '');
      return `${cleanNew}${sep}${rel}`;
    }
  }

  return fullPath;
}

/**
 * MarkPad Invariant #17:
 * Reject binary buffers by scanning the first 8192 bytes for NUL (0x00).
 */
export function isBinaryBuffer(bytes: Uint8Array, sampleLength = 8192): boolean {
  const limit = Math.min(bytes.length, sampleLength);
  for (let i = 0; i < limit; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

/**
 * Lightweight ReDoS guard rejecting overly long patterns or classic catastrophic
 * nested quantifier constructs (e.g. `(a+)+`, `(.*)*`, `(\w+){2,}`) before `new RegExp`.
 */
export function assertSafeRegexPattern(pattern: string, maxLength = 256): void {
  if (pattern.length > maxLength) {
    throw new Error(`正则表达式过长（超过 ${maxLength} 字符）`);
  }
  // Detect nested quantifiers inside a quantified group, e.g. (a+)+, (a*)*, (a|aa)+, (.+){2,}
  const nestedQuantifier =
    /\([^()]*[+*][^()]*\)\s*(?:[+*]|\{\s*\d+\s*,)|\([^()]*\{[^}]*,[^}]*\}[^()]*\)\s*(?:[+*]|\{\s*\d+\s*,)/;
  if (nestedQuantifier.test(pattern)) {
    throw new Error('检测到可能导致灾难性回溯的嵌套量词正则表达式，已安全拦截');
  }
}
