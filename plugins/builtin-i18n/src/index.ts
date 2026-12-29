import type { IPlugin, PluginContext, PluginManifest } from '@looma/plugin-sdk';

export const manifest: PluginManifest = {
  id: 'builtin.i18n',
  name: '双语国际化语言包 (zh-CN / English)',
  version: '1.0.0',
  apiVersion: '^1.0.0',
  kind: 'builtin',
  main: 'src/index.ts',
  description: '提供简体中文与 English 界面双语包及实时切换能力',
  author: 'Looma Core',
  capabilities: ['ui.slot'],
  essentialInSafeMode: true,
};

const ZH_CN: Record<string, string> = {
  'app.tagline': '用插件自由编织你的个人写作空间与交互式活文档',
  'file.new': '新建文档',
  'file.open': '打开文件',
  'file.openFolder': '打开文件夹',
  'file.save': '保存',
  'file.saveAs': '另存为',
  'file.close': '关闭文档',
  'file.reload': '重新加载',
  'sidebar.openFiles': '已打开',
  'sidebar.folder': '文件夹',
  'sidebar.outline': '大纲',
  'sidebar.emptyOpen': '暂无打开的文档',
  'sidebar.emptyFolder': '未打开文件夹',
  'sidebar.emptyOutline': '当前文档暂无标题',
  'sidebar.searchPlaceholder': '过滤文件名或全文检索…',
  'view.live': '实时预览',
  'view.split': '左右分屏',
  'view.source': '纯源码',
  'view.reading': '纯阅读',
  'cmd.palette': '命令面板',
  'cmd.quickOpen': '快速打开文件',
  'settings.title': '设置中心',
  'plugins.title': '插件管理中心',
  'find.placeholder': '查找内容…',
  'replace.placeholder': '替换为…',
  'theme.light': '浅色',
  'theme.dark': '深色',
  'theme.eyecare': '护眼',
  'status.words': '字',
  'status.lines': '行',
  'status.plugins': '插件',
  'status.portable': '便携模式',
  'status.installed': '标准模式',
  'widget.source': '源码',
  'zen.badge': 'Zen 禅模式',
  'zen.exit': '退出禅模式',
  'zen.empty': '沉浸式纯写作空间',
  'actions.header': '⚡ 活文档交互操作栏（点击触发命令或原地事务更新，可 Ctrl+Z 撤销）',
  'status.pill.TODO': '○ 待办 TODO',
  'status.pill.DOING': '◔ 进行中 DOING',
  'status.pill.DONE': '● 已完成 DONE',
  'status.pill.BLOCKED': '✕ 已阻塞 BLOCKED',
  'settings.section.section.i18n': '语言 / Language',
  'settings.section.section.appearance': '外观与排版微调',
  'settings.section.section.editor': '编辑器行为',
  'settings.section.section.session': '文件与会话守护',
  'settings.profiles': '织机配方 (Profiles)',
  'settings.keybindings': '快捷键设置…',
  'settings.exportCss': '导出主题 CSS',
  'settings.resetAppearance': '重置外观微调',
  'settings.followTheme': '跟随主题',
  'settings.reset': '还原',
  'settings.field.activeThemeId': '主题色系与明暗模式（6 色系 × 3 模式）',
  'settings.desc.activeThemeId': '内置 18 套预设主题，任何第三方插件主题也会自动汇总在此',
  'settings.field.token:--looma-font-size-editor': '正文字号（支持 11px – 36px 超宽调节）',
  'settings.desc.token:--looma-font-size-editor':
    '也可用 Ctrl+= / Ctrl+- / Ctrl+0 快捷缩放，或直接在右侧输入数字',
  'settings.field.token:--looma-font-size-ui': '整体界面字号（支持 11px – 24px 全局缩放）',
  'settings.desc.token:--looma-font-size-ui':
    '按比例实时缩放侧栏、标题栏、按钮、菜单与弹窗的全部文字与控件',
  'settings.field.token:--looma-line-height': '正文行高',
  'settings.field.token:--looma-editor-max-width': '正文阅读版心宽度',
  'settings.field.token:--looma-heading-scale-h1': '一级标题（H1）字号倍率',
  'settings.field.token:--looma-radius-lg': '主画布与弹窗圆角',
  'settings.field.token:--looma-titlebar-height': '顶部标题栏高度',
  'settings.field.token:--looma-fg-primary': '正文文字颜色（覆盖当前主题）',
  'settings.field.token:--looma-accent': '全局强调色（覆盖当前主题）',
  'settings.field.token:--looma-bg-canvas': '主画布背景色（覆盖当前主题）',
  'settings.field.token:--looma-bg-sidebar': '外框与侧栏背景色（覆盖当前主题）',
  'settings.field.customCss': '自定义 CSS（Layer 4 最高优先级）',
  'welcome.newDesc': '纯净标准 Markdown 空白文稿',
  'welcome.openDesc': '打开本地 .md / 文本文件',
  'welcome.folderDesc': '载入笔记目录并开启全文检索',
  'welcome.paletteDesc': '搜索全部命令、插件与配方',
  'topbar.searchHint': '搜索命令或打开文件…',
  'find.replace': '替换',
  'find.replaceAll': '全部替换',
  'find.invalid': '无效',
  'palette.placeholder': '输入命令名称或关键词搜索…',
  'palette.empty': '未找到匹配的命令',
  'palette.count': '条命令',
  'quickOpen.placeholder': '输入文件名快速跳转…',
  'quickOpen.unsaved': '未保存文档',
  'plugins.searchPlaceholder': '搜索插件名称或 ID…',
  'plugins.loadLocal': '加载本地外部插件目录',
  'plugins.enterSafeMode': '进入安全模式',
  'plugins.exitSafeMode': '退出安全模式',
  'settings.desc.customCss': '支持任意自定义样式，随时清空立即还原',
};

