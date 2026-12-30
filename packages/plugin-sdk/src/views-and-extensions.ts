import type { Disposable } from './disposable.ts';
import type { DocumentRecord } from './document.ts';
import { createServiceToken } from './services.ts';
import type { StyleTokenMap } from './styles.ts';
import type { LayoutBlueprint } from './workbench.ts';

/**
 * Plane D + F11: Generalized Multi-File-Type View Provider (extends IEditorProvider).
 * Multiple providers may attach to the same .md file (Editor, Mindmap, Slides, Whiteboard)
 * or handle specialized files (.draw.svg, .csv, .json).
 */
export interface ViewMountContext {
  readonly container: unknown; // HTMLElement in renderer
  readonly doc: DocumentRecord;
}

export interface IViewProvider {
  readonly id: string;
  readonly pluginId: string;
  readonly displayName: string;
  readonly supportedExtensions: ReadonlyArray<string>;
  readonly priority?: number;
  readonly icon?: string;
  canHandle?(filePath: string | null, doc: DocumentRecord): boolean;
  mount(ctx: ViewMountContext): Disposable;
}

/** Alias preserving compatibility with IEditorProvider naming. */
export type IEditorProvider = IViewProvider;

export interface IViewRegistry {
  register(provider: IViewProvider): Disposable;
  getProvidersForFile(filePath: string | null, doc?: DocumentRecord): ReadonlyArray<IViewProvider>;
  getDefaultProvider(filePath: string | null, doc?: DocumentRecord): IViewProvider | undefined;
  get(id: string): IViewProvider | undefined;
  list(): ReadonlyArray<IViewProvider>;
  onDidChange(listener: () => void): Disposable;
}

/**
 * V1.1-M2: Pluggable Split Preview / Future WYSIWYG Preview-Side Editor Contract
 * & Exact Source-Line Bidirectional Scroll Bridge.
 */
export type SplitPaneRole = 'editor' | 'preview';

export interface PreviewBlockAnchor {
  readonly startLine: number;
  readonly endLine: number;
  /** Top pixel coordinate relative to preview scroll content origin (0 = document top). */
  readonly top: number;
  readonly height: number;
}

export interface EditorLineMetrics {
  readonly line: number;
  readonly top: number;
  readonly height: number;
}

export interface LocateScrollOptions {
  readonly align?: 'top' | 'center';
  readonly smooth?: boolean;
  readonly highlight?: boolean;
  readonly fraction?: number;
}

export interface EditorLocateScrollOptions extends LocateScrollOptions {
  readonly focus?: boolean;
  readonly moveCursor?: boolean;
}

export interface PreviewPaneHandle {
  readonly scrollEl: unknown;
  readonly articleEl: unknown;
  scrollToLine(line: number, options?: LocateScrollOptions): void;
  setScrollTop(scrollTop: number, smooth?: boolean): void;
  setScrollRatio(ratio: number): void;
  getBlockAnchors(): ReadonlyArray<PreviewBlockAnchor>;
  flashLine?(line: number): void;
}

export interface PreviewPaneMountContext {
  readonly container: unknown;
  readonly docId: string;
  readonly docPath: string | null;
  readonly viewMode: 'live' | 'split' | 'source' | 'reading';
  readonly content: string;
  readonly onPreviewHandleChange: (handle: PreviewPaneHandle | null) => void;
  readonly onEditingFocusChange: (editing: boolean) => void;
  readonly onPreviewScroll?: (scrollTop: number) => void;
  readonly onPreviewClick?: (info: {
    readonly line: number;
    readonly endLine: number;
    readonly fraction: number;
  }) => void;
}

export interface PreviewPaneMountInstance extends Disposable {
  update?(next: {
    readonly content: string;
    readonly docPath: string | null;
    readonly viewMode: 'live' | 'split' | 'source' | 'reading';
  }): void;
}

/**
 * Pluggable right-hand preview / WYSIWYG live-editor pane for Split & Reading modes.
 * Any future preview-side live editing plugin can register a higher-priority provider
 * via `ctx.services.register(PreviewPaneProviderToken, impl, { priority: 100 })`
 * without replacing the left CodeMirror editor or rewriting the split container.
 */
export interface IPreviewPaneProvider {
  readonly id: string;
  readonly pluginId: string;
  readonly displayName: string;
  readonly supportsLiveEditing?: boolean;
  mount(ctx: PreviewPaneMountContext): PreviewPaneMountInstance;
}

