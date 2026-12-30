import React, { useState } from 'react';
import { Download, Keyboard, Layers, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import {
  DesktopBridgeToken,
  ModalHostToken,
  type IPlugin,
  type PluginContext,
  type PluginManifest,
  type SettingFieldSchema,
  type StyleTokenName,
  type ThemeMode,
  type WorkspaceProfile,
} from '@looma/plugin-sdk';
import { DEFAULT_THEME_ID, LOOMA_PALETTES, useLoomaRevision } from '@looma/ui-kit';

export const manifest: PluginManifest = {
  id: 'builtin.settings-center',
  name: '统一设置中心与织机配方',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.tsx',
  description: '动态聚合各插件配置分组、F2 外观微调滑块与 F9 织机配方工作空间快照导入导出',
  author: 'Looma Core',
  capabilities: ['ui.slot'],
  essentialInSafeMode: true,
};

function parseNumericToken(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function ProfilesPanel({ ctx }: { readonly ctx: PluginContext }): React.ReactElement {
  useLoomaRevision((cb) => ctx.profiles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const [name, setName] = useState('');
  const [importJson, setImportJson] = useState('');
  const [exportedJson, setExportedJson] = useState('');
  const profiles = ctx.profiles.listProfiles();

  const saveCurrent = (): void => {
    const label = name.trim() || `配方 ${profiles.length + 1}`;
    const id = `profile-${Date.now()}`;
    const snap = ctx.profiles.captureCurrent({
      id,
      name: label,
      description: `包含当前外壳、布局、主题、字体/面板微调与插件启停状态`,
    });
    ctx.profiles.saveProfile(snap);
    ctx.config.set('savedProfiles', ctx.profiles.listProfiles());
    setName('');
    ctx.notifications.notify('success', `已保存织机配方「${label}」`);
  };

  return (
    <div className="flex flex-col gap-4" data-looma-profiles="true">
      <div>
        <h3 className="text-sm font-semibold">
          {tr('profiles.title', '织机配方（Workspace Profiles · F9）')}
        </h3>
        <p className="mt-1 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
          {tr(
            'profiles.desc',
            '一键保存、切换或 JSON 分享你的「整窗外壳 + 面板布局 + 主题色系 + 文字/面板尺寸微调 + 启用插件列表」。',
          )}
        </p>
      </div>

      <div className="flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={tr('profiles.placeholder', '输入新配方名称（如：专注写作 / 技术文档）')}
          className="min-w-0 flex-1 rounded-md px-3 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
          }}
        />
        <button
          type="button"
          onClick={saveCurrent}
          className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium"
          style={{ background: 'var(--looma-accent)', color: 'var(--looma-accent-fg)' }}
        >
          <Save size={13} /> {tr('profiles.saveBtn', '保存当前状态为配方')}
        </button>
      </div>

      <div className="flex flex-col gap-2">
        {profiles.length === 0 ? (
          <div
            className="rounded-lg p-4 text-center text-xs"
            style={{
              background: 'var(--looma-bg-sidebar)',
              color: 'var(--looma-fg-muted)',
            }}
          >
            {tr(
              'profiles.empty',
              '尚未保存任何配方。调整好主题、字号、布局或外壳后点击上方按钮即可保存。',
            )}
          </div>
        ) : (
          profiles.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-lg px-3 py-2.5 text-xs"
              style={{
                background: 'var(--looma-bg-canvas)',
                border: '1px solid var(--looma-border-subtle)',
              }}
            >
              <div className="min-w-0">
                <div className="font-medium">{p.name}</div>
                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--looma-fg-muted)' }}>
                  主题：{p.activeThemeId ?? '默认'} · 外壳置顶：{p.pinnedShellPluginId ?? '自动'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await ctx.profiles.applyProfile(p.id);
                    ctx.notifications.notify('success', `已应用配方「${p.name}」`);
                  }}
                  className="rounded px-2.5 py-1 text-[11px] font-medium"
                  style={{ background: 'var(--looma-accent-soft)', color: 'var(--looma-accent)' }}
                >
                  {tr('profiles.apply', '应用')}
                </button>
                <button
                  type="button"
                  title="导出 JSON"
                  onClick={() => setExportedJson(ctx.profiles.exportProfileJson(p.id))}
                  className="rounded p-1.5 hover:bg-[var(--looma-bg-hover)]"
                >
                  <Download size={13} />
                </button>
                <button
                  type="button"
                  title="删除配方"
                  onClick={() => {
                    ctx.profiles.deleteProfile(p.id);
                    ctx.config.set('savedProfiles', ctx.profiles.listProfiles());
                  }}
                  className="rounded p-1.5 hover:bg-[var(--looma-bg-hover)]"
                  style={{ color: 'var(--looma-danger)' }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {exportedJson && (
        <div className="flex flex-col gap-1">
          <div className="text-[11px] font-medium" style={{ color: 'var(--looma-fg-secondary)' }}>
            导出的配方 JSON（可复制分享）：
          </div>
          <textarea
            readOnly
            rows={5}
            value={exportedJson}
            className="w-full rounded-md p-2 font-mono text-[11px] outline-none"
            style={{
              background: 'var(--looma-bg-canvas)',
              border: '1px solid var(--looma-border-subtle)',
              color: 'var(--looma-fg-primary)',
            }}
          />
        </div>
      )}

      <div
        className="flex flex-col gap-1.5 pt-2"
        style={{ borderTop: '1px solid var(--looma-border-subtle)' }}
      >
        <div className="text-[11px] font-medium" style={{ color: 'var(--looma-fg-secondary)' }}>
          {tr('profiles.importLabel', '从 JSON 导入配方：')}
        </div>
        <textarea
          rows={3}
          value={importJson}
          onChange={(e) => setImportJson(e.target.value)}
          placeholder="粘贴 .looma-profile.json 内容…"
          className="w-full rounded-md p-2 font-mono text-[11px] outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
          }}
        />
        <div>
          <button
            type="button"
            onClick={() => {
              try {
                const imported = ctx.profiles.importProfileJson(importJson);
                ctx.config.set('savedProfiles', ctx.profiles.listProfiles());
                setImportJson('');
                ctx.notifications.notify('success', `已导入配方「${imported.name}」`);
              } catch (err) {
                ctx.notifications.notify(
                  'error',
                  `导入失败：${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium"
            style={{
              background: 'var(--looma-bg-sidebar)',
              border: '1px solid var(--looma-border-subtle)',
            }}
          >
            <Upload size={12} /> {tr('profiles.importBtn', '导入配方')}
          </button>
        </div>
      </div>
    </div>
  );
}

function SettingsCenterModal({
  ctx,
  close,
}: {
  readonly ctx: PluginContext;
  readonly close: () => void;
}): React.ReactElement {
  useLoomaRevision((cb) => ctx.settings.onDidChange(cb));
  useLoomaRevision((cb) => ctx.styles.onDidChange(cb));
  useLoomaRevision((cb) => ctx.i18n.onDidChange(cb));

  const isEn = ctx.i18n.getLocale().startsWith('en');
  const tr = (key: string, fallback: string): string => {
    const val = ctx.i18n.t(key);
    return val === key ? fallback : val;
  };
  const modeLabel = (mode: ThemeMode): string =>
    isEn
      ? mode === 'light'
        ? 'Light'
        : mode === 'dark'
          ? 'Dark'
          : 'Eye-Care'
      : mode === 'light'
        ? '浅色 Light'
        : mode === 'dark'
          ? '深色 Dark'
          : '护眼 Eye-Care';

  const sections = ctx.settings.listSections();
  const [activeTab, setActiveTab] = useState<string>(() => sections[0]?.id ?? '__profiles');

  const currentSection = sections.find((s) => s.id === activeTab);

  const renderField = (pluginId: string, field: SettingFieldSchema): React.ReactNode => {
    const tokenName = field.styleToken as StyleTokenName | undefined;
    const rawValue = tokenName
      ? ctx.styles.getToken(tokenName)
      : ctx.settings.getValue(pluginId, field.key, field.defaultValue);

    const updateVal = (val: unknown): void => {
      if (tokenName) {
        const strVal =
          val === null || val === ''
            ? null
            : typeof val === 'number' && field.unit
              ? `${val}${field.unit}`
              : String(val);
        ctx.styles.setUserOverride(tokenName, strVal);
      } else {
        ctx.settings.setValue(pluginId, field.key, val);
      }
    };

    if (field.kind === 'boolean') {
      const checked = Boolean(rawValue ?? field.defaultValue);
      return (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => updateVal(!checked)}
          className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors"
          style={{
            background: checked ? 'var(--looma-accent)' : 'var(--looma-border-strong)',
          }}
        >
          <span
            className="inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform"
            style={{ transform: checked ? 'translateX(22px)' : 'translateX(4px)' }}
          />
        </button>
      );
    }

    if (field.kind === 'select') {
      const val = String(rawValue ?? field.defaultValue ?? '');
      // Dynamically aggregate third-party theme presets alongside the 18 built-in presets (Fixes P2-4)
      const options =
        field.key === 'activeThemeId'
          ? ctx.styles.getThemePresets().map((p) => {
              const builtinPal = LOOMA_PALETTES.find((pal) => pal.id === p.paletteId);
              const label =
                builtinPal && p.id === `${builtinPal.id}.${p.mode}`
                  ? `${isEn ? builtinPal.name : builtinPal.nameZh} · ${modeLabel(p.mode)}`
                  : p.name;
              return { value: p.id, label };
            })
          : (field.options ?? []);
      return (
        <select
          value={val}
          onChange={(e) => updateVal(e.target.value)}
          className="rounded-lg px-3 py-1.5 text-sm outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
          }}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {field.key === 'activeThemeId'
                ? opt.label
                : tr(`settings.option.${field.key}.${opt.value}`, opt.label)}
            </option>
          ))}
        </select>
      );
    }

    if (field.kind === 'range') {
      const min = field.min ?? 0;
      const max = field.max ?? 100;
      const num = parseNumericToken(
        typeof rawValue === 'string' ? rawValue : String(rawValue ?? ''),
        Number(field.defaultValue ?? 0),
      );
      return (
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={min}
            max={max}
            step={field.step ?? 1}
            value={num}
            onChange={(e) => updateVal(Number(e.target.value))}
            className="looma-slider w-44"
          />
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={min}
              max={max}
              step={field.step ?? 1}
              value={num}
              onChange={(e) => {
                if (e.target.value.trim() === '') return;
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed)) {
                  const clamped = Math.max(min, Math.min(max, parsed));
                  updateVal(clamped);
                }
              }}
              className="w-16 rounded-md px-2 py-1 text-right font-mono text-xs outline-none"
              style={{
                background: 'var(--looma-bg-canvas)',
                border: '1px solid var(--looma-border-strong)',
                color: 'var(--looma-accent)',
              }}
            />
            {field.unit && (
              <span className="text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                {field.unit}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (field.kind === 'number') {
      const min = field.min;
      const max = field.max;
      const num = parseNumericToken(
        typeof rawValue === 'string' ? rawValue : String(rawValue ?? ''),
        Number(field.defaultValue ?? 0),
      );
      return (
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            min={min}
            max={max}
            step={field.step ?? 1}
            value={num}
            onChange={(e) => {
              if (e.target.value.trim() === '') return;
              const parsed = Number(e.target.value);
              if (!Number.isFinite(parsed)) return;
              let clamped = parsed;
              if (typeof min === 'number') clamped = Math.max(min, clamped);
              if (typeof max === 'number') clamped = Math.min(max, clamped);
              updateVal(clamped);
            }}
            className="w-24 rounded-md px-2.5 py-1 text-right font-mono text-xs outline-none"
            style={{
              background: 'var(--looma-bg-canvas)',
              border: '1px solid var(--looma-border-strong)',
              color: 'var(--looma-fg-primary)',
            }}
          />
          {field.unit && (
            <span className="text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
              {field.unit}
            </span>
          )}
        </div>
      );
    }

    if (field.kind === 'font') {
      const fontVal = String(rawValue ?? field.defaultValue ?? '');
      return (
        <input
          type="text"
          value={fontVal}
          onChange={(e) => updateVal(e.target.value)}
          placeholder='Inter, "Noto Sans SC", sans-serif'
          className="w-64 rounded-md px-2.5 py-1.5 text-xs outline-none"
          style={{
            background: 'var(--looma-bg-canvas)',
            border: '1px solid var(--looma-border-strong)',
            color: 'var(--looma-fg-primary)',
            fontFamily: fontVal || undefined,
          }}
        />
      );
    }

    if (field.kind === 'color') {
      const overrides = ctx.styles.getUserOverrides();
      const hasOverride = Boolean(tokenName && overrides[tokenName]);
      const currentHex =
        typeof rawValue === 'string' && /^#[0-9a-fA-F]{6}$/.test(rawValue) ? rawValue : '#5E6AD2';
      return (
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={currentHex}
            onChange={(e) => updateVal(e.target.value)}
            className="h-7 w-10 cursor-pointer rounded border-0 bg-transparent"
          />
          <span className="font-mono text-[11px]" style={{ color: 'var(--looma-fg-muted)' }}>
            {hasOverride ? currentHex : tr('settings.followTheme', '跟随主题')}
          </span>
          {hasOverride && (
            <button
              type="button"
              onClick={() => updateVal(null)}
              className="rounded px-1.5 py-0.5 text-[10px] hover:bg-[var(--looma-bg-hover)]"
              style={{ color: 'var(--looma-fg-muted)' }}
            >
              {tr('settings.reset', '还原')}
            </button>
          )}
        </div>
      );
    }

    const strVal = String(rawValue ?? field.defaultValue ?? '');
    return (
      <textarea
        rows={field.key === 'customCss' ? 4 : 1}
        value={strVal}
        onChange={(e) => updateVal(e.target.value)}
        placeholder={
          field.key === 'customCss' ? '/* 示例：.cm-content { letter-spacing: 0.02em; } */' : ''
        }
        className="w-full max-w-sm rounded-md px-2.5 py-1.5 font-mono text-xs outline-none"
        style={{
          background: 'var(--looma-bg-canvas)',
          border: '1px solid var(--looma-border-strong)',
          color: 'var(--looma-fg-primary)',
        }}
      />
    );
  };

  return (
    <div className="flex h-[62vh] overflow-hidden" data-looma-settings="true">
      {/* Left Navigation */}
      <nav
        className="flex w-48 shrink-0 flex-col justify-between p-2"
        style={{
          background: 'var(--looma-bg-sidebar)',
          borderRight: '1px solid var(--looma-border-subtle)',
        }}
      >
        <div className="flex flex-col gap-1">
          {sections.map((sec) => {
            const active = activeTab === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveTab(sec.id)}
                className="rounded-md px-3 py-2 text-left text-xs font-medium transition-colors"
                style={{
                  background: active ? 'var(--looma-accent-soft)' : 'transparent',
                  color: active ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
                }}
              >
                {tr(`settings.section.${sec.id}`, sec.title)}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setActiveTab('__profiles')}
            className="flex items-center gap-1.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors"
            style={{
              background: activeTab === '__profiles' ? 'var(--looma-accent-soft)' : 'transparent',
              color:
                activeTab === '__profiles' ? 'var(--looma-accent)' : 'var(--looma-fg-secondary)',
            }}
          >
            <Layers size={13} /> {tr('settings.profiles', '织机配方 (Profiles)')}
          </button>
        </div>

        <div
          className="flex flex-col gap-1 pt-2"
          style={{ borderTop: '1px solid var(--looma-border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => {
              close();
              void ctx.commands.execute('keybindings.open');
            }}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-left text-xs hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Keyboard size={13} /> {tr('settings.keybindings', '快捷键设置…')}
          </button>
          <button
            type="button"
            onClick={async () => {
              const cssText = ctx.styles.exportCssText();
              const desktop = ctx.services.tryGet(DesktopBridgeToken);
              if (desktop) await desktop.writeClipboardText(cssText);
              else if (typeof navigator !== 'undefined' && navigator.clipboard) {
                await navigator.clipboard.writeText(cssText);
              }
              ctx.notifications.notify('success', '已复制当前主题 CSS Token 导出文本到剪贴板');
            }}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-left text-xs hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-secondary)' }}
          >
            <Download size={13} /> {tr('settings.exportCss', '导出主题 CSS')}
          </button>
          <button
            type="button"
            onClick={() => void ctx.commands.execute('theme.resetAppearance')}
            className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-left text-xs hover:bg-[var(--looma-bg-hover)]"
            style={{ color: 'var(--looma-fg-muted)' }}
          >
            <RotateCcw size={13} /> {tr('settings.resetAppearance', '重置外观微调')}
          </button>
        </div>
      </nav>

      {/* Right Fields Area */}
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        {activeTab === '__profiles' ? (
          <ProfilesPanel ctx={ctx} />
        ) : currentSection ? (
          <div className="flex flex-col gap-5">
            <div
              className="flex items-center justify-between pb-2.5"
              style={{ borderBottom: '1px solid var(--looma-border-subtle)' }}
            >
              <h3 className="text-base font-semibold">
                {tr(`settings.section.${currentSection.id}`, currentSection.title)}
              </h3>
              <span className="font-mono text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                {currentSection.pluginId}
              </span>
            </div>

            {currentSection.id === 'section.appearance' &&
              (() => {
                const allPresets = ctx.styles.getThemePresets();
                const curId = ctx.styles.getActiveThemeId() ?? DEFAULT_THEME_ID;
                const curPreset = allPresets.find((p) => p.id === curId);
                const curGroupKey = curPreset?.paletteId ?? curPreset?.id ?? 'obsidian-indigo';
                const curMode: ThemeMode = curPreset?.mode ?? 'light';

                // Derive swatches dynamically from registered theme presets so third-party themes appear automatically
                const groups = new Map<
                  string,
                  {
                    id: string;
                    label: string;
                    accent: string;
                    presets: typeof allPresets;
                  }
                >();
                for (const preset of allPresets) {
                  const gKey = preset.paletteId ?? preset.id;
                  const existing = groups.get(gKey);
                  if (existing) {
                    (existing.presets as Array<(typeof allPresets)[number]>).push(preset);
                    continue;
                  }
                  const builtinMeta = LOOMA_PALETTES.find((pal) => pal.id === gKey);
                  groups.set(gKey, {
                    id: gKey,
                    label: builtinMeta
                      ? isEn
                        ? builtinMeta.name
                        : builtinMeta.nameZh
                      : preset.name,
                    accent:
                      builtinMeta?.previewAccent ?? preset.tokens['--looma-accent'] ?? '#5E6AD2',
                    presets: [preset],
                  });
                }

                return (
                  <div
                    className="grid grid-cols-3 gap-2 rounded-xl p-3"
                    style={{
                      background: 'var(--looma-bg-sidebar)',
                      border: '1px solid var(--looma-border-subtle)',
                    }}
                  >
                    {Array.from(groups.values()).map((group) => {
                      const active = group.id === curGroupKey;
                      const targetPreset =
                        group.presets.find((p) => p.mode === curMode) ?? group.presets[0];
                      return (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => {
                            if (targetPreset) ctx.styles.setActiveTheme(targetPreset.id);
                          }}
                          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-all"
                          style={{
                            background: active ? 'var(--looma-bg-elevated)' : 'transparent',
                            border: `1px solid ${active ? 'var(--looma-accent)' : 'transparent'}`,
                            color: active ? 'var(--looma-accent)' : 'var(--looma-fg-primary)',
                          }}
                        >
                          <span
                            className="h-3.5 w-3.5 shrink-0 rounded-full"
                            style={{ background: group.accent }}
                          />
                          <span className="truncate">{group.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

            {currentSection.fields.map((field) => (
              <div
                key={field.key}
                className="flex flex-wrap items-center justify-between gap-3 py-1"
              >
                <div className="min-w-[200px] flex-1">
                  <div className="text-sm font-medium">
                    {tr(`settings.field.${field.key}`, field.label)}
                  </div>
                  {field.description && (
                    <div className="mt-0.5 text-xs" style={{ color: 'var(--looma-fg-muted)' }}>
                      {tr(`settings.desc.${field.key}`, field.description)}
                    </div>
                  )}
                </div>
                <div>{renderField(currentSection.pluginId, field)}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    // Restore saved Workspace Profiles
    const savedProfiles = ctx.config.get<WorkspaceProfile[]>('savedProfiles');
    if (Array.isArray(savedProfiles)) {
      for (const p of savedProfiles) {
        if (p && typeof p.id === 'string') ctx.profiles.saveProfile(p);
      }
    }

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'settings.open',
          title: '打开设置中心',
          category: '设置',
          defaultKeybinding: 'CmdOrCtrl+,',
        },
        () => {
          const modalHost = ctx.services.tryGet(ModalHostToken);
          const modalTitle = ctx.i18n.t('settings.title');
          modalHost?.open({
            id: 'modal.settings-center',
            title: modalTitle === 'settings.title' ? '设置中心' : modalTitle,
            width: 'lg',
            render: (close) => <SettingsCenterModal ctx={ctx} close={close} />,
          });
        },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.keybindings.registerDefault('settings.open', 'CmdOrCtrl+,', { pluginId: manifest.id }),
    );
  },
};