const EN_US: Record<string, string> = {
  'app.tagline': 'Weave your personal writing studio & interactive living documents with plugins',
  'file.new': 'New Document',
  'file.open': 'Open File',
  'file.openFolder': 'Open Folder',
  'file.save': 'Save',
  'file.saveAs': 'Save As',
  'file.close': 'Close Document',
  'file.reload': 'Reload from Disk',
  'sidebar.openFiles': 'Open Files',
  'sidebar.folder': 'Folder',
  'sidebar.outline': 'Outline',
  'sidebar.emptyOpen': 'No open documents',
  'sidebar.emptyFolder': 'No folder opened',
  'sidebar.emptyOutline': 'No headings found',
  'sidebar.searchPlaceholder': 'Filter files or full-text search…',
  'view.live': 'Live Preview',
  'view.split': 'Split View',
  'view.source': 'Source',
  'view.reading': 'Reading',
  'cmd.palette': 'Command Palette',
  'cmd.quickOpen': 'Quick Open File',
  'settings.title': 'Settings',
  'plugins.title': 'Plugin Manager',
  'find.placeholder': 'Find…',
  'replace.placeholder': 'Replace with…',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'theme.eyecare': 'Eye-Care',
  'status.words': 'words',
  'status.lines': 'lines',
  'status.plugins': 'Plugins',
  'status.portable': 'Portable',
  'status.installed': 'Standard Mode',
  'widget.source': 'Source',
  'zen.badge': 'Zen Mode',
  'zen.exit': 'Exit Zen',
  'zen.empty': 'Distraction-Free Writing',
  'actions.header':
    '⚡ Living Actions (click to run commands or edit via Ctrl+Z undoable transaction)',
  'status.pill.TODO': '○ TODO',
  'status.pill.DOING': '◔ DOING',
  'status.pill.DONE': '● DONE',
  'status.pill.BLOCKED': '✕ BLOCKED',
  'settings.section.section.i18n': 'Language',
  'settings.section.section.appearance': 'Appearance & Typography',
  'settings.section.section.editor': 'Editor Behavior',
  'settings.section.section.session': 'Files & Session',
  'settings.profiles': 'Loom Profiles',
  'settings.keybindings': 'Keybindings…',
  'settings.exportCss': 'Export Theme CSS',
  'settings.resetAppearance': 'Reset Appearance',
  'settings.followTheme': 'Follow theme',
  'settings.reset': 'Reset',
  'settings.field.activeThemeId': 'Theme Palette & Mode (6 Palettes × 3 Modes)',
  'settings.desc.activeThemeId':
    '18 curated built-in themes; any third-party plugin themes appear here automatically',
  'settings.field.token:--looma-font-size-editor': 'Editor Font Size (11px – 36px wide range)',
  'settings.desc.token:--looma-font-size-editor':
    'Also supports Ctrl+= / Ctrl+- / Ctrl+0 zoom shortcuts or direct numeric entry',
  'settings.field.token:--looma-font-size-ui': 'Interface Font Size (11px – 24px global scale)',
  'settings.desc.token:--looma-font-size-ui':
    'Proportionally scales sidebar, titlebar, buttons, menus, and dialogs in real time',
  'settings.field.token:--looma-line-height': 'Editor Line Height',
  'settings.field.token:--looma-editor-max-width': 'Reading Column Max Width',
  'settings.field.token:--looma-heading-scale-h1': 'Heading 1 (H1) Font Scale',
  'settings.field.token:--looma-radius-lg': 'Canvas & Modal Border Radius',
  'settings.field.token:--looma-titlebar-height': 'Titlebar Height',
  'settings.field.token:--looma-fg-primary': 'Editor Text Color (Theme Override)',
  'settings.field.token:--looma-accent': 'Global Accent Color (Theme Override)',
  'settings.field.token:--looma-bg-canvas': 'Canvas Background (Theme Override)',
  'settings.field.token:--looma-bg-sidebar': 'Frame & Sidebar Background (Theme Override)',
  'settings.field.customCss': 'Custom CSS (Layer 4 Highest Priority)',
  'welcome.newDesc': 'Clean standard CommonMark / GFM document',
  'welcome.openDesc': 'Open a local .md or text file',
  'welcome.folderDesc': 'Load a notes workspace with full-text search',
  'welcome.paletteDesc': 'Search commands, plugins, and Loom profiles',
  'topbar.searchHint': 'Search commands or open file…',
  'find.replace': 'Replace',
  'find.replaceAll': 'Replace All',
  'find.invalid': 'Invalid',
  'palette.placeholder': 'Type a command or keyword…',
  'palette.empty': 'No matching commands',
  'palette.count': 'commands',
  'quickOpen.placeholder': 'Type a file name to jump…',
  'quickOpen.unsaved': 'Unsaved document',
  'plugins.searchPlaceholder': 'Search plugin name or ID…',
  'plugins.loadLocal': 'Load Local Plugin Folder',
  'plugins.enterSafeMode': 'Safe Mode',
  'plugins.exitSafeMode': 'Exit Safe Mode',
  'settings.desc.customCss': 'Inject arbitrary CSS overrides; clear anytime to restore defaults',
};

