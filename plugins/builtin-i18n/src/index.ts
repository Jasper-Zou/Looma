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
  'status.portable': '便携模式',
  'status.installed': '标准模式',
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
  'status.portable': 'Portable',
  'status.installed': 'Installed',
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
