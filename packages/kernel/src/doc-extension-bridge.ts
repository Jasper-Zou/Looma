import {
  toDisposable,
  type Disposable,
  type DocumentTransaction,
  type GutterAction,
  type IBlockWidgetProvider,
  type IContextKeyService,
  type IDocumentExtensionRegistry,
  type IDocumentService,
  type IGutterActionProvider,
  type IInlineWidgetProvider,
  type IMarkdownPipeline,
  type IMarkdownPipelineHook,
  type ISelectionBubbleItem,
  type ISlashMenuItem,
  type MarkdownPipelineContext,
  type MarkdownPipelineStage,
  type ResolvedBlockWidget,
  type ResolvedInlineWidget,
  type WidgetConflictRecord,
} from '@looma/plugin-sdk';

function rangesOverlap(aFrom: number, aTo: number, bFrom: number, bTo: number): boolean {
  return aFrom < bTo && bFrom < aTo;
}

/**
 * Plane C: Document Extension Bridge with F3 Deterministic Range-Overlap Arbitration
 * and Unified Transaction Dispatch.
 */
export class DocExtensionBridge implements IDocumentExtensionRegistry {
  private readonly blockProviders: IBlockWidgetProvider[] = [];
  private readonly inlineProviders: IInlineWidgetProvider[] = [];
  private readonly slashItems: ISlashMenuItem[] = [];
  private readonly bubbleItems: ISelectionBubbleItem[] = [];
  private readonly gutterProviders: IGutterActionProvider[] = [];
  private customDispatcher: ((tx: DocumentTransaction) => void) | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly contextKeys: IContextKeyService,
    private readonly documents: IDocumentService,
  ) {}

  registerBlockWidget(provider: IBlockWidgetProvider): Disposable {
    this.blockProviders.push(provider);
    this.notify();
    return toDisposable(() => {
      const idx = this.blockProviders.indexOf(provider);
      if (idx >= 0) {
        this.blockProviders.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerInlineWidget(provider: IInlineWidgetProvider): Disposable {
    this.inlineProviders.push(provider);
    this.notify();
    return toDisposable(() => {
      const idx = this.inlineProviders.indexOf(provider);
      if (idx >= 0) {
        this.inlineProviders.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerSlashMenuItem(item: ISlashMenuItem): Disposable {
    this.slashItems.push(item);
    this.notify();
    return toDisposable(() => {
      const idx = this.slashItems.indexOf(item);
      if (idx >= 0) {
        this.slashItems.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerSelectionBubbleItem(item: ISelectionBubbleItem): Disposable {
    this.bubbleItems.push(item);
    this.notify();
    return toDisposable(() => {
      const idx = this.bubbleItems.indexOf(item);
      if (idx >= 0) {
        this.bubbleItems.splice(idx, 1);
        this.notify();
      }
    });
  }

  registerGutterActionProvider(provider: IGutterActionProvider): Disposable {
    this.gutterProviders.push(provider);
    this.notify();
    return toDisposable(() => {
      const idx = this.gutterProviders.indexOf(provider);
      if (idx >= 0) {
        this.gutterProviders.splice(idx, 1);
        this.notify();
      }
    });
  }

  resolveBlockWidgets(
    docText: string,
    docPath: string | null,
  ): {
    readonly widgets: ReadonlyArray<ResolvedBlockWidget>;
    readonly conflicts: ReadonlyArray<WidgetConflictRecord>;
  } {
    const sortedProviders = [...this.blockProviders].sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );
    const accepted: ResolvedBlockWidget[] = [];
    const conflicts: WidgetConflictRecord[] = [];

    for (const provider of sortedProviders) {
      let matches;
      try {
        matches = provider.match(docText, docPath);
      } catch {
        continue;
      }

      for (const match of matches) {
        if (match.to <= match.from) continue;
        const conflicting = accepted.find(
          (item) =>
            (item.provider.exclusive !== false || provider.exclusive !== false) &&
            rangesOverlap(item.match.from, item.match.to, match.from, match.to),
        );
        if (conflicting) {
          conflicts.push({
            kind: 'block',
            winnerProviderId: conflicting.provider.id,
            droppedProviderId: provider.id,
            range: { from: match.from, to: match.to },
          });
          continue;
        }
        accepted.push({ provider, match });
      }
    }

    accepted.sort((a, b) => a.match.from - b.match.from);
    return { widgets: accepted, conflicts };
  }

  resolveInlineWidgets(
    lineText: string,
    lineFrom: number,
  ): {
    readonly widgets: ReadonlyArray<ResolvedInlineWidget>;
    readonly conflicts: ReadonlyArray<WidgetConflictRecord>;
  } {
    const sortedProviders = [...this.inlineProviders].sort(
      (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );
    const accepted: ResolvedInlineWidget[] = [];
    const conflicts: WidgetConflictRecord[] = [];

    for (const provider of sortedProviders) {
      let matches;
      try {
        matches = provider.matchLine(lineText, lineFrom);
      } catch {
        continue;
      }

      for (const match of matches) {
        if (match.to <= match.from) continue;
        const conflicting = accepted.find(
          (item) =>
            (item.provider.exclusive !== false || provider.exclusive !== false) &&
            rangesOverlap(item.match.from, item.match.to, match.from, match.to),
        );
        if (conflicting) {
          conflicts.push({
            kind: 'inline',
            winnerProviderId: conflicting.provider.id,
            droppedProviderId: provider.id,
            range: { from: match.from, to: match.to },
          });
          continue;
        }
        accepted.push({ provider, match });
      }
    }

    accepted.sort((a, b) => a.match.from - b.match.from);
    return { widgets: accepted, conflicts };
  }

  getSlashMenuItems(query?: string): ReadonlyArray<ISlashMenuItem> {
    const q = (query ?? '').trim().toLowerCase();
    return this.slashItems
      .filter((item) => this.contextKeys.evaluate(item.when))
      .filter((item) => {
        if (!q) return true;
        return (
          item.label.toLowerCase().includes(q) ||
          item.keywords.some((kw) => kw.toLowerCase().includes(q)) ||
          (item.description?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  getSelectionBubbleItems(): ReadonlyArray<ISelectionBubbleItem> {
    return this.bubbleItems
      .filter((item) => this.contextKeys.evaluate(item.when))
      .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  getGutterActions(
    lineNumber: number,
    lineText: string,
    docId: string,
  ): ReadonlyArray<GutterAction> {
    const actions: GutterAction[] = [];
    for (const provider of this.gutterProviders) {
      if (!this.contextKeys.evaluate(provider.when)) continue;
      try {
        actions.push(...provider.getLineActions(lineNumber, lineText, docId));
      } catch {
        // Isolate failing gutter providers
      }
    }
    return actions;
  }

  setTransactionDispatcher(dispatcher: (tx: DocumentTransaction) => void): Disposable {
    this.customDispatcher = dispatcher;
    return toDisposable(() => {
      if (this.customDispatcher === dispatcher) {
        this.customDispatcher = null;
      }
    });
  }

  dispatchTransaction(tx: DocumentTransaction): void {
    if (this.customDispatcher) {
      this.customDispatcher(tx);
    } else {
      this.documents.applyTransaction(tx);
    }
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}

/**
 * F5: Strict Standard CommonMark / GFM Multi-Stage Markdown Pipeline.
 * By default zero non-standard transforms are installed; plugins register hooks
 * cleanly into ordered stages without corrupting raw Markdown files.
 */
export class MarkdownPipeline implements IMarkdownPipeline {
  private readonly hooks: IMarkdownPipelineHook[] = [];
  private readonly listeners = new Set<() => void>();

  registerHook(hook: IMarkdownPipelineHook): Disposable {
    this.hooks.push(hook);
    this.notify();
    return toDisposable(() => {
      const idx = this.hooks.indexOf(hook);
      if (idx >= 0) {
        this.hooks.splice(idx, 1);
        this.notify();
      }
    });
  }

  getHooks(stage: MarkdownPipelineStage): ReadonlyArray<IMarkdownPipelineHook> {
    return this.hooks
      .filter((h) => h.stage === stage)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  runStage(
    stage: MarkdownPipelineStage,
    input: string,
    ctx?: Partial<MarkdownPipelineContext>,
  ): string {
    const pipelineCtx: MarkdownPipelineContext = {
      docId: ctx?.docId,
      docPath: ctx?.docPath ?? null,
      meta: ctx?.meta ?? {},
    };
    let output = input;
    for (const hook of this.getHooks(stage)) {
      try {
        output = hook.transform(output, pipelineCtx);
      } catch {
        // Isolate failing hook so rendering still succeeds
      }
    }
    return output;
  }

  onDidChange(listener: () => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