export const plugin: IPlugin = {
  activate(ctx: PluginContext): void {
    ctx.subscriptions.add(
      ctx.i18n.registerLocale(
        { locale: 'zh-CN', displayName: '简体中文', messages: ZH_CN },
        manifest.id,
      ),
    );
    ctx.subscriptions.add(
      ctx.i18n.registerLocale(
        { locale: 'en-US', displayName: 'English', messages: EN_US },
        manifest.id,
      ),
    );

    const saved = ctx.config.get<string>('locale', 'zh-CN');
    if (saved) ctx.i18n.setLocale(saved);

    ctx.subscriptions.add(
      ctx.commands.register(
        {
          id: 'i18n.setLocale',
          title: '切换界面语言 / Switch Language',
          category: '界面',
          allowExternalDeepLink: true,
        },
        (localeArg?: unknown) => {
          const next =
            typeof localeArg === 'string'
              ? localeArg
              : ctx.i18n.getLocale() === 'zh-CN'
                ? 'en-US'
                : 'zh-CN';
          ctx.i18n.setLocale(next);
          ctx.config.set('locale', next);
          ctx.notifications.notify(
            'info',
            next === 'zh-CN' ? '界面语言已切换为简体中文' : 'Language switched to English',
          );
        },
        manifest.id,
      ),
    );

    ctx.subscriptions.add(
      ctx.settings.registerSection({
        id: 'section.i18n',
        pluginId: manifest.id,
        title: '语言 / Language',
        order: 5,
        fields: [
          {
            key: 'locale',
            label: '界面语言 / Interface Language',
            description: '实时切换工作台双语界面，第三方插件可通过 II18nProvider 扩展更多语种',
            kind: 'select',
            defaultValue: 'zh-CN',
            options: [
              { value: 'zh-CN', label: '简体中文 (zh-CN)' },
              { value: 'en-US', label: 'English (en-US)' },
            ],
          },
        ],
      }),
    );

    ctx.subscriptions.add(
      ctx.config.onDidChange((key) => {
        if (key === 'locale') {
          const loc = ctx.config.get<string>('locale');
          if (loc) ctx.i18n.setLocale(loc);
        }
      }),
    );
  },
};
