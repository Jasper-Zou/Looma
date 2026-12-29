# Looma External Plugin Starter

这是一个零构建依赖（无需 Webpack/Vite）的标准 Looma 外部插件脚手架，完全符合 Looma 插件分发规范（支持未来 V1.1 插件市场直接安装）。

## 目录规范

```text
<plugin-id>/
├── manifest.json   # 插件元数据、SDK ABI 版本要求 (engines.looma) 与权限声明
├── index.js        # 标准 ES Module 入口，导出 default: { activate(ctx), deactivate?() }
└── styles.css      # 可选：由内核自动按插件作用域挂载与卸载的样式表
```

## 快速试用与热重载（F8）

1. 打开 Looma，按 `Ctrl+Shift+X` 进入「插件管理中心」；
2. 点击 **加载本地外部插件目录**，选择本文件夹（或将本文件夹复制到 `<UserData>/plugins/` 实现自动发现）；
3. 修改 `index.js` 或 `styles.css` 后，在插件管理中心点击 **热重载** 即可免重启即时生效。
