import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const desktopDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(desktopDir, '..', '..');

const workspaceAlias = {
  '@looma/plugin-sdk': path.resolve(rootDir, 'packages/plugin-sdk/src/index.ts'),
  '@looma/kernel/node': path.resolve(rootDir, 'packages/kernel/src/node.ts'),
  '@looma/kernel': path.resolve(rootDir, 'packages/kernel/src/index.ts'),
  '@looma/ui-kit': path.resolve(rootDir, 'packages/ui-kit/src/index.ts'),
  '@looma/plugins': path.resolve(rootDir, 'plugins'),
};

const PROD_CSP =
  "default-src 'self'; script-src 'self' blob: looma-plugin:; style-src 'self' 'unsafe-inline' looma-plugin:; img-src 'self' data: blob: looma-plugin: https: http:; font-src 'self' data: looma-plugin:; connect-src 'self' looma-plugin:;";
const DEV_CSP =
  "default-src 'self'; script-src 'self' blob: looma-plugin: 'unsafe-inline'; style-src 'self' 'unsafe-inline' looma-plugin:; img-src 'self' data: blob: looma-plugin: https: http:; font-src 'self' data: looma-plugin:; connect-src 'self' looma-plugin: ws: http: https:;";

const cspHtmlPlugin = {
  name: 'looma-csp-mode',
  transformIndexHtml(html: string, ctx: { server?: unknown }): string {
    const policy = ctx.server ? DEV_CSP : PROD_CSP;
    return html.replace(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/>/i,
      `<meta http-equiv="Content-Security-Policy" content="${policy}" />`,
    );
  },
};

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@looma/kernel', '@looma/kernel/node', '@looma/plugin-sdk'],
      }),
    ],
    resolve: { alias: workspaceAlias },
    build: {
      outDir: 'out/main',
      rollupOptions: {
        input: { index: path.resolve(desktopDir, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: { index: path.resolve(desktopDir, 'src/preload/index.ts') },
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs',
        },
      },
    },
  },
  renderer: {
    root: path.resolve(desktopDir, 'src/renderer'),
    plugins: [react(), tailwindcss(), cspHtmlPlugin],
    resolve: { alias: workspaceAlias },
    build: {
      outDir: path.resolve(desktopDir, 'out/renderer'),
      rollupOptions: {
        input: { index: path.resolve(desktopDir, 'src/renderer/index.html') },
        output: {
          manualChunks(id) {
            // Keep dynamic language grammars (`@codemirror/legacy-modes`, non-markdown `@codemirror/lang-*`) lazy-loaded!
            if (
              (id.includes('node_modules/@codemirror') || id.includes('node_modules/@lezer')) &&
              !id.includes('legacy-modes') &&
              (!id.includes('@codemirror/lang-') || id.includes('@codemirror/lang-markdown'))
            ) {
              return 'vendor-codemirror';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
              return 'vendor-react';
            }
            if (
              id.includes('node_modules/marked') ||
              id.includes('node_modules/dompurify') ||
              id.includes('node_modules/lucide-react')
            ) {
              return 'vendor-ui-md';
            }
            return undefined;
          },
        },
      },
    },
  },
});