export interface SplitPaneSnapshot {
  readonly docId: string;
  readonly viewMode: 'live' | 'split' | 'source' | 'reading';
  readonly totalLines: number;
  readonly activeEditingPane: SplitPaneRole | null;
  readonly editorScrollTop: number;
  readonly editorMaxScroll: number;
  readonly editorViewportHeight: number;
  readonly previewScrollTop: number;
  readonly previewMaxScroll: number;
  readonly previewViewportHeight: number;
}

export interface SplitNavigateEvent {
  readonly docId: string;
  readonly line: number;
  readonly source: 'outline' | 'command' | 'click';
  readonly activeEditingPane: SplitPaneRole | null;
  handled: boolean;
}

export interface ISplitScrollBridge {
  getSnapshot(): SplitPaneSnapshot | null;
  getActiveEditingPane(): SplitPaneRole | null;
  reportEditingPane(pane: SplitPaneRole | null): void;
  getEditorLineMetrics(line: number): EditorLineMetrics | null;
  getEditorTopPosition(): {
    readonly line: number;
    readonly fraction: number;
    readonly scrollTop: number;
  } | null;
  getPreviewBlockAnchors(): ReadonlyArray<PreviewBlockAnchor>;
  scrollEditorToY(scrollTop: number, smooth?: boolean): void;
  scrollEditorToLine(line: number, options?: EditorLocateScrollOptions): void;
  scrollPreviewToY(scrollTop: number, smooth?: boolean): void;
  scrollPreviewToLine(line: number, options?: LocateScrollOptions): void;
  setBuiltinSyncSuppressed(suppressed: boolean): Disposable;
  onEditorScroll(
    listener: (info: { readonly docId: string; readonly scrollTop: number }) => void,
  ): Disposable;
  onPreviewScroll(
    listener: (info: { readonly docId: string; readonly scrollTop: number }) => void,
  ): Disposable;
  onEditorClick(
    listener: (info: {
      readonly docId: string;
      readonly line: number;
      readonly fraction: number;
    }) => void,
  ): Disposable;
  onPreviewClick(
    listener: (info: {
      readonly docId: string;
      readonly line: number;
      readonly endLine: number;
      readonly fraction: number;
    }) => void,
  ): Disposable;
  onNavigateToLine(listener: (event: SplitNavigateEvent) => void): Disposable;
  onDidChange(listener: () => void): Disposable;
}

/**
 * F9: Workspace Profiles ("织机配方") — Complete Portable Snapshot.
 */
export interface WorkspaceProfile {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly version: number;
  readonly pinnedShellPluginId: string | null;
  readonly layout: LayoutBlueprint;
  readonly activeThemeId: string | null;
  readonly styleOverrides: StyleTokenMap;
  readonly enabledPlugins: Readonly<Record<string, boolean>>;
}

export interface IProfileService {
  captureCurrent(meta: { id: string; name: string; description?: string }): WorkspaceProfile;
  saveProfile(profile: WorkspaceProfile): void;
  deleteProfile(profileId: string): boolean;
  getProfile(profileId: string): WorkspaceProfile | undefined;
  listProfiles(): ReadonlyArray<WorkspaceProfile>;
  applyProfile(profileId: string): Promise<void>;
  exportProfileJson(profileId: string): string;
  importProfileJson(json: string): WorkspaceProfile;
  onDidChange(listener: () => void): Disposable;
}

/**
 * F10: Shared Incremental Workspace Index Service.
 */
export interface IndexHeading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

export interface IndexedDocumentEntry {
  readonly path: string;
  readonly name: string;
  readonly mtime: number;
  readonly headings: ReadonlyArray<IndexHeading>;
  readonly extracted: Readonly<Record<string, unknown>>;
}

export interface IIndexExtractor<T = unknown> {
  readonly id: string;
  readonly pluginId: string;
  readonly namespace: string;
  extract(content: string, filePath: string): T;
}

export interface IWorkspaceIndexService {
  registerExtractor<T>(extractor: IIndexExtractor<T>): Disposable;
  indexDocument(
    filePath: string,
    name: string,
    content: string,
    mtime: number,
  ): IndexedDocumentEntry;
  removeDocument(filePath: string): void;
  clear(): void;
  getEntry(filePath: string): IndexedDocumentEntry | undefined;
  listEntries(): ReadonlyArray<IndexedDocumentEntry>;
  queryByNamespace<T = unknown>(namespace: string): ReadonlyArray<{ path: string; data: T }>;
  onDidChange(listener: (changedPath?: string) => void): Disposable;
}

