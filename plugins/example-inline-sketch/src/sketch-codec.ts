export type SketchTool = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text';

export interface SketchElement {
  readonly id: string;
  readonly type: SketchTool;
  readonly color: string;
  readonly strokeWidth: number;
  readonly points?: ReadonlyArray<readonly [number, number]>;
  readonly x1?: number;
  readonly y1?: number;
  readonly x2?: number;
  readonly y2?: number;
  readonly text?: string;
}

export interface SketchDocument {
  readonly version: 1;
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly elements: ReadonlyArray<SketchElement>;
}

export function createEmptySketch(width = 720, height = 340): SketchDocument {
  return {
    version: 1,
    width,
    height,
    background: '#FFFFFF',
    elements: [],
  };
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buildPenPath(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const [x, y] = points[0]!;
    return `M ${round1(x)} ${round1(y)} L ${round1(x + 0.5)} ${round1(y + 0.5)}`;
  }
  const [x0, y0] = points[0]!;
  let d = `M ${round1(x0)} ${round1(y0)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [cx, cy] = points[i]!;
    const [nx, ny] = points[i + 1]!;
    const mx = (cx + nx) / 2;
    const my = (cy + ny) / 2;
    d += ` Q ${round1(cx)} ${round1(cy)} ${round1(mx)} ${round1(my)}`;
  }
  const [lx, ly] = points[points.length - 1]!;
  d += ` L ${round1(lx)} ${round1(ly)}`;
  return d;
}

function renderElementSvg(el: SketchElement): string {
  const color = escapeXml(el.color);
  const sw = Math.max(1, Math.min(20, el.strokeWidth || 2.5));

  if (el.type === 'pen') {
    const d = buildPenPath(el.points ?? []);
    if (!d) return '';
    return `  <path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" />`;
  }

  const x1 = round1(el.x1 ?? 0);
  const y1 = round1(el.y1 ?? 0);
  const x2 = round1(el.x2 ?? x1);
  const y2 = round1(el.y2 ?? y1);

  if (el.type === 'line') {
    return `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />`;
  }

  if (el.type === 'arrow') {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = 10 + sw * 1.8;
    const a1 = angle - Math.PI / 6.5;
    const a2 = angle + Math.PI / 6.5;
    const p1x = round1(x2 - headLen * Math.cos(a1));
    const p1y = round1(y2 - headLen * Math.sin(a1));
    const p2x = round1(x2 - headLen * Math.cos(a2));
    const p2y = round1(y2 - headLen * Math.sin(a2));
    return [
      `  <g>`,
      `    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />`,
      `    <polygon points="${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}" fill="${color}" />`,
      `  </g>`,
    ].join('\n');
  }

  if (el.type === 'rect') {
    const rx = round1(Math.min(x1, x2));
    const ry = round1(Math.min(y1, y2));
    const rw = round1(Math.abs(x2 - x1));
    const rh = round1(Math.abs(y2 - y1));
    return `  <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="6" fill="none" stroke="${color}" stroke-width="${sw}" />`;
  }

  if (el.type === 'ellipse') {
    const cx = round1((x1 + x2) / 2);
    const cy = round1((y1 + y2) / 2);
    const rx = round1(Math.abs(x2 - x1) / 2);
    const ry = round1(Math.abs(y2 - y1) / 2);
    return `  <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${color}" stroke-width="${sw}" />`;
  }

  if (el.type === 'text' && el.text) {
    const fontSize = Math.round(14 + sw * 1.5);
    return `  <text x="${x1}" y="${y1}" fill="${color}" font-family="Inter, Segoe UI, Microsoft YaHei UI, sans-serif" font-size="${fontSize}" font-weight="500">${escapeXml(el.text)}</text>`;
  }

  return '';
}

/**
 * Serialize a SketchDocument into a 100% valid standalone Living Markdown `.draw.svg` file.
 * Viewable natively on GitHub / browsers / VS Code while preserving lossless editable JSON inside `<metadata>`.
 */
export function serializeSketchToSvg(sketch: SketchDocument): string {
  const safeJson = JSON.stringify(sketch).replace(/]]>/g, ']]]]><![CDATA[>');
  const body = sketch.elements.map(renderElementSvg).filter(Boolean).join('\n');
  const bg =
    sketch.background && sketch.background !== 'transparent'
      ? `  <rect x="0" y="0" width="${sketch.width}" height="${sketch.height}" rx="12" fill="${escapeXml(sketch.background)}" />`
      : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sketch.width} ${sketch.height}" width="${sketch.width}" height="${sketch.height}">`,
    `  <metadata id="looma-sketch-data" type="application/json"><![CDATA[${safeJson}]]></metadata>`,
    bg,
    body,
    `</svg>`,
    '',
  ]
    .filter((line, idx, arr) => line !== '' || idx === arr.length - 1)
    .join('\n');
}

const LOOMA_SKETCH_META_RE =
  /<metadata[^>]*id=["']looma-sketch-data["'][^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/metadata>/i;

/**
 * Detect whether an SVG string carries Looma's lossless sketch metadata block.
 * External SVGs without this metadata must be rendered read-only so user artwork is never wiped (P2-6).
 */
export function hasLoomaSketchMetadata(svgText: string): boolean {
  return LOOMA_SKETCH_META_RE.test(svgText);
}

/**
 * Detect whether an SVG string contains external artwork (non-empty `<svg ...>` without Looma metadata).
 */
export function isExternalNonLoomaSvg(svgText: string): boolean {
  const trimmed = svgText.trim();
  if (!trimmed) return false;
  return /<svg[\s>]/i.test(trimmed) && !hasLoomaSketchMetadata(trimmed);
}

/**
 * Parse embedded lossless vector data from a `.draw.svg` file.
 */
export function parseSketchFromSvg(svgText: string): SketchDocument {
  const m = LOOMA_SKETCH_META_RE.exec(svgText);
  if (m && m[1]) {
    try {
      // Restore escaped CDATA close sequences `]]]]><![CDATA[>` -> `]]>` (Fixes M12)
      const unescaped = m[1].replace(/\]\]\]\]><!\[CDATA\[>/g, ']]>').trim();
      const parsed = JSON.parse(unescaped) as Partial<SketchDocument>;
      if (parsed && Array.isArray(parsed.elements)) {
        return {
          version: 1,
          width: typeof parsed.width === 'number' && parsed.width > 50 ? parsed.width : 720,
          height: typeof parsed.height === 'number' && parsed.height > 50 ? parsed.height : 340,
          background: typeof parsed.background === 'string' ? parsed.background : '#FFFFFF',
          elements: parsed.elements,
        };
      }
    } catch {
      // Fall back to empty sketch if metadata JSON was hand-edited corruptly
    }
  }
  return createEmptySketch();
}
