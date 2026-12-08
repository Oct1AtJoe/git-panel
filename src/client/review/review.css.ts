/**
 * 提交审查高保真样式系统：对齐 dsh-git-review 视觉表现与主题令牌。
 * @module dsh-git-panel/client/review/review.css
 */

export const REVIEW_STYLE = `
/* 审查主视图容器与设计令牌 */
.dsh-review-root {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
  color: var(--dsw-alias-label-primary, var(--fg, #0F172A));
  background: var(--dsw-alias-bg-base, var(--bg, #FFFFFF));
  --review-border: var(--dsw-alias-border-l1, rgba(15,23,42,0.10));
  --review-border-strong: var(--dsw-alias-border-l2, rgba(15,23,42,0.18));
  --review-hover: var(--dsw-alias-interactive-bg-hover, rgba(15,23,42,0.05));
  --review-active: var(--dsw-alias-interactive-bg-active, rgba(37,99,235,0.10));
  --review-muted: var(--dsw-alias-label-caption, var(--muted, #5B6574));
  --review-secondary: var(--dsw-alias-label-secondary, #334155);
  --review-add-color: var(--dsw-alias-state-success-primary, #15803D);
  --review-del-color: var(--dsw-alias-state-error-primary, #DC2626);
  --review-biz-color: var(--dsw-alias-state-business-primary, #B45309);
  --review-add-bg: color-mix(in srgb, var(--review-add-color) 11%, transparent);
  --review-del-bg: color-mix(in srgb, var(--review-del-color) 10%, transparent);
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
  contain: layout paint;
}

[data-ds-dark-theme] .dsh-review-root {
  --review-add-color: #3FB950;
  --review-del-color: #F85149;
  --review-biz-color: #D29922;
  --review-muted: #8B8B90;
  --review-secondary: #C6C6CB;
  --review-add-bg: color-mix(in srgb, var(--review-add-color) 13%, transparent);
  --review-del-bg: color-mix(in srgb, var(--review-del-color) 13%, transparent);
}

/* 2.1 工作区变更视图 */
.dsh-review-wt-bar {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  row-gap: 6px;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--review-border);
  background: var(--dsw-alias-bg-layer-2, var(--app-surface));
}
.dsh-review-wt-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary, var(--fg));
}
.dsh-review-wt-meta {
  font-size: 11.5px;
  color: var(--review-muted);
}
.dsh-review-wt-empty {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px;
  text-align: center;
  color: var(--review-muted);
}

/* 3. 顶部 CommitHeader */
.dsh-review-header {
  border-bottom: 1px solid var(--review-border);
  flex-direction: column;
  flex: none;
  gap: 6px;
  padding: 10px 12px;
  display: flex;
  background: var(--dsw-alias-bg-layer-2, var(--bg));
}
.dsh-review-header-top {
  align-items: center;
  gap: 8px;
  display: flex;
  min-width: 0;
}
.dsh-review-toggle {
  width: 20px;
  height: 20px;
  color: var(--review-muted);
  cursor: pointer;
  background: transparent;
  border: none;
  border-radius: 4px;
  flex: none;
  justify-content: center;
  align-items: center;
  padding: 0;
  display: inline-flex;
}
.dsh-review-toggle:hover {
  background: var(--review-hover);
  color: var(--dsw-alias-label-primary, var(--fg));
}
.dsh-review-toggle-icon {
  transition: transform .12s ease;
  display: inline-flex;
}
.dsh-review-toggle-open {
  transform: rotate(90deg);
}
.dsh-review-label {
  color: var(--review-muted);
  font-size: 12px;
  flex: none;
  font-weight: 500;
}
.dsh-review-subject {
  color: var(--dsw-alias-label-primary, var(--fg));
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.dsh-review-stats {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex: none;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  display: inline-flex;
  font-family: inherit;
}
.dsh-review-stat-add {
  color: var(--review-add-color);
  font-weight: 600;
}
.dsh-review-stat-del {
  color: var(--review-del-color);
  font-weight: 600;
}
.dsh-review-stat-count {
  color: var(--review-muted);
}
/* 左侧文件树的增删行数：与顶部 .dsh-review-stats 逐项对齐（字号由调用方内联保留 11px，
   这里只对齐字重、等宽数字与字体族），避免两处各写一套写法。 */
.dsh-review-delta {
  font-variant-numeric: tabular-nums;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
  align-items: center;
  gap: 6px;
  display: inline-flex;
}
.dsh-review-delta-add {
  color: var(--review-add-color);
}
.dsh-review-delta-del {
  color: var(--review-del-color);
}
.dsh-review-info-grid {
  margin-top: 4px;
  padding: 8px 12px;
  background: var(--review-hover);
  border: 1px solid var(--review-border);
  border-radius: 6px;
  font-size: 12px;
  display: grid;
  grid-template-columns: 60px 1fr;
  row-gap: 5px;
  column-gap: 8px;
  align-items: center;
}

/* 4. 左侧文件树 CommitFileTree */
.dsh-review-tree {
  border-right: 1px solid var(--review-border);
  flex-direction: column;
  flex: none;
  min-height: 0;
  display: flex;
  background: var(--dsw-alias-bg-base, var(--bg));
}
.dsh-review-tree-search {
  padding: 7px 10px;
  border-bottom: 1px solid var(--review-border);
}
.dsh-review-tree-input {
  width: 100%;
  height: 26px;
  box-sizing: border-box;
  padding: 0 8px 0 24px;
  font-size: 12px;
  border-radius: 6px;
  border: 1px solid var(--review-border);
  background: var(--review-hover);
  color: inherit;
  outline: none;
}
.dsh-review-tree-input:focus {
  border-color: var(--review-biz-color);
}
.dsh-review-tree-scroll {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 4px 0;
}
.dsh-review-dir-row {
  width: 100%;
  height: 26px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, var(--fg));
  cursor: pointer;
  background: transparent;
  border: none;
  flex-direction: row;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  font-size: 12.5px;
  display: flex;
  user-select: none;
  text-align: left;
}
.dsh-review-dir-row:hover {
  background: var(--review-hover);
}
.dsh-review-file-row {
  width: 100%;
  height: 26px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary, var(--fg));
  cursor: pointer;
  background: transparent;
  border: none;
  flex-direction: row;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  font-size: 12.5px;
  display: flex;
  user-select: none;
  transition: background .1s;
  text-align: left;
}
.dsh-review-file-row:hover {
  background: var(--review-hover);
}
.dsh-review-file-row.active {
  background: var(--review-active);
}
.dsh-review-badge {
  border-radius: 3px;
  flex: none;
  justify-content: center;
  align-items: center;
  width: 14px;
  height: 14px;
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
}
.dsh-review-badge-m { color: #fff; background: var(--review-biz-color); }
.dsh-review-badge-a { color: #fff; background: var(--review-add-color); }
.dsh-review-badge-d { color: #fff; background: var(--review-del-color); }
.dsh-review-badge-r { color: #fff; background: #6E7781; }

/* 5. 右侧 Diff 面板 CommitDiffPanel */
.dsh-review-diff-pane {
  flex-direction: column;
  flex: 1;
  min-height: 0;
  display: flex;
  background: var(--dsw-alias-bg-base, var(--bg));
}
.dsh-review-diff-header {
  border-bottom: 1px solid var(--review-border);
  flex-flow: wrap;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  display: flex;
  font-size: 12px;
}
.dsh-review-diff-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  border: 1px solid var(--review-border-strong);
  color: var(--review-secondary);
  cursor: pointer;
  white-space: nowrap;
  background: var(--dsw-alias-bg-base, transparent);
  border-radius: 6px;
  padding: 0 9px;
  font-size: 11.5px;
  font-weight: 500;
  font-family: inherit;
  transition: background .12s ease, border-color .12s ease, color .12s ease;
}
.dsh-review-diff-btn:hover:not(:disabled) {
  background: var(--review-hover);
  color: var(--dsw-alias-label-primary, var(--fg));
}
.dsh-review-diff-btn:disabled {
  opacity: 0.48;
  cursor: default;
}
.dsh-review-diff-btn.active {
  background: var(--review-active);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #2563EB) 45%, transparent);
  color: var(--dsw-alias-brand-primary, var(--review-biz-color));
  font-weight: 600;
}
.dsh-review-diff-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace);
  font-size: 12px;
  line-height: 1.6;
  background: var(--dsw-alias-bg-base, var(--bg));
}

/* 经典 4 栏双列 Grid (Split) - 严格 50% / 50% 对等分栏，确保右侧新代码默认完整可见 */
.dsh-review-table {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}
/* 兜底防御 dsh-perf-boost 误将审阅区列表标为 .dpb-cv（19px 行高被错估成 48px 会导致闪烁跳动） */
.dsh-review-root .dpb-cv > *,
.dsh-review-root .dpb-cv pre {
  content-visibility: visible !important;
  contain-intrinsic-size: none !important;
}
.dsh-review-row {
  grid-template-columns: 44px minmax(0, 1fr) 44px minmax(0, 1fr);
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  display: grid;
  position: relative;
}
.dsh-review-cell-no {
  color: var(--review-muted);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, transparent) 55%, transparent);
  font-variant-numeric: tabular-nums;
  text-align: right;
  user-select: none;
  padding: 0 7px 0 4px;
  box-sizing: border-box;
}
.dsh-review-cell-no:first-child {
  border-right: 1px solid var(--review-border);
}
.dsh-review-cell-txt {
  white-space: pre-wrap;
  word-break: break-all;
  overflow-wrap: anywhere;
  min-width: 0;
  padding: 0 8px;
  box-sizing: border-box;
}
.dsh-review-cell-txt:nth-child(4) {
  border-left: 1px solid var(--review-border);
}
/* 关掉折行（GitDiffView 的「自动换行」开关）：横向滚动而非压行。 */
.dsh-review-table:not(.wrap) .dsh-review-cell-txt {
  white-space: pre;
  word-break: normal;
  overflow-wrap: normal;
}
.dsh-review-table:not(.wrap) {
  overflow-x: auto;
}

/* 斜线遮罩 hatched */
.dsh-review-hatched {
  background-image: repeating-linear-gradient(135deg, transparent 0 4px, color-mix(in srgb, var(--review-border) 55%, transparent) 4px 5px);
}

/* 新增行 */
.dsh-review-row-add > .dsh-review-cell-no:nth-child(3) {
  color: var(--review-add-color);
  background: var(--review-add-bg);
  box-shadow: inset -3px 0 0 0 var(--review-add-color);
}
.dsh-review-row-add > .dsh-review-cell-txt:nth-child(4) {
  color: color-mix(in srgb, var(--review-add-color) 82%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-add-bg);
}

/* 删除行 */
.dsh-review-row-del > .dsh-review-cell-no:first-child {
  color: var(--review-del-color);
  background: var(--review-del-bg);
  box-shadow: inset -3px 0 0 0 var(--review-del-color);
}
.dsh-review-row-del > .dsh-review-cell-txt:nth-child(2) {
  color: color-mix(in srgb, var(--review-del-color) 88%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-del-bg);
}

/* 修改行 Pair */
.dsh-review-row-pair > .dsh-review-cell-no:first-child {
  color: var(--review-del-color);
  background: var(--review-del-bg);
  box-shadow: inset -3px 0 0 0 var(--review-del-color);
}
.dsh-review-row-pair > .dsh-review-cell-txt:nth-child(2) {
  color: color-mix(in srgb, var(--review-del-color) 88%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-del-bg);
}
.dsh-review-row-pair > .dsh-review-cell-no:nth-child(3) {
  color: var(--review-add-color);
  background: var(--review-add-bg);
  box-shadow: inset -3px 0 0 0 var(--review-add-color);
}
.dsh-review-row-pair > .dsh-review-cell-txt:nth-child(4) {
  color: color-mix(in srgb, var(--review-add-color) 82%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-add-bg);
}

/* 单列模式 Grid (Unified) */
.dsh-review-row-u {
  grid-template-columns: 52px minmax(0, 1fr);
  min-width: 0;
  display: grid;
  position: relative;
}
.dsh-review-cell-no-u {
  color: var(--review-muted);
  font-variant-numeric: tabular-nums;
  text-align: right;
  user-select: none;
  border-right: 1px solid var(--review-border);
  padding: 0 6px;
}
.dsh-review-row-u-add > .dsh-review-cell-no-u {
  color: var(--review-add-color);
  background: var(--review-add-bg);
  box-shadow: inset -3px 0 0 0 var(--review-add-color);
}
.dsh-review-row-u-add > .dsh-review-cell-txt {
  color: color-mix(in srgb, var(--review-add-color) 82%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-add-bg);
}
.dsh-review-row-u-del > .dsh-review-cell-no-u {
  color: var(--review-del-color);
  background: var(--review-del-bg);
  box-shadow: inset -3px 0 0 0 var(--review-del-color);
}
.dsh-review-row-u-del > .dsh-review-cell-txt {
  color: color-mix(in srgb, var(--review-del-color) 88%, var(--dsw-alias-label-primary, var(--fg)));
  background: var(--review-del-bg);
}

/* 折叠条 gapBar */
.dsh-review-gap-bar {
  width: 100%;
  color: var(--review-muted);
  text-align: center;
  cursor: pointer;
  user-select: none;
  background: transparent;
  border: none;
  padding: 4px 12px;
  font-family: inherit;
  font-size: 11.5px;
  font-style: italic;
  display: block;
}
.dsh-review-gap-bar:hover {
  background: var(--review-hover);
  color: var(--review-secondary);
}

/* 7. 文件预览头部语言徽标与语法高亮令牌（Precision Daylight / Zed Midnight 双主题 >=4.5:1 对比） */
.dsh-review-lang-badge {
  font-size: 11px;
  font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace);
  color: var(--review-secondary);
  background: var(--review-hover);
  border: 1px solid var(--review-border);
  border-radius: 4px;
  padding: 1px 6px;
  line-height: 1.4;
  flex: none;
}

.dsh-review-code-pre .hljs-comment,
.dsh-review-code-pre .hljs-quote {
  color: #6A737D;
}
.dsh-review-code-pre .hljs-keyword,
.dsh-review-code-pre .hljs-selector-tag,
.dsh-review-code-pre .hljs-meta-keyword,
.dsh-review-code-pre .hljs-doctag {
  color: #CF222E;
}
.dsh-review-code-pre .hljs-string,
.dsh-review-code-pre .hljs-regexp,
.dsh-review-code-pre .hljs-addition,
.dsh-review-code-pre .hljs-tag,
.dsh-review-code-pre .hljs-name {
  color: #116329;
}
.dsh-review-code-pre .hljs-number,
.dsh-review-code-pre .hljs-literal,
.dsh-review-code-pre .hljs-variable,
.dsh-review-code-pre .hljs-template-variable,
.dsh-review-code-pre .hljs-attr,
.dsh-review-code-pre .hljs-attribute,
.dsh-review-code-pre .hljs-selector-id,
.dsh-review-code-pre .hljs-selector-class {
  color: #0550AE;
}
.dsh-review-code-pre .hljs-title,
.dsh-review-code-pre .hljs-section {
  color: #6639BA;
}
.dsh-review-code-pre .hljs-type,
.dsh-review-code-pre .hljs-built_in,
.dsh-review-code-pre .hljs-symbol {
  color: #953800;
}
.dsh-review-code-pre .hljs-deletion {
  color: #B91C1C;
}
.dsh-review-code-pre .hljs-meta,
.dsh-review-code-pre .hljs-punctuation {
  color: #57606A;
}

[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-comment,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-quote {
  color: #8B949E;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-keyword,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-selector-tag,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-meta-keyword,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-doctag {
  color: #FF7B72;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-string,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-regexp,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-addition,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-tag,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-name {
  color: #7EE787;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-number,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-literal,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-variable,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-template-variable,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-attr,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-attribute,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-selector-id,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-selector-class {
  color: #79C0FF;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-title,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-section {
  color: #D2A8FF;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-type,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-built_in,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-symbol {
  color: #FFA657;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-deletion {
  color: #FFA198;
}
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-meta,
[data-ds-dark-theme] .dsh-review-root .dsh-review-code-pre .hljs-punctuation {
  color: #9BA7B4;
}

/* 8. 文件预览：单页高亮与编辑一体叠层 */
.dsh-review-editor-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: block;
  background: var(--dsw-alias-bg-base, var(--bg, #FFFFFF));
}
.dsh-review-editor-body {
  display: flex;
  align-items: stretch;
  min-height: 100%;
  min-width: 100%;
  width: fit-content;
}
.dsh-review-editor-body.wrap {
  width: 100%;
}
.dsh-review-editor-gutter {
  position: sticky;
  left: 0;
  z-index: 3;
  flex: none;
  width: 48px;
  min-width: 48px;
  padding: 8px 8px 12px 6px;
  text-align: right;
  font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace);
  line-height: 1.6;
  font-variant-numeric: tabular-nums;
  color: var(--review-muted);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, var(--bg, #FFFFFF)) 82%, var(--dsw-alias-bg-base, var(--bg, #FFFFFF)));
  border-right: 1px solid var(--review-border);
  user-select: none;
  box-sizing: border-box;
}
.dsh-review-editor-stage {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto;
  flex: 1 0 auto;
  min-width: 0;
  min-height: 100%;
  box-sizing: border-box;
}
.dsh-review-editor-stage.wrap {
  width: 0;
  flex: 1 1 0;
}
.dsh-review-editor-layer {
  grid-area: 1 / 1;
  margin: 0;
  border: 0;
  padding: 8px 12px 12px 10px;
  font-family: var(--ds-font-family-code, ui-monospace, Consolas, monospace);
  line-height: 1.6;
  letter-spacing: 0;
  word-spacing: 0;
  font-kerning: none;
  font-variant-ligatures: none;
  -moz-tab-size: 2;
  tab-size: 2;
  box-sizing: border-box;
}
.dsh-review-editor-pre {
  display: block;
  z-index: 1;
  min-width: 0;
  pointer-events: none;
  user-select: none;
  color: var(--dsw-alias-label-primary, var(--fg, #0F172A));
  min-height: 100%;
}
.dsh-review-editor-pre > code {
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  letter-spacing: inherit;
  word-spacing: inherit;
  font-kerning: inherit;
  font-variant-ligatures: inherit;
}
.dsh-review-editor-input {
  z-index: 2;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  resize: none;
  outline: none;
  box-shadow: none;
  background: transparent;
  color: transparent;
  caret-color: var(--dsw-alias-label-primary, var(--fg, #0F172A));
}
.dsh-review-editor-input::selection {
  background: color-mix(in srgb, var(--app-accent, #2563EB) 28%, transparent);
  color: transparent;
}
.dsh-review-editor-input:focus-visible {
  outline: none;
  box-shadow: none;
}
.dsh-review-editor-scroll:has(.dsh-review-editor-input:focus-visible) .dsh-review-editor-gutter {
  border-right-color: var(--app-accent, #2563EB);
}
.dsh-review-root:has(.dsh-review-editor-input:focus-visible) .dsh-review-wt-bar {
  border-bottom-color: color-mix(in srgb, var(--app-accent, #2563EB) 55%, var(--review-border));
}
.dsh-review-diff-btn.dirty {
  color: var(--dsw-alias-brand-primary, var(--app-accent, #2563EB));
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--app-accent, #2563EB)) 45%, var(--review-border-strong));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary, var(--app-accent, #2563EB)) 10%, transparent);
}
`

let styleInjected = false
export function ensureReviewStyle(): void {
  if (styleInjected || typeof document === 'undefined') return
  styleInjected = true
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-git-panel-review'
  tag.textContent = REVIEW_STYLE
  document.head.appendChild(tag)
}