/**
 * F11: External `looma://` Deep Link Protocol Router.
 */
export interface ParsedDeepLink {
  readonly rawUrl: string;
  readonly action: 'cmd' | 'open';
  readonly target: string;
  readonly params: Readonly<Record<string, string>>;
}

export interface DeepLinkResult {
  readonly ok: boolean;
  readonly parsed?: ParsedDeepLink;
  readonly result?: unknown;
  readonly error?: string;
}

export interface IDeepLinkService {
  parse(url: string): ParsedDeepLink | null;
  handleUrl(url: string): Promise<DeepLinkResult>;
}

/**
 * Settings Schema Registry (powers builtin.settings-center + F2 visual appearance controls).
 */
export type SettingFieldKind =
  'boolean' | 'number' | 'string' | 'select' | 'color' | 'range' | 'font';

export interface SettingFieldSchema {
  readonly key: string;
  readonly label: string;
  readonly description?: string;
  readonly kind: SettingFieldKind;
  readonly defaultValue: unknown;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly options?: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly styleToken?: string;
}

export interface SettingsSectionSchema {
  readonly id: string;
  readonly pluginId: string;
  readonly title: string;
  readonly order?: number;
  readonly fields: ReadonlyArray<SettingFieldSchema>;
}

export interface ISettingsRegistry {
  registerSection(section: SettingsSectionSchema): Disposable;
  listSections(): ReadonlyArray<SettingsSectionSchema>;
  getValue<T = unknown>(pluginId: string, key: string, defaultValue?: T): T | undefined;
  setValue<T = unknown>(pluginId: string, key: string, value: T): void;
  onDidChange(listener: () => void): Disposable;
}

/**
 * Notification service so plugins never rely on blocking browser dialogs.
 */
export type NotificationLevel = 'info' | 'success' | 'warning' | 'error';

export interface NotificationMessage {
  readonly id: string;
  readonly level: NotificationLevel;
  readonly message: string;
  readonly detail?: string;
  readonly durationMs?: number;
}

export interface INotificationService {
  notify(
    level: NotificationLevel,
    message: string,
    options?: { detail?: string; durationMs?: number },
  ): void;
  onDidNotify(listener: (msg: NotificationMessage) => void): Disposable;
}

/**
 * Reserved Plane D Standard Extension Contracts (V1.0 pure contracts, zero forced impl).
 */
export interface IExportProvider {
  readonly id: string;
  readonly format: string;
  readonly displayName: string;
  readonly extension: string;
  export(doc: DocumentRecord, targetPath: string): Promise<void>;
}

export interface II18nProvider {
  readonly locale: string;
  readonly displayName: string;
  readonly messages: Readonly<Record<string, string>>;
}

export interface II18nService {
  registerLocale(provider: II18nProvider, pluginId: string): Disposable;
  setLocale(locale: string): void;
  getLocale(): string;
  listLocales(): ReadonlyArray<{ locale: string; displayName: string }>;
  t(key: string, params?: Record<string, string | number>): string;
  onDidChange(listener: (locale: string) => void): Disposable;
}

export interface IAIProvider {
  readonly id: string;
  readonly displayName: string;
  complete(
    prompt: string,
    options?: { systemPrompt?: string; signal?: AbortSignal },
  ): AsyncIterable<string>;
}

export const ExportProviderToken = createServiceToken<IExportProvider>('looma.export.provider');
export const I18nServiceToken = createServiceToken<II18nService>('looma.i18n');
export const AIProviderToken = createServiceToken<IAIProvider>('looma.ai.provider');
export const NotificationServiceToken =
  createServiceToken<INotificationService>('looma.notifications');
export const SettingsRegistryToken =
  createServiceToken<ISettingsRegistry>('looma.settings.registry');
export const ViewRegistryToken = createServiceToken<IViewRegistry>('looma.view.registry');
export const ProfileServiceToken = createServiceToken<IProfileService>('looma.profiles');
export const WorkspaceIndexToken =
  createServiceToken<IWorkspaceIndexService>('looma.workspace.index');
export const DeepLinkServiceToken = createServiceToken<IDeepLinkService>('looma.deeplink');
export const PreviewPaneProviderToken = createServiceToken<IPreviewPaneProvider>(
  'looma.editor.preview-pane',
);
export const SplitScrollBridgeToken = createServiceToken<ISplitScrollBridge>(
  'looma.editor.split-scroll',
);
