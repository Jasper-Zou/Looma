import {
  createEmptySketch,
  serializeSketchToSvg,
  type SketchDocument,
  type SketchElement,
  type SketchTool,
} from './sketch-codec.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

const TOOL_DEFS: ReadonlyArray<{
  readonly id: SketchTool;
  readonly labelZh: string;
  readonly labelEn: string;
}> = [
  { id: 'pen', labelZh: '画笔', labelEn: 'Pen' },
  { id: 'line', labelZh: '直线', labelEn: 'Line' },
  { id: 'arrow', labelZh: '箭头', labelEn: 'Arrow' },
  { id: 'rect', labelZh: '矩形', labelEn: 'Rect' },
  { id: 'ellipse', labelZh: '椭圆', labelEn: 'Ellipse' },
  { id: 'text', labelZh: '文字', labelEn: 'Text' },
];

const COLOR_SWATCHES = ['#5E6AD2', '#1E293B', '#10B981', '#F59E0B', '#EF4444', '#0EA5E9'] as const;
const STROKE_WIDTHS = [2, 3.5, 5.5] as const;

export interface SketchBoardOptions {
  readonly title: string;
  readonly initialSketch: SketchDocument;
  readonly fullHeight?: boolean;
  readonly locale?: string;
  readonly onSave: (sketch: SketchDocument, svgText: string) => Promise<void> | void;
}

