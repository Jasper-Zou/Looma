/**
 * Scoped stylesheet owned exclusively by `builtin.editor-cm6` (All is Plugin architecture).
 * Automatically injected when the editor plugin activates and cleanly removed if disabled/replaced.
 */
export const EDITOR_CM6_CSS = `
/* CodeMirror 6 core integration (MarkPad Invariant #10: 40vh padding on .cm-content only) */
.looma-cm-host {
  height: 100%;
  width: 100%;
  user-select: text;
}
.looma-cm-host .cm-editor {
  height: 100%;
  background: var(--looma-bg-canvas);
  color: var(--looma-fg-primary);
  font-family: var(--looma-font-editor);
  font-size: var(--looma-font-size-editor, 16px);
  line-height: var(--looma-line-height, 1.75);
  outline: none;
}
.looma-cm-host .cm-scroller {
  overflow: auto;
  font-family: inherit;
  line-height: inherit;
}
.looma-cm-host .cm-content {
  max-width: var(--looma-editor-max-width, 800px);
  margin: 0 auto;
  padding: 36px 40px 40vh 40px;
  caret-color: var(--looma-accent);
}
.looma-cm-host.looma-cm-fullwidth .cm-content {
  max-width: 100%;
  padding: 24px clamp(14px, 3.5%, 28px) 40vh clamp(14px, 3.5%, 28px);
}
.looma-cm-host .cm-gutters {
  background: transparent;
  border-right: 1px solid var(--looma-border-subtle);
  color: var(--looma-fg-muted);
  font-family: var(--looma-font-mono);
  font-size: 0.78em;
}
.looma-cm-host .cm-activeLine {
  background: color-mix(in srgb, var(--looma-accent) 4.5%, transparent);
  border-radius: 5px;
}
.looma-cm-host .cm-activeLineGutter {
  background: transparent;
  color: var(--looma-accent);
}
.looma-cm-host .cm-selectionBackground,
.looma-cm-host ::selection {
  background: var(--looma-selection-bg) !important;
}
.looma-cm-host .cm-cursor {
  border-left: 2px solid var(--looma-accent);
}

/* Live Preview typography classes */
.cm-lp-h1 {
  font-size: calc(1em * var(--looma-heading-scale-h1, 1.9));
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: -0.02em;
  color: var(--looma-syntax-heading);
}
.cm-lp-h2 {
  font-size: calc(1em * var(--looma-heading-scale-h2, 1.5));
  font-weight: 700;
  line-height: 1.35;
  letter-spacing: -0.015em;
  color: var(--looma-syntax-heading);
}
.cm-lp-h3 {
  font-size: calc(1em * var(--looma-heading-scale-h3, 1.26));
  font-weight: 600;
  line-height: 1.4;
  color: var(--looma-syntax-heading);
}
.cm-lp-h4 {
  font-size: calc(1em * var(--looma-heading-scale-h4, 1.12));
  font-weight: 600;
  color: var(--looma-syntax-heading);
}
.cm-lp-h5 {
  font-size: calc(1em * var(--looma-heading-scale-h5, 1.04));
  font-weight: 600;
  color: var(--looma-syntax-heading);
}
.cm-lp-h6 {
  font-size: calc(1em * var(--looma-heading-scale-h6, 0.96));
  font-weight: 600;
  color: var(--looma-fg-secondary);
}
.cm-lp-syntax-muted {
  opacity: 0.28;
  font-family: var(--looma-font-mono);
  font-size: 0.82em;
}
/* Optional Typora/Obsidian-style collapsed syntax markers on inactive lines */
.looma-cm-hide-markers .cm-lp-syntax-muted {
  display: inline-block;
  width: 0;
  overflow: hidden;
  opacity: 0;
  font-size: 0;
  vertical-align: baseline;
  pointer-events: none;
}
.cm-lp-bold {
  font-weight: 700;
}
.cm-lp-italic {
  font-style: italic;
}
.cm-lp-strike {
  text-decoration: line-through;
  opacity: 0.62;
}
.cm-lp-code {
  font-family: var(--looma-font-mono);
  font-size: 0.88em;
  background: var(--looma-syntax-code-bg);
  color: var(--looma-syntax-code-fg);
  padding: 2px 6px;
  border-radius: var(--looma-radius-sm, 6px);
}
.cm-lp-link {
  color: var(--looma-syntax-link);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.cm-lp-image-token {
  color: var(--looma-fg-secondary);
  font-family: var(--looma-font-mono);
  font-size: 0.9em;
}
.cm-lp-frontmatter,
.cm-lp-frontmatter * {
  font-family: var(--looma-font-mono);
  font-size: 0.88em;
  font-weight: 400 !important;
  color: var(--looma-fg-muted) !important;
}
.cm-lp-codeblock-line {
  background: var(--looma-bg-sidebar);
  font-family: var(--looma-font-mono);
  font-size: 0.9em;
  padding-left: 14px !important;
  padding-right: 14px !important;
}
.cm-lp-codeblock-start {
  border-top-left-radius: var(--looma-radius-md, 10px);
  border-top-right-radius: var(--looma-radius-md, 10px);
  padding-top: 6px;
}
.cm-lp-codeblock-end {
  border-bottom-left-radius: var(--looma-radius-md, 10px);
  border-bottom-right-radius: var(--looma-radius-md, 10px);
  padding-bottom: 6px;
}
.cm-lp-quote {
  border-left: 3px solid var(--looma-accent);
  padding-left: 14px;
  color: var(--looma-syntax-quote);
}
.cm-lp-hr {
  border-bottom: 1px solid var(--looma-border-strong);
  display: block;
}
.cm-lp-find-match {
  background: rgba(245, 158, 11, 0.32);
  border-radius: 3px;
}
.cm-lp-find-current {
  background: rgba(245, 158, 11, 0.72);
  outline: 1px solid var(--looma-accent);
  border-radius: 3px;
}

/* Strict CommonMark / GFM Reading & Split Preview Typography */
.looma-markdown {
  max-width: var(--looma-editor-max-width, 800px);
  margin: 0 auto;
  padding: 36px clamp(16px, 4%, 40px) 40vh clamp(16px, 4%, 40px);
  font-family: var(--looma-font-editor);
  font-size: var(--looma-font-size-editor, 16px);
  line-height: var(--looma-line-height, 1.75);
  color: var(--looma-fg-primary);
  user-select: text;
}
.looma-markdown h1 {
  font-size: calc(1em * var(--looma-heading-scale-h1, 1.9));
  font-weight: 700;
  letter-spacing: -0.02em;
  margin: 1.4em 0 0.6em;
  line-height: 1.3;
  color: var(--looma-syntax-heading);
}
.looma-markdown h2 {
  font-size: calc(1em * var(--looma-heading-scale-h2, 1.5));
  font-weight: 700;
  letter-spacing: -0.015em;
  margin: 1.35em 0 0.55em;
  line-height: 1.35;
  padding-bottom: 0.3em;
  border-bottom: 1px solid var(--looma-border-subtle);
  color: var(--looma-syntax-heading);
}
.looma-markdown h3 {
  font-size: calc(1em * var(--looma-heading-scale-h3, 1.26));
  font-weight: 600;
  margin: 1.2em 0 0.45em;
  color: var(--looma-syntax-heading);
}
.looma-markdown h4 {
  font-size: calc(1em * var(--looma-heading-scale-h4, 1.12));
  font-weight: 600;
  margin: 1em 0 0.4em;
  color: var(--looma-syntax-heading);
}
.looma-markdown h5 {
  font-size: calc(1em * var(--looma-heading-scale-h5, 1.04));
  font-weight: 600;
  margin: 0.9em 0 0.35em;
  color: var(--looma-syntax-heading);
}
.looma-markdown h6 {
  font-size: calc(1em * var(--looma-heading-scale-h6, 0.96));
  font-weight: 600;
  margin: 0.85em 0 0.3em;
  color: var(--looma-fg-secondary);
}
.looma-frontmatter-card {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 14px;
  padding: 12px 16px;
  margin: 0 0 1.4em;
  border-radius: var(--looma-radius-md, 10px);
  background: var(--looma-bg-sidebar);
  border: 1px solid var(--looma-border-subtle);
  font-size: 0.84em;
}
.looma-fm-row {
  display: contents;
}
.looma-fm-key {
  font-family: var(--looma-font-mono);
  font-weight: 600;
  color: var(--looma-fg-muted);
}
.looma-fm-val {
  color: var(--looma-fg-primary);
}
.looma-footnotes {
  margin-top: 2.2em;
  font-size: 0.88em;
  color: var(--looma-fg-secondary);
}
.looma-fn-ref,
.looma-fn-back {
  color: var(--looma-accent);
  text-decoration: none;
  font-weight: 500;
}
.looma-markdown p {
  margin: 0 0 var(--looma-paragraph-gap, 0.95em);
}
.looma-markdown a {
  color: var(--looma-syntax-link);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.looma-markdown code {
  font-family: var(--looma-font-mono);
  font-size: 0.88em;
  background: var(--looma-syntax-code-bg);
  color: var(--looma-syntax-code-fg);
  padding: 2px 6px;
  border-radius: var(--looma-radius-sm, 6px);
}
.looma-pre-wrap {
  position: relative;
  margin: 0 0 1.1em;
}
.looma-pre-wrap pre {
  margin: 0;
}
.looma-markdown pre {
  position: relative;
  background: var(--looma-bg-sidebar);
  border: 1px solid var(--looma-border-subtle);
  border-radius: var(--looma-radius-md, 10px);
  padding: 16px 18px;
  overflow-x: auto;
  margin: 0 0 1.1em;
}
.looma-markdown pre code {
  background: transparent;
  color: var(--looma-fg-primary);
  padding: 0;
}
.looma-tok-keyword {
  color: var(--looma-accent);
  font-weight: 500;
}
.looma-tok-string {
  color: var(--looma-tok-string, #047857);
}
.looma-tok-number {
  color: var(--looma-tok-number, #b45309);
}
.looma-tok-comment {
  color: var(--looma-fg-muted);
  font-style: italic;
}
.looma-code-copy-btn {
  position: absolute;
  top: 8px;
  right: 10px;
  padding: 3px 9px;
  border-radius: 6px;
  font-family: var(--looma-font-ui, sans-serif);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  opacity: 0;
  user-select: none;
  background: var(--looma-bg-elevated);
  color: var(--looma-fg-secondary);
  border: 1px solid var(--looma-border-strong);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  transition:
    opacity 0.14s ease,
    color 0.14s ease,
    border-color 0.14s ease;
}
.looma-pre-wrap:hover .looma-code-copy-btn,
.looma-code-copy-btn:focus-visible,
.looma-code-copy-btn.is-copied {
  opacity: 1;
}
.looma-code-copy-btn:hover {
  color: var(--looma-accent);
  border-color: var(--looma-accent);
}
.looma-code-copy-btn.is-copied {
  color: var(--looma-success, #16a34a);
  border-color: var(--looma-success, #16a34a);
}
.looma-markdown blockquote {
  border-left: 3px solid var(--looma-accent);
  background: var(--looma-accent-soft);
  margin: 0 0 1.1em;
  padding: 10px 18px;
  border-radius: 0 var(--looma-radius-md, 10px) var(--looma-radius-md, 10px) 0;
  color: var(--looma-syntax-quote);
}
.looma-markdown ul,
.looma-markdown ol {
  margin: 0 0 1em;
  padding-left: 1.6em;
}
.looma-markdown ul {
  list-style-type: disc;
}
.looma-markdown ol {
  list-style-type: decimal;
}
.looma-markdown li {
  margin-bottom: 0.35em;
}
.looma-markdown li.looma-task-item {
  list-style-type: none;
  margin-left: -1.35em;
}
.looma-markdown li.looma-task-item input[type='checkbox'] {
  margin-right: 0.45em;
  vertical-align: middle;
  accent-color: var(--looma-accent);
}
.looma-markdown hr {
  border: none;
  border-top: 1px solid var(--looma-border-strong);
  margin: 1.8em 0;
}
.looma-markdown table {
  width: 100%;
  border-collapse: collapse;
  margin: 0 0 1.25em;
  font-size: 0.94em;
}
.looma-markdown th,
.looma-markdown td {
  border: 1px solid var(--looma-border-subtle);
  padding: 9px 14px;
}
.looma-markdown th:not([align]),
.looma-markdown td:not([align]) {
  text-align: left;
}
.looma-markdown th[align='center'],
.looma-markdown td[align='center'] {
  text-align: center;
}
.looma-markdown th[align='right'],
.looma-markdown td[align='right'] {
  text-align: right;
}
.looma-markdown th {
  background: var(--looma-bg-sidebar);
  font-weight: 600;
}
.looma-markdown img {
  max-width: 100%;
  border-radius: var(--looma-radius-md, 10px);
}
.looma-markdown mark.looma-find-hit {
  background: rgba(245, 158, 11, 0.38);
  color: inherit;
  border-radius: 3px;
  padding: 0 2px;
}
.looma-markdown mark.looma-find-hit-active {
  background: rgba(245, 158, 11, 0.82);
  outline: 1px solid var(--looma-accent);
}

/* V1.1-M2 Click-to-Locate & Outline Jump soft accent pulse highlight */
@keyframes looma-locate-pulse {
  0% {
    background-color: color-mix(in srgb, var(--looma-accent) 24%, transparent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--looma-accent) 45%, transparent);
  }
  70% {
    background-color: color-mix(in srgb, var(--looma-accent) 12%, transparent);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--looma-accent) 22%, transparent);
  }
  100% {
    background-color: transparent;
    box-shadow: 0 0 0 0 transparent;
  }
}
.looma-cm-host .cm-looma-locate-flash {
  border-radius: 5px;
  animation: looma-locate-pulse 0.95s ease-out;
}
.looma-markdown .looma-locate-flash {
  border-radius: 6px;
  animation: looma-locate-pulse 0.95s ease-out;
}
`;
