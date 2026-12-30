# ADR-0004 · Windows 图标 32-bit DIB 编码、三态 `AppUserModelID` 与专用 ProgID

- **状态**：Accepted
- **日期**：2026-12-30
- **相关模块**：[assets/scripts/generate-icons.mjs](../../../assets/scripts/generate-icons.mjs), [apps/desktop/src/main/index.ts](../../../apps/desktop/src/main/index.ts), [apps/desktop/electron-builder.yml](../../../apps/desktop/electron-builder.yml)

## 背景（Context）

在 Windows 10/11 实机验收中出现两类经典系统级壳层问题：

1. 运行便携版或未安装目录中的 `Looma.exe` 时，Windows 任务栏显示空白默认白纸图标；
2. 多次安装/切换便携版路径后，Windows 右键「打开方式」中堆积多个失效的 Looma / MarkPad 条目。

## 决策（Decision）

1. **符合微软 ICO 规范的混合帧编码**：经实测确认 `@resvg/resvg-js` 输出的像素缓冲为**预乘（Premultiplied）RGBA**。`generate-icons.mjs` 统一执行去预乘还原，将 `16 / 24 / 32 / 48 / 64 / 128 px` 全部编码为标准 **32-bit BGRA DIB（带 40 字节 `BITMAPINFOHEADER` 与 1bpp AND 掩码）**，仅 `256 px` 保留 PNG 帧，彻底消除 Windows Shell 对小尺寸 PNG-in-ICO 帧的渲染兼容问题。
2. **主窗口显式设置 `nativeImage` 图标**：`BrowserWindow` 构造时显式加载 `icon.ico` / `icon-256.png` 传入 `icon` 选项，不单纯依赖 `.exe` PE 资源节提取。
3. **三态隔离 `AppUserModelID`**：
   - 标准安装版：`com.looma.editor`
   - 绿色便携版：`com.looma.editor.portable`
   - 开发态：`com.looma.editor.dev`
     避免绿色便携版或开发进程命中 Windows 开始菜单/旧安装快捷方式的脏图标缓存。
4. **专用文件关联 ProgID**：`electron-builder.yml` 显式声明 `Looma.Markdown` ProgID，并在 Windows 安装包 `extraResources` 中过滤掉 macOS 专用的 `icon.icns` 瘦身。

## 备选方案与否决理由（Alternatives Considered）

- **方案 B（全尺寸全部嵌入 PNG 帧的简易 ICO）**：虽然规范理论上允许 Vista+ 支持 PNG 帧，但在 Windows 任务栏某些 DPI 缩放与便携可执行文件场景下实测稳定出现白纸图标退化。

## 后果与演进边界（Consequences）

- **收益**：安装版、绿色便携版、开发模式在 Windows 11 任务栏与文件资源管理器均稳定呈现锐利矢量图标。
- **约束**：日后若更换 Logo，必须通过 `pnpm icons:build` 重新生成全部三端图标，切勿用在线工具随手转低质量 PNG-in-ICO 覆盖 `assets/icons/icon.ico`。