export interface SketchBoardHandle {
  readonly element: HTMLElement;
  loadSketch(sketch: SketchDocument): void;
  getSketch(): SketchDocument;
  /** True once user has drawn, cleared, or undone locally (B-11: prevents late async load clobbering edits). */
  hasLocalEdits(): boolean;
  dispose(): void;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function appendElementNode(svg: SVGSVGElement, el: SketchElement): void {
  const sw = Math.max(1, el.strokeWidth || 2.5);
  if (el.type === 'pen') {
    const pts = el.points ?? [];
    if (pts.length === 0) return;
    let d = `M ${pts[0]![0]} ${pts[0]![1]}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${pts[i]![0]} ${pts[i]![1]}`;
    }
    svg.appendChild(
      createSvgEl('path', {
        d,
        fill: 'none',
        stroke: el.color,
        'stroke-width': sw,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
    return;
  }

  const x1 = el.x1 ?? 0;
  const y1 = el.y1 ?? 0;
  const x2 = el.x2 ?? x1;
  const y2 = el.y2 ?? y1;

  if (el.type === 'line') {
    svg.appendChild(
      createSvgEl('line', {
        x1,
        y1,
        x2,
        y2,
        stroke: el.color,
        'stroke-width': sw,
        'stroke-linecap': 'round',
      }),
    );
    return;
  }

  if (el.type === 'arrow') {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const headLen = 10 + sw * 1.8;
    const a1 = angle - Math.PI / 6.5;
    const a2 = angle + Math.PI / 6.5;
    const p1x = x2 - headLen * Math.cos(a1);
    const p1y = y2 - headLen * Math.sin(a1);
    const p2x = x2 - headLen * Math.cos(a2);
    const p2y = y2 - headLen * Math.sin(a2);
    const g = createSvgEl('g', {});
    g.appendChild(
      createSvgEl('line', {
        x1,
        y1,
        x2,
        y2,
        stroke: el.color,
        'stroke-width': sw,
        'stroke-linecap': 'round',
      }),
    );
    g.appendChild(
      createSvgEl('polygon', {
        points: `${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`,
        fill: el.color,
      }),
    );
    svg.appendChild(g);
    return;
  }

  if (el.type === 'rect') {
    svg.appendChild(
      createSvgEl('rect', {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
        rx: 6,
        fill: 'none',
        stroke: el.color,
        'stroke-width': sw,
      }),
    );
    return;
  }

  if (el.type === 'ellipse') {
    svg.appendChild(
      createSvgEl('ellipse', {
        cx: (x1 + x2) / 2,
        cy: (y1 + y2) / 2,
        rx: Math.abs(x2 - x1) / 2,
        ry: Math.abs(y2 - y1) / 2,
        fill: 'none',
        stroke: el.color,
        'stroke-width': sw,
      }),
    );
    return;
  }

  if (el.type === 'text' && el.text) {
    const node = createSvgEl('text', {
      x: x1,
      y: y1,
      fill: el.color,
      'font-size': Math.round(14 + sw * 1.5),
      'font-weight': 500,
      'font-family': 'Inter, Segoe UI, Microsoft YaHei UI, sans-serif',
    });
    node.textContent = el.text;
    svg.appendChild(node);
  }
}

export function createSketchBoardDOM(opts: SketchBoardOptions): SketchBoardHandle {
  let sketch: SketchDocument = opts.initialSketch;
  let undoStack: SketchElement[][] = [];
  let redoStack: SketchElement[][] = [];
  let activeTool: SketchTool = 'pen';
  let activeColor: string = COLOR_SWATCHES[0];
  let activeWidth: number = STROKE_WIDTHS[1];
  let draftEl: SketchElement | null = null;
  let dirty = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const root = document.createElement('div');
  root.className = opts.fullHeight ? 'looma-sketch-card looma-sketch-full' : 'looma-sketch-card';
  root.setAttribute('data-looma-sketch-board', 'true');

  // Top toolbar
  const toolbar = document.createElement('div');
  toolbar.className = 'looma-sketch-toolbar';

  const titleBadge = document.createElement('span');
  titleBadge.className = 'looma-sketch-title';
  titleBadge.textContent = `🎨 ${opts.title}`;
  toolbar.appendChild(titleBadge);

  const isEn = Boolean(opts.locale?.startsWith('en'));
  const toolGroup = document.createElement('div');
  toolGroup.className = 'looma-sketch-group';
  const toolButtons = new Map<SketchTool, HTMLButtonElement>();
  for (const def of TOOL_DEFS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'looma-sketch-btn';
    btn.textContent = isEn ? def.labelEn : def.labelZh;
    btn.setAttribute('data-sketch-tool', def.id);
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activeTool = def.id;
      syncToolbar();
    });
    toolButtons.set(def.id, btn);
    toolGroup.appendChild(btn);
  }
  toolbar.appendChild(toolGroup);

  const colorGroup = document.createElement('div');
  colorGroup.className = 'looma-sketch-group';
  const colorButtons = new Map<string, HTMLButtonElement>();
  for (const hex of COLOR_SWATCHES) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'looma-sketch-color';
    dot.style.background = hex;
    dot.title = hex;
    dot.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activeColor = hex;
      syncToolbar();
    });
    colorButtons.set(hex, dot);
    colorGroup.appendChild(dot);
  }
  toolbar.appendChild(colorGroup);

  const widthGroup = document.createElement('div');
  widthGroup.className = 'looma-sketch-group';
  const widthButtons = new Map<number, HTMLButtonElement>();
  for (const w of STROKE_WIDTHS) {
    const wb = document.createElement('button');
    wb.type = 'button';
    wb.className = 'looma-sketch-btn';
    wb.textContent = `${w}px`;
    wb.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activeWidth = w;
      syncToolbar();
    });
    widthButtons.set(w, wb);
    widthGroup.appendChild(wb);
  }
  toolbar.appendChild(widthGroup);

  const actionGroup = document.createElement('div');
  actionGroup.className = 'looma-sketch-group looma-sketch-actions';

  const statusLabel = document.createElement('span');
  statusLabel.className = 'looma-sketch-status';
  statusLabel.textContent = isEn ? 'Ready (.draw.svg)' : '已就绪 (.draw.svg)';

  const makeActionBtn = (label: string, attr: string, handler: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'looma-sketch-btn';
    b.textContent = label;
    b.setAttribute(attr, 'true');
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handler();
    });
    return b;
  };

  const persistNow = async (): Promise<void> => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const svgText = serializeSketchToSvg(sketch);
    statusLabel.textContent = isEn ? 'Saving…' : '保存中…';
    try {
      await opts.onSave(sketch, svgText);
      dirty = false;
      statusLabel.textContent = isEn
        ? `Saved (${sketch.elements.length} items)`
        : `已保存 (${sketch.elements.length} 图元)`;
    } catch {
      statusLabel.textContent = isEn ? 'Save failed' : '保存失败';
    }
  };

  const scheduleAutoSave = (): void => {
    dirty = true;
    statusLabel.textContent = isEn ? 'Unsaved…' : '未保存…';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void persistNow();
    }, 350);
  };

  let hasUserEdited = false;
  let activePenPoints: Array<[number, number]> | null = null;
  let activePenPathEl: SVGPathElement | null = null;
  let activePenD = '';

  const commitElements = (nextElements: SketchElement[]): void => {
    hasUserEdited = true;
    undoStack.push([...sketch.elements]);
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
    sketch = { ...sketch, elements: nextElements };
    renderSvg();
    scheduleAutoSave();
  };

  const undoBtn = makeActionBtn(isEn ? 'Undo' : '撤销', 'data-sketch-undo', () => {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push([...sketch.elements]);
    sketch = { ...sketch, elements: prev };
    renderSvg();
    scheduleAutoSave();
  });

  const redoBtn = makeActionBtn(isEn ? 'Redo' : '重做', 'data-sketch-redo', () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push([...sketch.elements]);
    sketch = { ...sketch, elements: next };
    renderSvg();
    scheduleAutoSave();
  });

  const clearBtn = makeActionBtn(isEn ? 'Clear' : '清空', 'data-sketch-clear', () => {
    if (sketch.elements.length === 0) return;
    commitElements([]);
  });

  const saveBtn = makeActionBtn(isEn ? 'Save SVG' : '保存 SVG', 'data-sketch-save', () => {
    void persistNow();
  });
  saveBtn.classList.add('looma-sketch-btn-primary');

  actionGroup.append(statusLabel, undoBtn, redoBtn, clearBtn, saveBtn);
  toolbar.appendChild(actionGroup);
  root.appendChild(toolbar);

  // Canvas stage
  const stage = document.createElement('div');
  stage.className = 'looma-sketch-stage';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'looma-sketch-svg');
  svg.setAttribute('viewBox', `0 0 ${sketch.width} ${sketch.height}`);
  svg.setAttribute('data-looma-sketch-canvas', 'true');
  stage.appendChild(svg);
  root.appendChild(stage);

  let inlineInput: HTMLInputElement | null = null;
  const removeInlineInput = (): void => {
    if (inlineInput) {
      inlineInput.remove();
      inlineInput = null;
    }
  };

  const syncToolbar = (): void => {
    for (const [id, btn] of toolButtons) {
      btn.classList.toggle('is-active', id === activeTool);
    }
    for (const [hex, btn] of colorButtons) {
      btn.classList.toggle('is-active', hex === activeColor);
    }
    for (const [w, btn] of widthButtons) {
      btn.classList.toggle('is-active', w === activeWidth);
    }
  };

  const renderSvg = (): void => {
    svg.setAttribute('viewBox', `0 0 ${sketch.width} ${sketch.height}`);
    svg.innerHTML = '';

    // Crisp subtle dot grid background
    const bgRect = createSvgEl('rect', {
      x: 0,
      y: 0,
      width: sketch.width,
      height: sketch.height,
      rx: 10,
      fill: sketch.background || '#FFFFFF',
    });
    svg.appendChild(bgRect);

    for (const el of sketch.elements) {
      appendElementNode(svg, el);
    }
    if (draftEl) {
      appendElementNode(svg, draftEl);
    }
    if (sketch.elements.length === 0 && !draftEl) {
      const hint = createSvgEl('text', {
        x: sketch.width / 2,
        y: sketch.height / 2,
        'text-anchor': 'middle',
        fill: '#94A3B8',
        'font-size': 13,
        'font-family': 'Inter, Segoe UI, Microsoft YaHei UI, sans-serif',
      });
      hint.textContent = '直接在此拖拽绘制图形或线条，自动无损保存为标准 .draw.svg';
      svg.appendChild(hint);
    }
  };

  const toSvgCoords = (e: PointerEvent): [number, number] => {
    const rect = svg.getBoundingClientRect();
    const scaleX = rect.width > 0 ? sketch.width / rect.width : 1;
    const scaleY = rect.height > 0 ? sketch.height / rect.height : 1;
    const x = Math.round((e.clientX - rect.left) * scaleX * 10) / 10;
    const y = Math.round((e.clientY - rect.top) * scaleY * 10) / 10;
    return [Math.max(0, Math.min(sketch.width, x)), Math.max(0, Math.min(sketch.height, y))];
  };

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    removeInlineInput();

    const [x, y] = toSvgCoords(e);

    if (activeTool === 'text') {
      const rect = stage.getBoundingClientRect();
      const input = document.createElement('input');
      input.type = 'text';
      input.placeholder = '输入文字后按 Enter…';
      input.className = 'looma-sketch-text-input';
      input.style.left = `${Math.max(8, Math.min(rect.width - 180, e.clientX - rect.left))}px`;
      input.style.top = `${Math.max(8, Math.min(rect.height - 36, e.clientY - rect.top - 14))}px`;
      let committed = false;
      const commitText = (): void => {
        if (committed) return;
        committed = true;
        const val = input.value.trim();
        removeInlineInput();
        if (val) {
          commitElements([
            ...sketch.elements,
            {
              id: `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              type: 'text',
              color: activeColor,
              strokeWidth: activeWidth,
              x1: x,
              y1: y,
              text: val,
            },
          ]);
        }
      };
      input.addEventListener('keydown', (ke) => {
        ke.stopPropagation();
        if (ke.key === 'Enter') {
          ke.preventDefault();
          commitText();
        } else if (ke.key === 'Escape') {
          committed = true;
          removeInlineInput();
        }
      });
      input.addEventListener('blur', commitText);
      stage.appendChild(input);
      inlineInput = input;
      input.focus();
      return;
    }

    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support pointer capture
    }

    const id = `el-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    hasUserEdited = true;
    if (activeTool === 'pen') {
      activePenPoints = [[x, y]];
      activePenD = `M ${x} ${y}`;
      draftEl = {
        id,
        type: 'pen',
        color: activeColor,
        strokeWidth: activeWidth,
        points: activePenPoints,
      };
      // Render base once and append a dedicated live <path> mutated in O(1) on pointermove
      renderSvg();
      const children = svg.children;
      const last = children.length > 0 ? children[children.length - 1] : null;
      activePenPathEl = last instanceof SVGPathElement ? last : null;
      return;
    } else {
      activePenPoints = null;
      activePenPathEl = null;
      draftEl = {
        id,
        type: activeTool,
        color: activeColor,
        strokeWidth: activeWidth,
        x1: x,
        y1: y,
        x2: x,
        y2: y,
      };
    }
    renderSvg();
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (!draftEl) return;
    e.preventDefault();
    const [x, y] = toSvgCoords(e);
    if (draftEl.type === 'pen' && activePenPoints) {
      activePenPoints.push([x, y]);
      activePenD += ` L ${x} ${y}`;
      if (activePenPathEl) {
        activePenPathEl.setAttribute('d', activePenD);
      } else {
        renderSvg();
      }
      return;
    }
    draftEl = { ...draftEl, x2: x, y2: y };
    renderSvg();
  };

  const finishStroke = (): void => {
    if (!draftEl) return;
    const finalized: SketchElement =
      draftEl.type === 'pen' && activePenPoints
        ? { ...draftEl, points: [...activePenPoints] }
        : draftEl;
    draftEl = null;
    activePenPoints = null;
    activePenPathEl = null;
    activePenD = '';
    commitElements([...sketch.elements, finalized]);
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', finishStroke);
  svg.addEventListener('pointercancel', finishStroke);

  syncToolbar();
  renderSvg();

  const dispose = (): void => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (dirty) void opts.onSave(sketch, serializeSketchToSvg(sketch));
    }
    removeInlineInput();
    svg.removeEventListener('pointerdown', onPointerDown);
    svg.removeEventListener('pointermove', onPointerMove);
    svg.removeEventListener('pointerup', finishStroke);
    svg.removeEventListener('pointercancel', finishStroke);
  };

  (root as HTMLElement & { __loomaDispose?: () => void }).__loomaDispose = dispose;

  return {
    element: root,
    loadSketch(next: SketchDocument) {
      sketch = next;
      undoStack = [];
      redoStack = [];
      draftEl = null;
      dirty = false;
      statusLabel.textContent = isEn
        ? `Loaded (${sketch.elements.length} items)`
        : `已加载 (${sketch.elements.length} 图元)`;
      renderSvg();
    },
    getSketch: () => sketch,
    hasLocalEdits: () => hasUserEdited,
    dispose,
  };
}

export { createEmptySketch };
