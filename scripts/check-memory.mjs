/**
 * Looma Long-Term Memory Bank Anti-Rot Integrity Checker (`pnpm memory:check`).
 *
 * Verifies:
 * 1. All required tiered memory files exist.
 * 2. Hot files stay within strict context-size line budgets (`AGENTS.md`, `CLAUDE.md`, `CURRENT_STATE.md`).
 * 3. Every local relative Markdown link across `AGENTS.md`, `CLAUDE.md`, `docs/PROJECT_MEMORY.md`,
 *    and `docs/memory/**\/*.md` resolves to an existing file/directory (zero dead links).
 * 4. Every `docs/memory/adr/ADR-*.md` file is indexed in `docs/memory/adr/README.md` (zero orphan ADRs).
 * 5. `docs/memory/CURRENT_STATE.md` matches the live `version` in `package.json` & `apps/desktop/package.json`.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const errors = [];

const REQUIRED_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'docs/PROJECT_MEMORY.md',
  'docs/PLUGIN_AI_SPEC.md',
  'docs/memory/MEMORY_MANUAL.md',
  'docs/memory/CURRENT_STATE.md',
  'docs/memory/ROADMAP.md',
  'docs/memory/SYSTEM_MAP.md',
  'docs/memory/INVARIANTS.md',
  'docs/memory/PITFALLS.md',
  'docs/memory/adr/README.md',
  'docs/memory/archive/MILESTONES.md',
];

const LINE_BUDGETS = {
  'AGENTS.md': 140,
  'CLAUDE.md': 40,
  'docs/memory/CURRENT_STATE.md': 180,
};

function walkMarkdownFiles(dirAbs, acc = []) {
  if (!fs.existsSync(dirAbs)) return acc;
  for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const full = path.join(dirAbs, ent.name);
    if (ent.isDirectory()) {
      walkMarkdownFiles(full, acc);
    } else if (ent.isFile() && ent.name.endsWith('.md')) {
      acc.push(full);
    }
  }
  return acc;
}

function stripCodeSpansAndFences(md) {
  const lines = md.split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  return lines
    .map((line) => {
      const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (!inFence && m) {
        inFence = true;
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        return '';
      }
      if (inFence) {
        const close = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
        if (close.test(line)) {
          inFence = false;
        }
        return '';
      }
      // Strip inline backtick code spans so examples like `![](...)` are not parsed as file links
      return line.replace(/`+[^`]*`+/g, '');
    })
    .join('\n');
}

// 1. Required files & hot-file line budgets
for (const rel of REQUIRED_FILES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) {
    errors.push(`Missing required memory file: ${rel}`);
    continue;
  }
  const budget = LINE_BUDGETS[rel];
  if (budget !== undefined) {
    const lineCount = fs.readFileSync(abs, 'utf8').split(/\r?\n/).length;
    if (lineCount > budget) {
      errors.push(
        `Hot memory file "${rel}" exceeds line budget: ${lineCount} lines > ${budget} max (archive older details!)`,
      );
    }
  }
}

// 2. Relative Markdown link integrity across all memory docs
const mdFiles = [
  path.join(ROOT, 'AGENTS.md'),
  path.join(ROOT, 'CLAUDE.md'),
  path.join(ROOT, 'docs/PROJECT_MEMORY.md'),
  ...walkMarkdownFiles(path.join(ROOT, 'docs/memory')),
].filter((f) => fs.existsSync(f));

const linkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
let checkedLinks = 0;

for (const fileAbs of mdFiles) {
  const relFile = path.relative(ROOT, fileAbs).replace(/\\/g, '/');
  const content = stripCodeSpansAndFences(fs.readFileSync(fileAbs, 'utf8'));
  let m;
  while ((m = linkRe.exec(content)) !== null) {
    const rawTarget = m[1];
    if (
      !rawTarget ||
      rawTarget.startsWith('#') ||
      /^(?:https?:|mailto:|file:|data:)/i.test(rawTarget)
    ) {
      continue;
    }
    const cleanTarget = decodeURIComponent(rawTarget.split('#')[0].split('?')[0]);
    if (!cleanTarget) continue;
    checkedLinks++;
    const resolved = path.resolve(path.dirname(fileAbs), cleanTarget);
    if (!fs.existsSync(resolved)) {
      errors.push(`Broken relative link in ${relFile}: (${rawTarget})`);
    }
  }
}

// 3. Zero orphan ADRs
const adrDir = path.join(ROOT, 'docs/memory/adr');
const adrIndexPath = path.join(adrDir, 'README.md');
if (fs.existsSync(adrDir) && fs.existsSync(adrIndexPath)) {
  const indexText = fs.readFileSync(adrIndexPath, 'utf8');
  for (const name of fs.readdirSync(adrDir)) {
    if (/^ADR-\d{4}-.+\.md$/.test(name) && !indexText.includes(name)) {
      errors.push(`Orphan ADR not indexed in docs/memory/adr/README.md: ${name}`);
    }
  }
}

// 4. Live version sync across package.json, apps/desktop/package.json & CURRENT_STATE.md
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const desktopPkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'apps/desktop/package.json'), 'utf8'),
);
if (rootPkg.version !== desktopPkg.version) {
  errors.push(
    `Version drift: package.json (${rootPkg.version}) !== apps/desktop/package.json (${desktopPkg.version})`,
  );
}
const currentStatePath = path.join(ROOT, 'docs/memory/CURRENT_STATE.md');
if (fs.existsSync(currentStatePath)) {
  const stateText = fs.readFileSync(currentStatePath, 'utf8');
  if (!stateText.includes(`v${rootPkg.version}`)) {
    errors.push(
      `Stale CURRENT_STATE.md: expected version "v${rootPkg.version}" matching package.json`,
    );
  }
}

if (errors.length > 0) {
  console.error('Looma Memory Bank Check FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Looma Memory Bank Check PASSED (${mdFiles.length} docs, ${checkedLinks} local links, version v${rootPkg.version}).`,
);
