/**
 * git 面板的 React 界面：分支列表（本地/远程，含 ahead/behind，
 * 可切换/拉取/抓取）以及带 lane 的 GitLens 风格提交图谱。
 * @module dsh-git-panel/client/Panel
 */

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BranchesView, BranchRow, GitError, GraphCommit, GraphView, OpResult } from '../core/types.ts'
import type { Envelope, GitPanelApi } from './api.ts'
import { runBatch } from './batch-stage.ts'
import { changeBadgeOf, classifyChanges } from './change-groups.ts'
import { DEFAULT_DIFF_SCOPE, type DiffScope } from './diff-scope.ts'
import type { GitStatusCache } from './git-status.ts'
import { layoutGraph, type LayoutCommit } from './graph.ts'
import {
  readGraphColPrefs,
  reorderGraphCols,
  resetGraphColPrefs,
  resizeGraphColumnBoundary,
  resolveGraphColumnLayout,
  saveGraphColPrefs,
  widthsToRatios,
  type GraphColId,
  type GraphColPrefs,
  type GraphLayoutMode,
  type ResolvedGraphCol,
} from './graph-columns.ts'
import { EDGE_STROKE_WIDTH, graphEdgePath, visibleRowWindow } from './graph-geometry.ts'
import { analyzeError, tError, useT, type GitQuickFix } from './i18n.ts'
import { icon, type IconName } from './icons.tsx'
import { hideTip, showTip } from './tooltip.ts'
import { getUiZoom, toFixedMenuPos } from './ui-zoom.ts'
import { FileTreeTab } from './FileTreeTab.tsx'
import { reviewStore, useChangesFile, usePreviewFile } from './review/review-store.ts'

const STYLE = `
.dsh-gp { --bg:var(--dsw-alias-bg-layer-2,#F8FAFC);
  --fg:var(--dsw-alias-label-primary,#0F172A);
  --muted:var(--dsw-alias-label-caption,#5B6574);
  --border:var(--dsw-alias-border-l1,rgba(15,23,42,0.10));
  --control-border:var(--dsw-alias-border-l2,rgba(15,23,42,0.18));
  --accent:var(--dsw-alias-brand-primary,#2563EB);
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,0.05));
  --current:var(--dsw-alias-state-success-primary,#15803D);
  --danger:var(--dsw-alias-state-error-primary,#DC2626);
  --dsh-gp-modified:var(--dsw-alias-state-business-primary,#B45309);
  --panel-bg:var(--dsw-alias-bg-base,#FFFFFF);
  color:var(--fg);
  background:var(--bg);
  --dsh-gp-lane-0:#5B6570; --dsh-gp-lane-1:#0F766E; --dsh-gp-lane-2:#B45309; --dsh-gp-lane-3:#9D174D;
  --dsh-gp-lane-4:#5B21B6; --dsh-gp-lane-5:#3F6212; --dsh-gp-lane-6:#0369A1; --dsh-gp-lane-7:#A16207;
  --dsh-gp-lane-8:#BE123C; --dsh-gp-lane-9:#075985; --dsh-gp-lane-10:#9A3412; --dsh-gp-lane-11:#115E59;
  display:flex; flex-direction:column; height:100%; font-size:12.5px; font-family:var(--ds-font-family-ui,inherit); }
[data-ds-dark-theme] .dsh-gp { --bg:var(--dsw-alias-bg-layer-2,#131720);
  --fg:var(--dsw-alias-label-primary,#EDF2F7);
  --muted:var(--dsw-alias-label-caption,#8794A6);
  --border:var(--dsw-alias-border-l1,rgba(226,232,240,0.09));
  --control-border:var(--dsw-alias-border-l2,rgba(226,232,240,0.17));
  --accent:var(--dsw-alias-brand-primary,#58A6FF);
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(226,232,240,0.07));
  --current:var(--dsw-alias-state-success-primary,#3FB950);
  --danger:var(--dsw-alias-state-error-primary,#F85149);
  --panel-bg:var(--dsw-alias-bg-base,#171C26);
  --dsh-gp-modified:var(--dsw-alias-state-business-primary,#E3B341);
  --dsh-gp-lane-0:#8A94A4; --dsh-gp-lane-1:#2DD4BF; --dsh-gp-lane-2:#E3B341; --dsh-gp-lane-3:#F472B6;
  --dsh-gp-lane-4:#A78BFA; --dsh-gp-lane-5:#A3E635; --dsh-gp-lane-6:#38BDF8; --dsh-gp-lane-7:#FACC15;
  --dsh-gp-lane-8:#FB7185; --dsh-gp-lane-9:#7DD3FC; --dsh-gp-lane-10:#FB923C; --dsh-gp-lane-11:#34D399; }
body[data-ds-custom-theme] .dsh-gp { background:transparent; }
body[data-ds-custom-theme] .dsh-gp-changes-pre {
  background:color-mix(in srgb, var(--panel-bg) 55%, transparent);
}
.dsh-gp * { box-sizing:border-box; }
.dsh-gp-head { display:flex; align-items:center; gap:6px; padding:8px 10px;
  border-bottom:1px solid var(--border); font-weight:600; font-size:12px; }
.dsh-gp-head .spacer { flex:1; }
/* 操作进行中的 loading：转圈 spinner（真圆环轨道底色 + 单弧高亮旋转）+ 顶部不确定进度条 */
@keyframes dsh-gp-spin { to { transform: rotate(360deg); } }
@keyframes dsh-gp-slide { 0% { left:-40%; width:40%; } 50% { width:60%; } 100% { left:100%; width:40%; } }
.dsh-gp-spinner { display:inline-block; width:12px; height:12px; flex:none; border-radius:50%;
  border:2px solid color-mix(in srgb, currentColor 22%, transparent);
  border-top-color:currentColor; animation:dsh-gp-spin .75s linear infinite;
  vertical-align:-1.5px; box-sizing:border-box; }
.dsh-gp-spinner.lg { width:16px; height:16px; border-width:2px; }
.dsh-gp-progress { position:relative; height:2px; overflow:hidden; flex:none;
  background:color-mix(in srgb, var(--accent) 18%, transparent); }
.dsh-gp-progress::before { content:''; position:absolute; top:0; bottom:0; background:var(--accent);
  border-radius:0 2px 2px 0; animation:dsh-gp-slide 1.15s ease-in-out infinite; }
.dsh-gp-btn { display:inline-flex; align-items:center; justify-content:center; gap:4px; height:24px;
  border:1px solid var(--control-border); background:var(--panel-bg); color:var(--fg);
  border-radius:6px; padding:0 8px; font-size:11.5px; font-weight:500; font-family:inherit;
  cursor:pointer; transition:background .12s ease, border-color .12s ease; }
.dsh-gp-btn:hover:not(:disabled) { background:var(--hover); border-color:color-mix(in srgb, var(--fg) 22%, var(--control-border)); }
.dsh-gp-btn:disabled { opacity:0.48; cursor:default; }
.dsh-gp-tabs { display:flex; gap:2px; padding:4px 8px 0; border-bottom:1px solid var(--border); background:var(--bg); }
.dsh-gp-tab { flex:1; text-align:center; padding:6px 4px 7px; cursor:pointer; color:var(--muted);
  font-size:12px; font-weight:500; border-bottom:2px solid transparent; border-radius:6px 6px 0 0;
  transition:color .12s ease, background .12s ease, border-color .12s ease; }
.dsh-gp-tab:hover { color:var(--fg); background:var(--hover); }
.dsh-gp-tab.active { color:var(--accent); border-bottom-color:var(--accent); font-weight:600; }
.dsh-gp-body { flex:1; overflow:auto; padding:4px 0; scrollbar-gutter: stable; }
.dsh-gp-section { padding:8px 10px 4px; color:var(--muted); font-size:11px; font-weight:600;
  text-transform:uppercase; letter-spacing:0.5px; }
.dsh-gp-branch-search { width:calc(100% - 16px); margin:6px 8px 4px; height:26px; padding:0 8px; font-size:12px;
  color:var(--fg); background:var(--panel-bg); border:1px solid var(--control-border); border-radius:6px; outline:none; box-sizing:border-box; transition:border-color .12s ease; }
.dsh-gp-branch-search:focus { border-color:var(--accent); }
.dsh-gp-row { display:flex; flex-direction:column; gap:2px; padding:6px 10px; cursor:pointer;
  border-radius:6px; margin:1px 6px; border:1px solid transparent; transition:background 0.12s ease, border-color 0.12s ease; }
.dsh-gp-row:hover { background:var(--panel-bg); border-color:var(--border); }
.dsh-gp-row-top { display:flex; align-items:center; gap:6px; min-width:0; }
.dsh-gp-row-top .name { font-weight:600; font-size:12.5px; color:var(--fg); white-space:nowrap;
  overflow:hidden; text-overflow:ellipsis; flex:1; min-width:0; }
.dsh-gp-row-top .badges { display:flex; align-items:center; gap:4px; flex:none; }
.dsh-gp-row-bottom { display:flex; align-items:center; gap:6px; font-size:11px; color:var(--muted); min-width:0; }
.dsh-gp-row-bottom .commit-msg { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1; min-width:0; }
.dsh-gp-row-bottom .commit-date { flex:none; opacity:0.85; font-variant-numeric:tabular-nums; }
.dsh-gp-row-bottom .commit-author { flex:none; max-width:88px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; opacity:0.85; }
.dsh-gp-badge { font-size:10.5px; font-variant-numeric:tabular-nums; padding:1px 6px; border-radius:999px; background:color-mix(in srgb, var(--fg) 7%, transparent); color:var(--muted); white-space:nowrap; }
.dsh-gp-badge.current { background:var(--current); color:#fff; font-weight:600; }
.dsh-gp-badge.ahead { color:var(--current); background:color-mix(in srgb, var(--current) 11%, transparent); font-weight:600; }
.dsh-gp-badge.behind { color:var(--accent); background:color-mix(in srgb, var(--accent) 11%, transparent); font-weight:600; }
.dsh-gp-msg { margin:6px 10px; padding:8px 10px; border-radius:6px; font-size:11.5px; line-height:1.5;
  background:var(--panel-bg); white-space:normal; word-break:break-word; }
.dsh-gp-msg.err { border:1px solid color-mix(in srgb, var(--danger) 45%, transparent); background:color-mix(in srgb, var(--danger) 8%, var(--panel-bg)); color:var(--danger); }
.dsh-gp-msg.ok { border:1px solid color-mix(in srgb, var(--current) 45%, transparent); background:color-mix(in srgb, var(--current) 8%, var(--panel-bg)); color:var(--current); }
.dsh-gp-menu-backdrop { position:fixed; inset:0; z-index:950; }
.dsh-gp-menu { position:fixed; z-index:951; min-width:176px; padding:4px;
  --fg:var(--dsw-alias-label-primary,#0F172A);
  --muted:var(--dsw-alias-label-caption,#5B6574);
  --border:var(--dsw-alias-border-l2,rgba(15,23,42,0.16));
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,0.05));
  --accent:var(--dsw-alias-brand-primary,#2563EB);
  --danger:var(--dsw-alias-state-error-primary,#DC2626);
  --bg:var(--dsw-specific-menu,#FFFFFF);
  background-color:var(--dsw-specific-menu,#FFFFFF);
  border:1px solid var(--border); border-radius:8px;
  box-shadow:var(--dsw-elevation-panel,0 10px 28px rgba(0,0,0,0.22)); font-size:12px; }
[data-ds-dark-theme] .dsh-gp-menu {
  --fg:var(--dsw-alias-label-primary,#EDF2F7);
  --muted:var(--dsw-alias-label-caption,#8794A6);
  --border:var(--dsw-alias-border-l2,rgba(226,232,240,0.17));
  --hover:var(--dsw-alias-interactive-bg-hover,rgba(226,232,240,0.07));
  --accent:var(--dsw-alias-brand-primary,#58A6FF);
  --danger:var(--dsw-alias-state-error-primary,#F85149);
  --bg:var(--dsw-specific-menu,#1C222E);
  background-color:var(--dsw-specific-menu,#1C222E); }
.dsh-gp-menu-ico { display:inline-flex; align-items:center; margin-right:6px; vertical-align:-2px; }
.dsh-gp-menu-item { display:flex; align-items:center; padding:6px 10px; border-radius:5px; cursor:pointer; color:var(--fg); white-space:nowrap; transition:background .1s ease; }
.dsh-gp-menu-item:hover { background:var(--hover); }
.dsh-gp-graph-row:hover rect.dsh-gp-graph-row-bg { fill:var(--hover); }
.dsh-gp-menu-item.danger { color:var(--danger); }
.dsh-gp-menu-title { padding:4px 10px 8px; color:var(--muted); font-size:11px; }
.dsh-gp-menu-input { width:100%; box-sizing:border-box; padding:5px 8px; margin-bottom:6px;
  font-size:12px; color:var(--fg); background:var(--bg);
  border:1px solid var(--border); border-radius:6px; outline:none; }
.dsh-gp-menu-input:focus { border-color:var(--accent); }
.dsh-gp-menu-actions { display:flex; gap:6px; padding:2px 2px 4px; }
.dsh-gp-menu-actions .dsh-gp-btn { flex:1; }
/* 模态确认弹窗（放弃更改等） */
@keyframes dsh-gp-modal-in { from { opacity:0; transform:scale(0.97) translateY(-4px); } to { opacity:1; transform:scale(1) translateY(0); } }
.dsh-gp-modal-backdrop { position:fixed !important; inset:0 !important; z-index:10000 !important;
  background:rgba(9,13,22,0.52) !important; display:flex !important; align-items:center !important;
  justify-content:center !important; padding:16px !important; backdrop-filter:blur(4px) !important;
  -webkit-backdrop-filter:blur(4px) !important; }
.dsh-gp-modal { position:relative !important; width:100% !important; max-width:368px !important;
  background:var(--dsw-specific-menu,#FFFFFF) !important; color:var(--dsw-alias-label-primary,#0F172A) !important;
  border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,0.16)) !important; border-radius:12px !important;
  box-shadow:var(--gp-shadow-modal,0 24px 56px rgba(0,0,0,0.32)) !important;
  padding:18px 20px !important; display:flex !important; flex-direction:column !important;
  gap:12px !important; animation:dsh-gp-modal-in .15s ease-out !important; }
.dsh-gp-modal-title { font-weight:600 !important; font-size:14.5px !important; color:inherit !important;
  display:flex !important; align-items:center !important; gap:8px !important; }
.dsh-gp-modal-desc { font-size:12.5px !important; color:var(--dsw-alias-label-secondary,#334155) !important; line-height:1.55 !important;
  word-break:break-all !important; }
.dsh-gp-modal-file { font-family:var(--ds-font-family-code,ui-monospace,Consolas,monospace) !important;
  font-size:11.5px !important; background:color-mix(in srgb,var(--app-fg,#0F172A) 8%,transparent) !important; padding:1px 6px !important;
  border-radius:4px !important; color:inherit !important; word-break:break-all !important; display:inline-block !important; }
.dsh-gp-modal-actions { display:flex !important; justify-content:flex-end !important; gap:8px !important; margin-top:4px !important; }
.dsh-gp-modal-btn { border:1px solid var(--dsw-alias-border-l2,rgba(15,23,42,0.18)) !important;
  background:var(--dsw-alias-bg-layer-2,#F8FAFC) !important; color:var(--dsw-alias-label-primary,#0F172A) !important;
  border-radius:6px !important; height:28px !important; padding:0 14px !important; font-size:12px !important; cursor:pointer !important;
  font-weight:500 !important; transition:background .12s ease, border-color .12s ease !important; }
.dsh-gp-modal-btn:hover { background:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,0.06)) !important; }
.dsh-gp-modal-btn.danger { background:var(--dsw-alias-state-error-primary,#DC2626) !important; color:#ffffff !important; border-color:transparent !important;
  font-weight:600 !important; }
.dsh-gp-modal-btn.danger:hover { filter:brightness(1.08) !important; }
.dsh-gp-write { display:flex; flex-direction:column; gap:6px; padding:8px; border-bottom:1px solid var(--border); }
.dsh-gp-write-row { display:flex; gap:6px; align-items:center; }
.dsh-gp-write .dsh-gp-btn { flex:none; }
.dsh-gp-input-wrap { position:relative; flex:1; min-width:0; display:flex; align-items:stretch; }
.dsh-gp-input { flex:1; min-width:0; padding:5px 8px; font-size:12px; color:var(--fg);
  background:var(--panel-bg); border:1px solid var(--control-border); border-radius:6px; outline:none; transition:border-color .12s ease; }
.dsh-gp-input:focus { border-color:var(--accent); }
.dsh-gp-textarea { display:block; resize:vertical; overflow-y:auto; line-height:1.5;
  min-height:28px; max-height:40vh; font-family:inherit; }
.dsh-gp-input-wrap .dsh-gp-textarea { padding-right:26px; }
.dsh-gp-input-btn { position:absolute; right:4px; top:4px;
  width:20px; height:20px; padding:0; display:inline-flex; align-items:center; justify-content:center;
  border:1px solid transparent; background:transparent; color:var(--muted); cursor:pointer; border-radius:5px;
  transition:background .12s ease, color .12s ease, border-color .12s ease; }
.dsh-gp-input-btn:hover:not(:disabled) { background:var(--hover); border-color:var(--border); color:var(--accent); }
.dsh-gp-input-btn:disabled { cursor:default; opacity:0.55; }
.dsh-gp-input-btn .dsh-gp-spinner { width:12px; height:12px; }
.dsh-gp-gen-btn .dsh-gp-gen-spin, .dsh-gp-gen-btn .dsh-gp-gen-cancel {
  grid-area:1/1; display:inline-flex; align-items:center; justify-content:center;
  transition:opacity .12s ease; }
.dsh-gp-gen-btn { display:inline-grid; place-items:center; }
.dsh-gp-gen-btn .dsh-gp-gen-cancel { opacity:0; }
.dsh-gp-gen-btn:hover .dsh-gp-gen-spin { opacity:0; }
.dsh-gp-gen-btn:hover .dsh-gp-gen-cancel { opacity:1; }
.dsh-gp-gen-btn:hover { background:var(--hover); border-color:var(--danger); color:var(--danger); }
.dsh-gp-write-status { flex:1; min-width:0; font-size:11px; color:var(--muted); line-height:1.45; }
.dsh-gp-detail-actions { display:flex; gap:6px; margin-top:6px; }
.dsh-gp-detail-actions .dsh-gp-btn { font-size:11px; padding:0 8px; }
.dsh-gp-changes { border-top:1px solid var(--border); padding:8px; display:flex; flex-direction:column; gap:6px;
  max-height:min(320px, 45vh); overflow-y:auto; }
.dsh-gp-conflict-banner { flex:none; background:color-mix(in srgb,var(--dsh-gp-modified) 14%,transparent);
  border:1px solid color-mix(in srgb,var(--dsh-gp-modified) 40%,transparent);
  color:var(--dsh-gp-modified); border-radius:6px; padding:5px 8px; font-size:11px; font-weight:600; display:flex; align-items:center; gap:5px; }
.dsh-gp-changes-group { display:flex; flex-direction:column; gap:2px; }
.dsh-gp-changes-group-head { flex:none; font-size:11px; color:var(--muted); font-weight:600; padding:3px 5px;
  display:flex; align-items:center; justify-content:space-between; gap:6px; cursor:pointer; user-select:none; border-radius:5px; }
.dsh-gp-changes-group-head:hover { background:var(--hover); color:var(--fg); }
.dsh-gp-group-title { display:inline-flex; align-items:center; gap:4px; }
.dsh-gp-ft-row { display:flex; align-items:center; gap:5px; height:24px; padding:0 8px; font-size:12px; cursor:pointer; border-radius:5px; margin:0 6px; color:var(--fg); user-select:none; transition:background .1s ease; }
.dsh-gp-ft-row:hover { background:var(--hover); }
.dsh-gp-ft-row.active { background:color-mix(in srgb, var(--accent) 14%, transparent); color:var(--accent); font-weight:500; }
.dsh-gp-ft-chev, .dsh-gp-ft-ico { display:inline-flex; align-items:center; justify-content:center; color:var(--muted); flex:none; }
.dsh-gp-ft-chev { width:12px; }
.dsh-gp-ft-name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-gp-ft-badge { flex:none; font-size:10.5px; font-weight:700; font-family:var(--ds-font-family-code, ui-monospace, monospace); }
.dsh-gp-ft-dot { flex:none; font-size:15px; line-height:1; }
.dsh-gp-group-chevron { display:inline-flex; align-items:center; justify-content:center; width:12px; height:12px; color:var(--muted); opacity:0.8; }
.dsh-gp-group-actions { display:flex; align-items:center; gap:2px; flex:none; }
.dsh-gp-changes-group-head .dsh-gp-act { opacity:1; }
.dsh-gp-changes-title { display:flex; align-items:center; justify-content:space-between; gap:6px; padding:2px 0 4px; font-size:11px; color:var(--muted); }
.dsh-gp-changes-list { display:flex; flex-direction:column; gap:2px; max-height:130px; overflow-y:auto; }
.dsh-gp-changes-item { display:flex; align-items:center; gap:4px; padding:3px 6px; border-radius:5px;
  font-size:11.5px; line-height:1.45; color:var(--fg); cursor:pointer; min-width:0; transition:background .1s ease; }
.dsh-gp-changes-item:hover { background:var(--hover); }
.dsh-gp-changes-item.active { background:color-mix(in srgb, var(--accent) 12%, transparent); font-weight:600; }
.dsh-gp-changes-groups { display:flex; flex-direction:column; gap:4px; }
.dsh-gp-changes-code { flex:none; font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace); font-size:10px;
  width:18px; font-weight:700; text-align:center; color:var(--fg); align-self:center; }
.dsh-gp-changes-code[data-letter="U"], .dsh-gp-changes-code[data-letter="A"] { color:var(--current); }
.dsh-gp-changes-code[data-letter="M"], .dsh-gp-changes-code[data-letter="R"] { color:var(--dsh-gp-modified); }
.dsh-gp-changes-code[data-letter="D"], .dsh-gp-changes-code[data-letter="C"] { color:var(--danger); }
.dsh-gp-changes-file { flex:0 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  line-height:inherit; align-self:baseline; }
.dsh-gp-changes-spacer { flex:1; min-width:0; }
.dsh-gp-changes-stat { flex:none; display:inline-flex; align-items:baseline; gap:4px;
  font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace); font-size:10.5px;
  font-variant-numeric:tabular-nums; line-height:inherit; user-select:none; margin-left:4px;
  align-self:baseline; }
.dsh-gp-stat-add { color:var(--current); font-weight:600; }
.dsh-gp-stat-del { color:var(--danger); font-weight:600; }
.dsh-gp-act { opacity:0; width:22px; height:20px; padding:0; display:inline-flex; align-items:center;
  justify-content:center; border:1px solid transparent; background:transparent; color:var(--muted);
  cursor:pointer; border-radius:5px; flex:none; align-self:center;
  transition:background .12s ease, color .12s ease, border-color .12s ease, opacity .12s ease; }
.dsh-gp-changes-item:hover .dsh-gp-act, .dsh-gp-act:focus-visible { opacity:1; }
.dsh-gp-act:hover { background:var(--panel-bg); border-color:var(--control-border); color:var(--fg); }
.dsh-gp-act.danger:hover { color:var(--danger); border-color:color-mix(in srgb, var(--danger) 45%, transparent); }
.dsh-gp-msg-row { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
.dsh-gp-msg-text { display:inline-flex; align-items:flex-start; gap:6px; min-width:0; flex:1; white-space:pre-wrap; word-break:break-word; }
.dsh-gp-msg-text .dsh-gp-spinner { color:var(--accent); margin-top:2px; flex:none; }
.dsh-gp-msg-dismiss { flex:none; width:18px; height:18px; padding:0; display:inline-flex; align-items:center; justify-content:center;
  border:1px solid transparent; border-radius:4px; background:transparent; color:var(--muted); cursor:pointer;
  transition:background .12s ease, color .12s ease; }
.dsh-gp-msg-dismiss:hover { background:color-mix(in srgb, var(--fg) 8%, transparent); color:var(--fg); }
.dsh-gp-msg-dismiss:focus-visible, .dsh-gp-msg-toggle:focus-visible, .dsh-gp-msg-select:focus-visible {
  outline:1.5px solid var(--accent); outline-offset:1px; }
.dsh-gp-msg-actions { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:7px; }
.dsh-gp-msg-remote-label { font-size:11px; color:var(--muted); }
.dsh-gp-msg-select { height:24px; max-width:140px; padding:0 6px; font-size:11px; color:var(--fg);
  background:var(--panel-bg); border:1px solid var(--control-border); border-radius:5px; cursor:pointer; }
.dsh-gp-msg-fix { border-color:color-mix(in srgb, var(--accent) 45%, transparent);
  background:color-mix(in srgb, var(--accent) 12%, var(--panel-bg)); color:var(--accent); font-weight:600; }
.dsh-gp-msg-fix:hover:not(:disabled) { border-color:var(--accent);
  background:color-mix(in srgb, var(--accent) 18%, var(--panel-bg)); }
.dsh-gp-msg-toggle { display:inline-flex; align-items:center; gap:3px; padding:2px 6px; height:22px;
  font-size:11px; color:var(--muted); background:transparent; border:1px solid transparent;
  border-radius:4px; cursor:pointer; transition:background .12s ease, color .12s ease; }
.dsh-gp-msg-toggle:hover { background:color-mix(in srgb, var(--fg) 7%, transparent); color:var(--fg); }
.dsh-gp-msg-raw-wrap { margin-top:6px; border:1px solid color-mix(in srgb, var(--danger) 24%, var(--border));
  border-radius:5px; background:color-mix(in srgb, var(--bg) 72%, var(--panel-bg)); overflow:hidden; }
.dsh-gp-msg-raw-head { display:flex; align-items:center; justify-content:space-between; padding:3px 7px;
  border-bottom:1px solid color-mix(in srgb, var(--danger) 16%, var(--border)); font-size:10.5px; color:var(--muted); }
.dsh-gp-msg-raw { margin:0; padding:6px 8px; max-height:140px; overflow:auto; font-size:10.5px; line-height:1.45;
  font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);
  color:var(--fg); opacity:0.88; white-space:pre-wrap; word-break:break-word; user-select:text; }
.dsh-gp-cancel { display:inline-flex; align-items:center; gap:4px; flex:none; cursor:pointer;
  font-size:10.5px; line-height:1; padding:3px 7px; border-radius:5px;
  color:var(--danger); background:transparent; border:1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  transition:background .12s ease, color .12s ease; }
.dsh-gp-cancel:hover { background:color-mix(in srgb, var(--danger) 12%, transparent); }
.dsh-gp-cancel .dsh-icon { vertical-align:0; }
.dsh-gp-fallbacks { display:flex; flex-direction:column; gap:3px; margin-top:6px;
  padding-top:6px; border-top:1px dashed var(--border); }
.dsh-gp-fallback { font-size:11px; line-height:1.5; color:var(--dsh-gp-modified);
  word-break:break-word; white-space:pre-wrap; }
.dsh-gp-tip { position:fixed; z-index:9999; pointer-events:none; padding:4px 9px; border-radius:6px;
  font-size:11px; line-height:16px; white-space:nowrap; color:#EDF2F7; background:#0F172A;
  border:1px solid rgba(255,255,255,0.12); box-shadow:0 6px 18px rgba(0,0,0,.32); }
.dsh-gp-btn-ico { display:inline-flex; align-items:center; margin-right:2px; }
.dsh-icon { display:inline-block; vertical-align:-2px; flex:none; }
.dsh-gp-changes-diff { border:1px solid var(--border); border-radius:6px; margin-top:4px; overflow:hidden; }
.dsh-gp-changes-diff .dsh-gp-changes-head { padding:4px 8px; background:var(--panel-bg); }
.dsh-gp-changes-pre { max-height:240px; overflow:auto; font-size:11.5px; font-family:var(--ds-font-family-code,ui-monospace,SFMono-Regular,Menlo,monospace);
  line-height:1.55; padding:4px 0; margin:0; background:var(--panel-bg); }
.dsh-gp-diff-line { padding:0 6px; white-space:pre-wrap; word-break:break-all; display:flex; gap:8px; }
.dsh-gp-diff-line-num { width:28px; text-align:right; color:var(--muted); opacity:0.6; flex:none; user-select:none; font-variant-numeric:tabular-nums; }
.dsh-gp-diff-line-text { flex:1; min-width:0; }
.dsh-gp-diff-line.add { background:color-mix(in srgb,var(--current) 12%,transparent); color:var(--current); }
.dsh-gp-diff-line.del { background:color-mix(in srgb,var(--danger) 12%,transparent); color:var(--danger); }
.dsh-gp-diff-line.hunk { background:color-mix(in srgb,var(--accent) 12%,transparent); color:var(--accent); font-weight:600; }
.dsh-gp-changes-empty { padding:10px; font-size:11.5px; color:var(--muted); }
.dsh-gp.has-diff .dsh-gp-write { flex:1; min-height:0; display:flex; flex-direction:column; }
.dsh-gp.has-diff .dsh-gp-changes { flex:1; min-height:0; max-height:none; display:flex; flex-direction:column; overflow:hidden; }
.dsh-gp.has-diff .dsh-gp-changes-groups { flex:none; max-height:min(160px, 28vh);
  display:flex; flex-direction:column; gap:4px; overflow-y:auto; }
.dsh-gp.has-diff .dsh-gp-changes-diff { flex:1; min-height:0; display:flex; flex-direction:column; margin-top:4px; }
.dsh-gp.has-diff .dsh-gp-changes-diff .dsh-gp-changes-head { flex:none; }
.dsh-gp.has-diff .dsh-gp-changes-pre { flex:1; min-height:0; max-height:none; overflow:auto; }
.dsh-gp.has-diff .dsh-gp-changes-empty { flex:1; min-height:0; display:flex; align-items:center; justify-content:center; }
.dsh-gp.has-diff .dsh-gp-body { display:none; }
.dsh-gp-empty { padding:20px 10px; text-align:center; color:var(--muted); }
.dsh-gp-warn { flex:1; display:flex; align-items:center; justify-content:center;
  padding:24px; text-align:center; color:var(--dsh-gp-modified); font-size:12px; line-height:1.7; }
.dsh-gp-detail { border-top:1px solid var(--border); padding:8px 10px; font-size:11.5px;
  background:var(--panel-bg); max-height:126px; overflow:auto; word-break:break-word; line-height:1.5; }
.dsh-gp-graph-wrap { width:100%; overflow:hidden; }
.dsh-gp-col-head-row { display:flex; align-items:center; width:100%; height:28px; font-size:12px;
  color:var(--dsw-alias-label-tertiary,var(--muted)); user-select:none;
  border-bottom:1px solid var(--border); box-sizing:border-box; }
.dsh-gp-col-cell { position:relative; display:flex; align-items:center; justify-content:center;
  height:100%; font-weight:600; flex:none; box-sizing:border-box; cursor:grab;
  padding:0 6px; overflow:hidden; transition:background .1s ease, opacity .1s ease; }
.dsh-gp-col-cell:hover { background:var(--hover); color:var(--fg); }
.dsh-gp-col-cell.dragging { opacity:0.45; cursor:grabbing; }
.dsh-gp-col-cell.drop-before { box-shadow:inset 2px 0 0 var(--accent); }
.dsh-gp-col-cell.drop-after { box-shadow:inset -2px 0 0 var(--accent); }
.dsh-gp-col-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; pointer-events:none; }
.dsh-gp-col-resize { position:absolute; right:-3px; top:0; bottom:0; width:7px; cursor:col-resize; touch-action:none; z-index:5; }
.dsh-gp-col-resize::after { content:''; position:absolute; left:3px; top:6px; bottom:6px;
  width:1px; background:var(--border); opacity:0.7; }
.dsh-gp-col-resize:hover::after, .dsh-gp-col-resize:active::after { left:2px; width:2px; background:var(--accent); opacity:1; }
.dsh-gp-filter-bar { display:flex; align-items:center; gap:6px; padding:5px 8px; margin:4px 8px;
  background:var(--panel-bg); border:1px solid var(--border); border-radius:6px; font-size:12px; }
.dsh-gp-filter-ico { display:inline-flex; align-items:center; color:var(--current); }
.dsh-gp-filter-label { color:var(--muted); font-size:11.5px; }
.dsh-gp-filter-tag { font-weight:600; font-size:12px; color:var(--fg); background:var(--bg);
  border:1px solid var(--border); padding:1px 7px; border-radius:999px; max-width:180px;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-gp-filter-clear { margin-left:auto; display:inline-flex; align-items:center; gap:3px;
  padding:2px 7px; font-size:11px; color:var(--muted); background:transparent;
  border:1px solid var(--control-border); border-radius:5px; cursor:pointer; }
.dsh-gp-filter-clear:hover { color:var(--fg); background:var(--hover); }
.dsh-gp-graph-toolbar { display:flex; align-items:center; gap:6px; padding:6px 0 4px; width:100%; box-sizing:border-box; }
.dsh-gp-graph-search-wrap { position:relative; flex:1; min-width:0; display:flex; align-items:center; }
.dsh-gp-graph-search-icon { position:absolute; left:7px; color:var(--muted); pointer-events:none; display:flex; align-items:center; }
.dsh-gp-graph-search-input { width:100%; height:26px; box-sizing:border-box; padding:0 22px 0 24px;
  font-size:11.5px; color:var(--fg); background:var(--panel-bg); border:1px solid var(--control-border);
  border-radius:6px; outline:none; transition:border-color .12s ease; }
.dsh-gp-graph-search-input::placeholder {
  color:var(--dsw-alias-label-tertiary,var(--muted));
  opacity:1;
}
.dsh-gp-graph-search-input:focus { border-color:var(--accent); }
.dsh-gp-graph-search-clear { position:absolute; right:4px; border:none; background:transparent;
  cursor:pointer; color:var(--muted); padding:2px; display:flex; align-items:center; }
.dsh-gp-graph-search-clear:hover { color:var(--fg); }
.dsh-gp-graph-branch-select-wrap { flex:none; max-width:45%; }
.dsh-gp-graph-branch-select { height:26px; box-sizing:border-box; padding:0 6px; font-size:11.5px;
  color:var(--fg); background:var(--panel-bg); border:1px solid var(--control-border); border-radius:6px;
  outline:none; cursor:pointer; max-width:130px; text-overflow:ellipsis; white-space:nowrap; }
.dsh-gp-graph-branch-select:focus { border-color:var(--accent); }
`

let styleInjected = false
export function ensureStyle(): void {
  if (styleInjected) return
  styleInjected = true
  const tag = document.createElement('style')
  tag.dataset.plugin = 'dsh-git-panel'
  tag.textContent = STYLE
  document.head.appendChild(tag)
}

export interface PanelMessage {
  text: string
  kind: 'ok' | 'err'
  raw?: string
  showAuthForm?: boolean
  quickFix?: GitQuickFix
}

/** 全局常驻操作状态字典：按工作区路径 path 保持 busy 和 message 状态 */
export const GLOBAL_GIT_BUSY_MAP = new Map<string, { busy?: boolean; pendingOp?: string | null; message?: PanelMessage | null }>()

/** 右键菜单项的统一图标前缀（与全插件同一套图标）。 */
function menuIcon(name: IconName): React.ReactElement {
  return <span className="dsh-gp-menu-ico">{icon(name, 13)}</span>
}

/**
 * 即时 tooltip 的属性展开助手。
 *
 * 自绘 tooltip 需要在 mouseenter/leave 与 focus/blur 四处接线（键盘可达性要求
 * 焦点也要出提示），手写四遍既啰嗦又容易漏掉 focus 那两条。这里统一展开。
 */
function tipProps(text: string): {
  onMouseEnter: (event: React.MouseEvent<HTMLElement>) => void
  onMouseLeave: () => void
  onFocus: (event: React.FocusEvent<HTMLElement>) => void
  onBlur: () => void
} {
  return {
    onMouseEnter: (event) => showTip(event.currentTarget, text),
    onMouseLeave: hideTip,
    onFocus: (event) => showTip(event.currentTarget, text),
    onBlur: hideTip,
  }
}

/** 状态字母 → 本地化词汇键。 */
const BADGE_LABEL_KEY: Record<string, string> = {
  U: 'changes.mark.untracked',
  M: 'changes.mark.modified',
  A: 'changes.mark.added',
  D: 'changes.mark.deleted',
  R: 'changes.mark.renamed',
  C: 'changes.mark.conflict',
}

/**
 * 变更行首的状态徽章：porcelain 原始码 → 单个语义字母。
 *
 * 字母来自 `changeBadgeOf()`（即文件树装饰用的 `statusLetter`），因此同一个文件
 * 在面板与右侧「文件」树里是**同一个字母**。悬停给出本地化解释；冲突类额外附上
 * 原始码（`UD` / `UA` / `DD` …决定了该先取哪一侧，单靠 `C` 丢失了这层信息）。
 */
function ChangeBadge(props: { code: string }): React.ReactElement {
  const t = useT()
  const letter = changeBadgeOf(props.code)
  const label = t(BADGE_LABEL_KEY[letter] ?? 'changes.mark.modified')
  const tip = letter === 'C' ? `${label} (${props.code})` : label
  return (
    <span className="dsh-gp-changes-code" data-letter={letter} {...tipProps(tip)}>{letter}</span>
  )
}

/** 文件增删行统计徽章：增行绿色（+N），减行红色（-M）。 */
function FileStats(props: { insertions?: number; deletions?: number }): React.ReactElement | null {
  const { insertions, deletions } = props
  const hasIns = typeof insertions === 'number' && insertions > 0
  const hasDel = typeof deletions === 'number' && deletions > 0
  if (!hasIns && !hasDel) return null

  const title = `${hasIns ? `+${insertions}` : ''}${hasIns && hasDel ? ', ' : ''}${hasDel ? `-${deletions}` : ''}`
  return (
    <span className="dsh-gp-changes-stat" {...tipProps(title)}>
      {hasIns ? <span className="dsh-gp-stat-add">+{insertions}</span> : null}
      {hasDel ? <span className="dsh-gp-stat-del">-{deletions}</span> : null}
    </span>
  )
}

/**
 * 变更行尾的操作按钮：统一图标 + 即时 tooltip。
 *
 * 图标一律取自 icons.tsx，保证与视图内其它按钮同一套视觉语言；提示用自绘
 * tooltip（原生 title 有延迟，用户看不到就会「不知道这按钮干啥」）。
 */
function RowAction(props: {
  icon: IconName
  label: string
  danger?: boolean
  onClick: (event: React.MouseEvent) => void
}): React.ReactElement {
  const { icon: name, label, danger, onClick } = props
  return (
    <button
      type="button"
      className={`dsh-gp-act${danger === true ? ' danger' : ''}`}
      aria-label={label}
      onMouseEnter={(event) => showTip(event.currentTarget, label)}
      onMouseLeave={hideTip}
      onFocus={(event) => showTip(event.currentTarget, label)}
      onBlur={hideTip}
      onClick={onClick}
    >
      {icon(name, 13)}
    </button>
  )
}

/** 比较两次拉取的分支数据是否完全一致（用于后台静默刷新防抖）。 */
export function areBranchesEqual(a: BranchesView | null, b: BranchesView | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.repo !== b.repo || a.current !== b.current) return false
  if (a.local.length !== b.local.length || a.remote.length !== b.remote.length) return false
  for (let i = 0; i < a.local.length; i++) {
    const l1 = a.local[i]!
    const l2 = b.local[i]!
    if (
      l1.name !== l2.name ||
      l1.sha !== l2.sha ||
      l1.date !== l2.date ||
      l1.current !== l2.current ||
      l1.ahead !== l2.ahead ||
      l1.behind !== l2.behind ||
      l1.subject !== l2.subject ||
      l1.author !== l2.author
    ) return false
  }
  for (let i = 0; i < a.remote.length; i++) {
    const r1 = a.remote[i]!
    const r2 = b.remote[i]!
    if (
      r1.name !== r2.name ||
      r1.sha !== r2.sha ||
      r1.date !== r2.date ||
      r1.subject !== r2.subject ||
      r1.author !== r2.author
    ) return false
  }
  return true
}

/** GitLens 风格的分支行（双行信息分层）：单击查看右侧图谱，双击激活，右键打开菜单。 */
const BranchRowView = memo(function BranchRowView(props: {
  row: BranchRow
  isRemote: boolean
  current?: string
  busy: boolean
  onSelect?: (branch: string) => void
  onActivate: (branch: string) => void
  onPull?: () => void
  onContextMenu: (event: React.MouseEvent, row: BranchRow, isRemote: boolean) => void
}): React.ReactElement {
  const { row, isRemote, current, busy, onSelect, onActivate, onPull, onContextMenu } = props
  const t = useT()
  const isCurrent = !isRemote && row.name === current
  const badges = [
    !isRemote && row.ahead ? (
      <span key="a" className="dsh-gp-badge ahead">{icon('arrowUp', 11)}{row.ahead}</span>
    ) : null,
    !isRemote && row.behind ? (
      <span
        key="b"
        className={`dsh-gp-badge behind ${busy && isCurrent ? 'busy' : ''}`}
        style={{ cursor: isCurrent && !busy ? 'pointer' : 'default' }}
        title={busy && isCurrent ? t('panel.pullingNow') : t('panel.behindHint', { count: String(row.behind) })}
        onClick={(e) => {
          if (isCurrent && !busy && onPull) {
            e.stopPropagation()
            onPull()
          }
        }}
      >
        {busy && isCurrent ? <span className="dsh-gp-spinner" /> : icon('arrowDown', 11)}
        {busy && isCurrent ? t('panel.pullingNow') : row.behind}
      </span>
    ) : null,
    isCurrent ? <span key="c" className="dsh-gp-badge current">{t('badge.current')}</span> : null,
  ]
  const dateText = row.date ? row.date.slice(5, 16).replace('T', ' ') : ''
  const authorText = row.author ?? ''
  const commitFull = `${row.subject ?? ''}${authorText ? ` · ${authorText}` : ''}${dateText ? ` (${dateText})` : ''}`
  return (
    <div
      className="dsh-gp-row"
      title={`${row.name}\n${commitFull}${onSelect ? `\n${t('row.clickToGraph')}` : ''}`}
      onClick={() => {
        if (onSelect) onSelect(row.name)
      }}
      onDoubleClick={() => {
        if (busy) return
        onActivate(row.name)
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onContextMenu(event, row, isRemote)
      }}
    >
      <div className="dsh-gp-row-top">
        <span className="name" title={row.name}>{row.name}</span>
        {badges.some(Boolean) ? <div className="badges">{badges}</div> : null}
      </div>
      {row.subject || dateText ? (
        <div className="dsh-gp-row-bottom" title={commitFull}>
          <span className="commit-msg">{row.subject || '—'}</span>
          {authorText ? <span className="commit-author" title={authorText}>{authorText}</span> : null}
          {dateText ? <span className="commit-date">{dateText}</span> : null}
        </div>
      ) : null}
    </div>
  )
})

/** 共享的图谱几何与文本度量（模块级：稳定的引用）。 */
const ROW_HEIGHT = 28
const LANE_WIDTH = 18
const NODE_RADIUS = 4
const PAD_LEFT = 16
const PAD_TOP = 10
const LANE_COLOR_COUNT = 12

/** 在视口上下额外渲染的行数，保证快速滚动时不闪烁。 */
const GRAPH_BUFFER_ROWS = 10

const laneColor = (lane: number): string => `var(--dsh-gp-lane-${lane % LANE_COLOR_COUNT})`

/** 文本的近似渲染宽度（CJK 字符约为 ASCII 字符的 2 倍）。 */
const labelWidth = (text: string): number =>
  [...text].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 12 : 6.5), 0)

const fitByWidth = (text: string, maxWidth: number): string => {
  let w = 0
  for (let i = 0; i < text.length; i += 1) {
    w += text.charCodeAt(i) > 255 ? 12 : 6.5
    if (w > maxWidth) return `${text.slice(0, i)}…`
  }
  return text
}

/** 提交日期的紧凑展示格式（月-日 时:分），方便在侧栏中对齐阅读。 */
export function formatCommitDate(raw?: string): string {
  if (!raw) return ''
  if (raw.length >= 16) {
    const s = raw.slice(5, 16).replace('T', ' ')
    if (/^\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return s
  }
  if (raw.length >= 10 && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(5, 10)
  }
  return raw.slice(0, 11)
}

/** 单行的分支归属信息。 */
export interface BranchRowInfo {
  branch: string
  isTip: boolean
  isCurrentTip: boolean
}

/**
 * 综合计算每行的分支信息：Tip 提交显示精确分支头，下级提交沿主父链继承所属分支。
 *
 * @param layout - 当前实际渲染的行（可能已被搜索 / 分支筛选裁剪）。
 * @param tips - 分支指针映射。
 * @param currentBranch - 当前检出分支名，用于高亮。
 * @param allCommits - 未裁剪的完整提交集合。分支继承必须建立在完整历史上，
 *   否则搜索结果里不含任何分支 tip 时继承链断裂，分支列会整列空白。
 */
export function resolveBranchInfoByRow(
  layout: LayoutCommit[],
  tips: Record<string, string>,
  currentBranch: string,
  allCommits?: GraphCommit[],
  localBranchNames?: Iterable<string>,
): Map<number, BranchRowInfo> {
  const full: readonly GraphCommit[] = allCommits && allCommits.length > 0 ? allCommits : layout
  const bySha = new Map<string, GraphCommit>()
  for (const c of full) bySha.set(c.sha, c)

  const branchBySha = new Map<string, { branch: string; isTip: boolean }>()

  const localSet = localBranchNames !== undefined ? new Set(localBranchNames) : null
  const tipKeys = Object.keys(tips)
  const rankOf = (name: string): number => {
    if (name === currentBranch) return 0
    if (localSet !== null) return localSet.has(name) ? 1 : 2
    return tipKeys.some((k) => k !== name && k.endsWith(`/${name}`)) ? 1 : 2
  }

  const sorted = Object.entries(tips)
    .filter(([, sha]) => bySha.has(sha))
    .sort(([a], [b]) => rankOf(a) - rankOf(b) || a.localeCompare(b))

  // 1. 优先记录所有精确 Tip
  for (const [branch, sha] of sorted) {
    if (!branchBySha.has(sha)) {
      branchBySha.set(sha, { branch, isTip: true })
    }
  }

  // 2. 从每个 Tip 向下追踪主父链（parents[0]）传递分支名
  for (const [branch, sha] of sorted) {
    let curr = bySha.get(sha)
    while (curr && curr.parents && curr.parents.length > 0) {
      const pSha = curr.parents[0]
      const p = bySha.get(pSha)
      if (!p) break
      if (!branchBySha.has(pSha)) {
        branchBySha.set(pSha, { branch, isTip: false })
      }
      curr = p
    }
  }

  // 3. 回退：命中行不在任何分支的主父链上（搜索命中的历史提交、合并的次级父链、
  //    或视图里根本没有分支 tip）时，按「分支可达性」补齐所属分支，
  //    否则分支列会整列空白。仅在确有缺口时计算，无缺口零开销。
  const unresolved = layout.filter((c) => !branchBySha.has(c.sha))
  if (unresolved.length > 0) {
    const reachByBranch: Array<{ branch: string; reach: Set<string> }> = []
    for (const [branch, sha] of sorted) {
      const reach = new Set<string>()
      const queue = [sha]
      while (queue.length > 0) {
        const cur = queue.pop() as string
        if (reach.has(cur)) continue
        reach.add(cur)
        const commit = bySha.get(cur)
        if (!commit) continue
        for (const p of commit.parents) {
          if (!reach.has(p) && bySha.has(p)) queue.push(p)
        }
      }
      reachByBranch.push({ branch, reach })
    }
    for (const c of unresolved) {
      for (const entry of reachByBranch) {
        if (entry.reach.has(c.sha)) {
          branchBySha.set(c.sha, { branch: entry.branch, isTip: false })
          break
        }
      }
    }
  }

  const byRow = new Map<number, BranchRowInfo>()
  for (const c of layout) {
    const info = branchBySha.get(c.sha)
    if (info) {
      byRow.set(c.row, {
        branch: info.branch,
        isTip: info.isTip,
        isCurrentTip: info.isTip && info.branch === currentBranch,
      })
    }
  }
  return byRow
}

/**
 * 由实际分支名推导分支列宽，避免固定 64px 把 `point-co-10-12-17:05`
 * 这类分支名截成 `point-co-…`。
 *
 * 上下限：至少 64px 保证列头「分支」可读；至多占净宽 30%，否则窄侧栏里
 * 分支列会把提交列挤没（提交列才是主内容）。
 *
 * @param tips - 分支指针映射（其键即渲染到该列的分支名）。
 * @param usableWidth - 图谱净可用宽度。
 * @returns 分支列像素宽度。
 */
export function branchColumnWidth(tips: Record<string, string>, usableWidth: number): number {
  let need = 64
  for (const name of Object.keys(tips)) {
    // +14 = 两侧各 6px 内边距 + 2px 余量；渲染侧用 branchWidth - 6 做截断，
    // 因此最长分支名有 8px 富余，不会被 "…" 截掉。
    const w = Math.ceil(labelWidth(name)) + 14
    if (w > need) need = w
  }
  return Math.min(need, Math.max(64, Math.floor(usableWidth * 0.3)))
}

/** 作者列最小可见宽度：窄栏亦保留显示，防止「提交人」列缺失。 */
const AUTHOR_MIN_WIDTH = 56
/** 作者列自动推导上限与占净宽比例上限（用户手工可拖得更宽）。 */
const AUTHOR_MAX_WIDTH = 110
const AUTHOR_MAX_RATIO = 0.2

/**
 * 由实际作者名推导作者列默认建议宽，保证始终 >= AUTHOR_MIN_WIDTH。
 */
export function authorColumnWidth(authors: Iterable<string>, usableWidth: number): number {
  let need = AUTHOR_MIN_WIDTH
  for (const name of authors) {
    const w = Math.ceil(labelWidth(name)) + 16
    if (w > need) need = w
  }
  const cap = Math.max(AUTHOR_MIN_WIDTH, Math.min(AUTHOR_MAX_WIDTH, Math.floor(usableWidth * AUTHOR_MAX_RATIO)))
  return Math.min(need, cap)
}

/**
 * 图谱标签页的 SVG 主体，按其几何信息做 memo：点击某个节点只更新详情条，
 * 因此 300 个提交的 DOM 在点击时不会重建。支持任意 5 列顺序与自适应裁剪，
 * 只渲染可见视口内（±一个缓冲区）的行；SVG 保持完整高度。
 */
const GraphSvg = memo(function GraphSvg(props: {
  layout: LayoutCommit[]
  graph: GraphView
  localBranchNames?: readonly string[]
  colById: Record<GraphColId, ResolvedGraphCol>
  graphWidth: number
  height: number
  onSelect: (commit: LayoutCommit) => void
  onContextMenu?: (event: React.MouseEvent, commit: LayoutCommit) => void
}): React.ReactElement {
  const { layout, graph, localBranchNames, colById, graphWidth, height, onSelect, onContextMenu } = props
  const rawClipId = useId()
  const lanesClipId = `gp-lanes-${rawClipId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const lanesCol = colById.lanes
  const commitCol = colById.commit
  const branchCol = colById.branch
  const authorCol = colById.author
  const dateCol = colById.date
  const textX = commitCol.x + 8
  const rootRef = useRef<SVGSVGElement>(null)  // 可见行的窗口；Infinity = "尚未测量"（渲染全部内容，
  // 直到 layout effect 测量出真实视口）。
  const [viewport, setViewport] = useState({ first: 0, last: Infinity })

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const scroller = root.closest<HTMLElement>('.dsh-gp-body')
    if (!scroller) return
    const measure = (): void => {
      const rect = root.getBoundingClientRect()
      const srect = scroller.getBoundingClientRect()
      // getBoundingClientRect 返回的是被 CSS zoom 放大后的像素，而 clientHeight /
      // 行高 / 内边距是未缩放的布局像素。宿主 body 带 zoom（实测 1.25）时直接相减
      // 会让行窗口随滚动量线性偏大、视口上方露白；visibleRowWindow 内先除以 zoom 归一。
      // zoom 由「gBCR 高度 / 未缩放 offsetHeight」推得（两者同为 border-box，比值即缩放）。
      const zoom = scroller.offsetHeight > 0 ? srect.height / scroller.offsetHeight : 1
      const { first, last } = visibleRowWindow({
        svgTop: rect.top,
        scrollerTop: srect.top,
        scrollerClientHeight: scroller.clientHeight,
        zoom,
        padTop: PAD_TOP,
        rowHeight: ROW_HEIGHT,
        bufferRows: GRAPH_BUFFER_ROWS,
        totalRows: layout.length,
      })
      setViewport((prev) => (prev.first === first && prev.last === last ? prev : { first, last }))
    }
    measure()
    let raf = 0
    const onScroll = (): void => {
      if (raf !== 0) return
      raf = requestAnimationFrame(() => {
        raf = 0
        measure()
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(onScroll)
    ro.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      ro.disconnect()
      if (raf !== 0) cancelAnimationFrame(raf)
    }
  }, [layout])

  const bySha = useMemo(() => {
    const map = new Map<string, LayoutCommit>()
    for (const c of layout) map.set(c.sha, c)
    return map
  }, [layout])

  const xOf = (lane: number): number => lanesCol.x + PAD_LEFT + lane * LANE_WIDTH
  const yOf = (row: number): number => PAD_TOP + row * ROW_HEIGHT

  const tipBranches = useMemo(
    () => Object.entries(graph.tips).filter(([, sha]) => bySha.has(sha)),
    [graph.tips, bySha],
  )
  // 综合计算每行的分支信息：Tip 提交显示精确分支头，下级提交沿主父链继承所属分支。
  // 必须传入未裁剪的 graph.commits：搜索结果通常不含分支 tip，
  // 只在裁剪后的 layout 上推导会让分支列整列空白。
  const branchInfoByRow = useMemo(
    () => resolveBranchInfoByRow(layout, graph.tips, graph.current, graph.commits, localBranchNames),
    [layout, graph.tips, graph.current, graph.commits, localBranchNames],
  )

  // 缓存截断结果：仅在列宽真正变化时重新计算。
  const subjects = useMemo(
    () => new Map(layout.map((c) => [c.sha, fitByWidth(c.subject, Math.max(16, commitCol.width - 14))])),
    [layout, commitCol.width],
  )
  const branchTexts = useMemo(
    () => new Map([...branchInfoByRow.entries()].map(([row, info]) => [row, fitByWidth(info.branch, Math.max(16, branchCol.width - 8))])),
    [branchInfoByRow, branchCol.width],
  )
  const dates = useMemo(
    () => new Map(layout.map((c) => [c.sha, fitByWidth(formatCommitDate(c.date), Math.max(16, dateCol.width - 8))])),
    [layout, dateCol.width],
  )
  const authors = useMemo(
    () => new Map(layout.map((c) => [c.sha, fitByWidth(c.author, Math.max(16, authorCol.width - 8))])),
    [layout, authorCol.width],
  )

  const isTipCommit = (commit: LayoutCommit): boolean =>
    tipBranches.some(([, sha]) => sha === commit.sha)
  const nodeFill = (commit: LayoutCommit): string => {
    const isCurrentTip = tipBranches.some(([branch, sha]) => sha === commit.sha && branch === graph.current)
    return isCurrentTip ? 'var(--current)' : laneColor(commit.lane)
  }

  const last = Math.min(viewport.last, layout.length - 1)
  const inWindow = (row: number): boolean => row >= viewport.first && row <= last

  const edges: React.ReactElement[] = []
  const dots: React.ReactElement[] = []
  const rowRows: React.ReactElement[] = []
  layout.forEach((commit) => {
    const parents = commit.parents
      .map((parentSha) => bySha.get(parentSha))
      .filter((parent): parent is LayoutCommit => parent !== undefined)
    // 只要边的行区间与视口相交就绘制，避免长合并边在滚动时整段漏画。
    const rowLo = parents.length > 0 ? Math.min(commit.row, ...parents.map((p) => p.row)) : commit.row
    const rowHi = parents.length > 0 ? Math.max(commit.row, ...parents.map((p) => p.row)) : commit.row
    const drawEdges = rowHi >= viewport.first && rowLo <= last
    if (!drawEdges) return
    const x = xOf(commit.lane)
    const y = yOf(commit.row)
    const color = laneColor(commit.lane)
    parents.forEach((parent) => {
      const px = xOf(parent.lane)
      const py = yOf(parent.row)
      // 统一走 path：同泳道为竖直线，跨泳道为两端切线垂直的圆滑曲线。
      const edge = graphEdgePath(x, y, px, py, ROW_HEIGHT)
      edges.push(
        <path key={`e-${commit.sha}-${parent.sha}`} d={edge.d} fill="none"
          stroke={color} strokeWidth={EDGE_STROKE_WIDTH} strokeLinecap="round"
          strokeLinejoin="round" opacity="0.95" />,
      )
    })
    if (!inWindow(commit.row)) return
    dots.push(
      <g key={`d-${commit.sha}`} style={{ pointerEvents: 'none' }}>
        <circle cx={x} cy={y} r={NODE_RADIUS + 2} fill="transparent" />
        {/* 空心圆环节点：普通提交用背景色填充遮住穿过的连线，tip 实心强调。 */}
        <circle
          cx={x} cy={y} r={NODE_RADIUS}
          fill={isTipCommit(commit) ? nodeFill(commit) : 'var(--bg)'}
          stroke={isTipCommit(commit) ? 'var(--bg)' : nodeFill(commit)}
          strokeWidth={isTipCommit(commit) ? 1.5 : EDGE_STROKE_WIDTH}
        />
      </g>,
    )
    rowRows.push(
      <g
        key={`n-${commit.sha}`}
        className="dsh-gp-graph-row"
        onClick={() => onSelect(commit)}
        onContextMenu={(event) => {
          event.preventDefault()
          if (onContextMenu) onContextMenu(event, commit)
        }}
        style={{ cursor: 'pointer' }}
      >
        <title>{`${commit.subject}\n\nSHA: ${commit.sha}\nAuthor: ${commit.author}\nDate: ${commit.date}`}</title>
        <rect
          x={0}
          y={y - ROW_HEIGHT / 2}
          width={graphWidth}
          height={ROW_HEIGHT}
          fill="transparent"
          className="dsh-gp-graph-row-bg"
        />
        <text x={textX} y={y + 3.5} fontSize="12" fill="var(--fg)" style={{ pointerEvents: 'none' }}>
          {subjects.get(commit.sha) ?? commit.subject}
        </text>
      </g>,
    )
  })

  return (
    <svg ref={rootRef} width={graphWidth} height={height} style={{ display: 'block', cursor: 'default' }}>
      <defs>
        <clipPath id={lanesClipId}>
          <rect x={lanesCol.x} y={0} width={lanesCol.width} height={height} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${lanesClipId})`}>{edges}</g>
      {rowRows}
      <g clipPath={`url(#${lanesClipId})`}>{dots}</g>
      {[...branchInfoByRow.entries()]
        .filter(([row]) => inWindow(row))
        .map(([row, info]) => {
          return (
            <text
              key={`branch-${row}`}
              x={branchCol.x + branchCol.width / 2}
              y={yOf(row) + 4}
              fontSize={info.isTip ? '11' : '10.5'}
              textAnchor="middle"
              fontWeight={info.isCurrentTip ? 700 : info.isTip ? 600 : 400}
              fill={info.isCurrentTip ? 'var(--current)' : info.isTip ? 'var(--fg)' : 'var(--muted)'}
              opacity={info.isTip ? 1 : 0.65}
              style={{ cursor: 'default', pointerEvents: 'none' }}
            >
              <title>{info.branch}{info.isTip ? (info.isCurrentTip ? ' (HEAD)' : ' (Tip)') : ''}</title>
              {branchTexts.get(row) ?? info.branch}
            </text>
          )
        })}
      {layout
        .filter((commit) => inWindow(commit.row))
        .map((commit) => (
          <text
            key={`author-${commit.sha}`}
            x={authorCol.x + authorCol.width / 2}
            y={yOf(commit.row) + 4}
            fontSize="10.5"
            textAnchor="middle"
            fill="var(--muted)"
            opacity={0.8}
            style={{ cursor: 'default', pointerEvents: 'none' }}
          >
            <title>{commit.author}</title>
            {authors.get(commit.sha) ?? commit.author}
          </text>
        ))}
      {layout
        .filter((commit) => inWindow(commit.row))
        .map((commit) => {
          return (
            <text
              key={`date-${commit.sha}`}
              x={dateCol.x + dateCol.width / 2}
              y={yOf(commit.row) + 4}
              fontSize="10.5"
              textAnchor="middle"
              fill="var(--muted)"
              opacity={0.8}
              style={{ cursor: 'default', pointerEvents: 'none', fontVariantNumeric: 'tabular-nums' }}
            >
              <title>{commit.date}</title>
              {dates.get(commit.sha) ?? formatCommitDate(commit.date)}
            </text>
          )
        })}
    </svg>
  )
})

/**
 * 按指定分支筛选提交（从该分支的 tipCommit 出发逆推可达的父祖先提交）。
 */
export function filterCommitsByBranch(
  commits: GraphCommit[],
  tips: Record<string, string>,
  branch: string,
): GraphCommit[] {
  let tipSha = tips[branch]
  if (!tipSha) {
    const entry = Object.entries(tips).find(([k]) => k === branch || k.endsWith(`/${branch}`))
    if (entry) tipSha = entry[1]
  }
  if (!tipSha) return []

  const bySha = new Map<string, GraphCommit>()
  for (const c of commits) bySha.set(c.sha, c)

  const reachable = new Set<string>()
  const queue = [tipSha]
  while (queue.length > 0) {
    const sha = queue.shift()!
    if (reachable.has(sha)) continue
    reachable.add(sha)
    const commit = bySha.get(sha)
    if (commit) {
      for (const p of commit.parents) {
        if (!reachable.has(p) && bySha.has(p)) queue.push(p)
      }
    }
  }
  return commits.filter((c) => reachable.has(c.sha))
}

const GRAPH_COL_LABEL_KEY: Record<GraphColId, string> = {
  lanes: 'graph.col.lanes',
  commit: 'graph.col.commit',
  branch: 'graph.col.branch',
  author: 'graph.col.author',
  date: 'graph.col.date',
}

/** 提交图谱标签页（memoized：其 props 只在加载/缩放时变化）。 */
export const GraphViewComponent = memo(function GraphViewComponent(props: {
  graph: GraphView
  width: number
  layoutMode?: GraphLayoutMode
  branches?: BranchesView | null
  path?: string
  sessionId?: string
  filterBranch?: string | null
  onFilterBranchChange?: (branch: string | null) => void
  onClearFilter?: () => void
  onCherryPick?: (sha: string) => void
  onRevert?: (sha: string) => void
  onCopyHash?: (sha: string) => void
}): React.ReactElement {
  const { graph, width, layoutMode, branches, path, sessionId, filterBranch, onFilterBranchChange, onClearFilter, onCherryPick, onRevert, onCopyHash } = props
  ensureStyle()
  const t = useT()
  const mode: GraphLayoutMode = layoutMode ?? 'compact'
  const [colPrefs, setColPrefs] = useState<GraphColPrefs>(() => readGraphColPrefs(mode))
  const [dragColId, setDragColId] = useState<GraphColId | null>(null)
  const [dropHint, setDropHint] = useState<{ targetId: GraphColId; after: boolean } | null>(null)
  const resizingRef = useRef(false)

  useEffect(() => {
    setColPrefs(readGraphColPrefs(mode))
  }, [mode])
  const [selected, setSelected] = useState<LayoutCommit | null>(null)
  const [contextMenu, setContextMenu] = useState<{
    x: number
    y: number
    commit: LayoutCommit
  } | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedBranch, setSelectedBranch] = useState<string>(filterBranch ?? '')
  const activeBranch = onFilterBranchChange ? (filterBranch ?? '') : selectedBranch

  useEffect(() => {
    if (!onFilterBranchChange) setSelectedBranch(filterBranch ?? '')
  }, [filterBranch, onFilterBranchChange])

  const handleContextMenu = useCallback((event: React.MouseEvent, commit: LayoutCommit) => {
    event.preventDefault()
    event.stopPropagation()
    setSelected(commit)
    const pos = toFixedMenuPos(event.clientX, event.clientY, 180, 80)
    setContextMenu({
      ...pos,
      commit,
    })
  }, [])

  const closeContextMenu = useCallback(() => {
    setContextMenu(null)
  }, [])

  const displayCommits = useMemo(() => {
    let list = graph.commits
    if (activeBranch) {
      list = filterCommitsByBranch(list, graph.tips, activeBranch)
    }
    const q = searchQuery.trim().toLowerCase()
    if (q) {
      list = list.filter((c) => {
        const sub = c.subject.toLowerCase()
        const sha = c.sha.toLowerCase()
        const author = c.author.toLowerCase()
        return sub.includes(q) || sha.includes(q) || author.includes(q)
      })
    }
    return list
  }, [graph.commits, graph.tips, activeBranch, searchQuery])

  const layout = useMemo(() => layoutGraph(displayCommits), [displayCommits])
  const localBranchNames = useMemo(
    () => branches?.local.map((b) => b.name),
    [branches?.local],
  )
  const onSelect = useCallback((commit: LayoutCommit) => {
    setSelected(commit)
    if (path && sessionId) {
      reviewStore.selectCommitAndActivate({
        sessionId,
        cwd: path,
        sha: commit.sha,
        subject: commit.subject,
        author: commit.author,
        date: commit.date,
      })
    }
  }, [path, sessionId])

  // 1. 泳道几何与线图列默认宽：由实际 DAG 泳道数紧凑决定，且保证表头“线图”居中展示宽度
  const lanes = Math.max(1, ...layout.map((c) => c.lane + 1))
  const lanesWidth = Math.max(52, PAD_LEFT + lanes * LANE_WIDTH + 8)
  const height = PAD_TOP + layout.length * ROW_HEIGHT + 12

  // 2. 实测表头内真实可用净宽（自动扣减外层垂直滚动条宽度，防止右边被裁）：
  const graphBoxRef = useRef<HTMLDivElement | null>(null)
  const [innerBoxWidth, setInnerBoxWidth] = useState<number>(0)
  useLayoutEffect(() => {
    const box = graphBoxRef.current
    if (!box) return
    const sync = (): void => {
      const w = Math.floor(box.clientWidth)
      if (w > 0) setInnerBoxWidth((prev) => (prev === w ? prev : w))
    }
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(sync)
    ro.observe(box)
    return () => ro.disconnect()
  }, [])

  const usableWidth = Math.max(200, innerBoxWidth > 0 ? innerBoxWidth : width - 24)
  const defaultBranchWidth = useMemo(
    () => branchColumnWidth(graph.tips, usableWidth),
    [graph.tips, usableWidth],
  )
  const defaultAuthorWidth = useMemo(
    () => authorColumnWidth(layout.map((c) => c.author), usableWidth),
    [layout, usableWidth],
  )

  const colLayout = useMemo(
    () => resolveGraphColumnLayout({
      order: colPrefs.order,
      ratios: colPrefs.ratios,
      autoWidths: {
        lanes: lanesWidth,
        branch: defaultBranchWidth,
        author: defaultAuthorWidth,
        date: 78,
      },
      usableWidth,
    }),
    [colPrefs, lanesWidth, defaultBranchWidth, defaultAuthorWidth, usableWidth],
  )
  const graphWidth = colLayout.totalWidth

  const startResizeCol = useCallback((colIndex: number, e: React.MouseEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    resizingRef.current = true
    const startX = e.clientX
    const z = getUiZoom()
    const snapshotCols = colLayout.columns
    const startWidths = snapshotCols.map((c) => c.width)
    const mins = snapshotCols.map((c) => c.minWidth)
    const orderSnapshot = snapshotCols.map((c) => c.id)

    const applyBoundary = (clientX: number, persist: boolean): void => {
      const nextWidths = resizeGraphColumnBoundary(startWidths, mins, colIndex, (clientX - startX) / z)
      const ratios = widthsToRatios(orderSnapshot, nextWidths)
      setColPrefs((prev) => {
        const next: GraphColPrefs = { order: prev.order, ratios }
        if (persist) saveGraphColPrefs(mode, next)
        return next
      })
    }
    const onMove = (ev: MouseEvent): void => applyBoundary(ev.clientX, false)
    const onUp = (ev: MouseEvent): void => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      applyBoundary(ev.clientX, true)
      window.setTimeout(() => { resizingRef.current = false }, 0)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }, [colLayout.columns, mode])

  const handleResetCols = useCallback((): void => {
    setColPrefs(resetGraphColPrefs(mode))
  }, [mode])

  // 清除历史误存的 localStorage 锁死宽度，确保拉宽侧边栏时永远全响应式自适应
  useEffect(() => {
    try {
      localStorage.removeItem('dsh-gp-graph-col-commit')
      localStorage.removeItem('dsh-gp-graph-col-gap')
    } catch {
      /* 忽略 */
    }
  }, [])

  return (
    <div style={{ padding: '0 8px', position: 'relative', width: '100%', boxSizing: 'border-box' }}>
      {/* 列表上方新增搜索框与分支筛选下拉框 */}
      <div className="dsh-gp-graph-toolbar">
        <div className="dsh-gp-graph-search-wrap">
          <span className="dsh-gp-graph-search-icon">{icon('search', 12)}</span>
          <input
            type="text"
            className="dsh-gp-graph-search-input"
            placeholder={t('graph.search.placeholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery ? (
            <button
              type="button"
              className="dsh-gp-graph-search-clear"
              title={t('menu.cancel')}
              onClick={() => setSearchQuery('')}
            >
              {icon('close', 10)}
            </button>
          ) : null}
        </div>
        <div className="dsh-gp-graph-branch-select-wrap">
          <select
            className="dsh-gp-graph-branch-select"
            value={activeBranch}
            onChange={(e) => {
              const val = e.target.value
              if (onFilterBranchChange) {
                onFilterBranchChange(val || null)
              } else {
                setSelectedBranch(val)
              }
              if (!val && onClearFilter) onClearFilter()
            }}
          >
            <option value="">{t('graph.filter.allBranches')}</option>
            {branches?.local && branches.local.length > 0 && (
              <optgroup label={t('graph.filter.localBranches')}>
                {branches.local.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}{b.current ? ` (${t('badge.current')})` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {branches?.remote && branches.remote.length > 0 && (
              <optgroup label={t('graph.filter.remoteBranches')}>
                {branches.remote.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </div>
      {activeBranch ? (
        <div className="dsh-gp-filter-bar">
          <span className="dsh-gp-filter-ico">{icon('branch', 12)}</span>
          <span className="dsh-gp-filter-label">{t('graph.filter.label')}</span>
          <span className="dsh-gp-filter-tag" title={activeBranch}>{activeBranch}</span>
          <button
            type="button"
            className="dsh-gp-filter-clear"
            title={t('graph.filter.clear')}
            onClick={() => {
              if (onFilterBranchChange) {
                onFilterBranchChange(null)
              } else {
                setSelectedBranch('')
              }
              onClearFilter?.()
            }}
          >
            {icon('close', 11)}
            <span>{t('graph.filter.clear')}</span>
          </button>
        </div>
      ) : null}
      {/* 5 列可拖拽表头 + SVG：总宽度恒等于容器净宽，绝不挤出表格外 */}
      <div ref={graphBoxRef} className="dsh-gp-graph-wrap">
        <div className="dsh-gp-col-head-row" style={{ width: graphWidth }}>
          {colLayout.columns.map((col, idx) => {
            const isDragging = dragColId === col.id
            const isDropBefore = dropHint?.targetId === col.id && !dropHint.after
            const isDropAfter = dropHint?.targetId === col.id && dropHint.after
            const cls = `dsh-gp-col-cell${isDragging ? ' dragging' : ''}${isDropBefore ? ' drop-before' : ''}${isDropAfter ? ' drop-after' : ''}`
            const hasRightHandle = idx < colLayout.columns.length - 1
            return (
              <div
                key={col.id}
                data-col-id={col.id}
                className={cls}
                style={{ width: col.width, ...(idx === colLayout.columns.length - 1 ? {} : { overflow: 'visible' }) }}
                title={t('graph.col.dragTip')}
                draggable
                onDragStart={(e) => {
                  if (resizingRef.current) {
                    e.preventDefault()
                    return
                  }
                  setDragColId(col.id)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', col.id)
                }}
                onDragOver={(e) => {
                  if (!dragColId || dragColId === col.id) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  const r = e.currentTarget.getBoundingClientRect()
                  const after = (e.clientX - r.left) > r.width / 2
                  setDropHint((prev) => (prev && prev.targetId === col.id && prev.after === after ? prev : { targetId: col.id, after }))
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const fromId = (dragColId || e.dataTransfer.getData('text/plain')) as GraphColId
                  if (fromId && fromId !== col.id) {
                    const r = e.currentTarget.getBoundingClientRect()
                    const after = (e.clientX - r.left) > r.width / 2
                    setColPrefs((prev) => {
                      const next: GraphColPrefs = {
                        ...prev,
                        order: reorderGraphCols(prev.order, fromId, col.id, after),
                      }
                      saveGraphColPrefs(mode, next)
                      return next
                    })
                  }
                  setDragColId(null)
                  setDropHint(null)
                }}
                onDragEnd={() => {
                  setDragColId(null)
                  setDropHint(null)
                }}
              >
                <span className="dsh-gp-col-label">{t(GRAPH_COL_LABEL_KEY[col.id])}</span>
                {hasRightHandle ? (
                  <div
                    className="dsh-gp-col-resize"
                    data-resize-col={col.id}
                    draggable={false}
                    title={t('graph.col.dragTip')}
                    onMouseDown={(e) => startResizeCol(idx, e)}
                    onDoubleClick={(e) => {
                      e.stopPropagation()
                      handleResetCols()
                    }}
                  />
                ) : null}
              </div>
            )
          })}
        </div>
        {displayCommits.length === 0 ? (
          <div className="dsh-gp-empty" style={{ padding: '24px 8px' }}>
            {t('graph.filter.empty')}
          </div>
        ) : (
          <GraphSvg
            layout={layout}
            graph={graph}
            localBranchNames={localBranchNames}
            colById={colLayout.byId}
            graphWidth={graphWidth}
            height={height}
            onSelect={onSelect}
            onContextMenu={handleContextMenu}
          />
        )}
      </div>
      {selected ? (
        <div className="dsh-gp-detail">
          <div><b>{selected.subject}</b></div>
          <div>{selected.sha} · {selected.author} · {selected.date}</div>
          {onCherryPick !== undefined || onRevert !== undefined ? (
            <div className="dsh-gp-detail-actions">
              {onCherryPick !== undefined ? (
                <button type="button" className="dsh-gp-btn" onClick={() => onCherryPick(selected.sha)}>{t('op.cherryPick')}</button>
              ) : null}
              {onRevert !== undefined ? (
                <button type="button" className="dsh-gp-btn" onClick={() => onRevert(selected.sha)}>{t('op.revert')}</button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {contextMenu && typeof document !== 'undefined' ? createPortal(
        <>
          <div
            className="dsh-gp-menu-backdrop"
            onClick={closeContextMenu}
            onContextMenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              closeContextMenu()
            }}
          />
          <div className="dsh-gp-menu" style={{ left: contextMenu.x, top: contextMenu.y }}>
            <div
              className="dsh-gp-menu-item"
              onClick={() => {
                const sha = contextMenu.commit.sha
                if (navigator?.clipboard?.writeText) {
                  void navigator.clipboard.writeText(sha)
                }
                if (onCopyHash) {
                  onCopyHash(sha)
                }
                closeContextMenu()
              }}
            >
              {menuIcon('copy')}{t('graph.menu.copyHash')}
            </div>
          </div>
        </>,
        document.body,
      ) : null}
    </div>
  )
})

/** 完整的面板。 */
export function GitPanel(props: {
  path: string
  api: GitPanelApi
  sessionId?: string
  /**
   * 在中间会话区以完整 Git 对比视图打开一个变更文件；返回是否成功。
   * `scope` 由所在分组决定：已暂存组 = `staged`，更改组 = `unstaged`。
   */
  onOpenDiff?: (file: string, scope: DiffScope) => boolean
  /** 写操作后刷新变更缓存（文件树装饰共用）。 */
  onRefreshStatus?: () => void
  /** 外部共享的变更缓存，用于事件驱动自动刷新。 */
  statusCache?: GitStatusCache
  /** 点击引导配置 AI 模型弹窗。 */
  onOpenAiSettings?: () => void
}): React.ReactElement {
  const { path, api, sessionId, onOpenDiff, onRefreshStatus, statusCache, onOpenAiSettings } = props
  const t = useT()
  const [tab, setTab] = useState<'branches' | 'files'>('branches')
  const activeChangesFile = useChangesFile(sessionId)
  const activePreviewFile = usePreviewFile(sessionId)
  const [branches, setBranches] = useState<BranchesView | null>(null)
  const branchesRef = useRef<BranchesView | null>(null)
  branchesRef.current = branches
  const [loading, setLoading] = useState(false)
  // 对进行中的加载做单调递增保护（见 load()）。
  const loadSeq = useRef(0)
  // 当前工作区路径的实时快照：异步结果回来时用它判断会话是否已经切走。
  const pathRef = useRef(path)
  pathRef.current = path
  const [busy, setBusyState] = useState(() => GLOBAL_GIT_BUSY_MAP.get(path)?.busy ?? false)
  const [message, setMessageState] = useState<PanelMessage | null>(() => GLOBAL_GIT_BUSY_MAP.get(path)?.message ?? null)
  const [rawErrorOpen, setRawErrorOpen] = useState(false)
  const [rawCopied, setRawCopied] = useState(false)
  const [selectedPushRemote, setSelectedPushRemote] = useState(() => {
    const qf = GLOBAL_GIT_BUSY_MAP.get(path)?.message?.quickFix
    return qf?.kind === 'push-upstream' ? (qf.defaultRemote || qf.remotes[0] || '') : ''
  })
  // 当前正在执行的操作种类（pull / push / sync / fetch / commit …），用于只在
  // 真正被触发的那个入口上转 loading，而不是让整面板所有按钮一起转。
  const [pendingOp, setPendingOpState] = useState<string | null>(() => GLOBAL_GIT_BUSY_MAP.get(path)?.pendingOp ?? null)

  const setBusy = (val: boolean): void => {
    setBusyState(val)
    const cur = GLOBAL_GIT_BUSY_MAP.get(path) || {}
    GLOBAL_GIT_BUSY_MAP.set(path, { ...cur, busy: val })
  }
  const setPendingOp = (op: string | null): void => {
    setPendingOpState(op)
    const cur = GLOBAL_GIT_BUSY_MAP.get(path) || {}
    GLOBAL_GIT_BUSY_MAP.set(path, { ...cur, pendingOp: op })
  }
  const setMessage = (msg: PanelMessage | null): void => {
    setMessageState(msg)
    setRawErrorOpen(false)
    setRawCopied(false)
    if (msg?.quickFix?.kind === 'push-upstream') {
      setSelectedPushRemote(msg.quickFix.defaultRemote || msg.quickFix.remotes[0] || '')
    }
    const cur = GLOBAL_GIT_BUSY_MAP.get(path) || {}
    GLOBAL_GIT_BUSY_MAP.set(path, { ...cur, message: msg })
  }

  /** 将宿主或 Git 报错解析为面向用户的本地化消息、可折叠原文与安全修复按钮。 */
  const buildErrorMessage = useCallback((error: Partial<GitError> | undefined, fallback: string): PanelMessage => {
    const analyzed = analyzeError(error, fallback)
    let quickFix = analyzed.quickFix
    if (quickFix?.kind === 'push-upstream' && quickFix.remotes.length === 0) {
      // 兜底：若未带实时 remotes（如旧途径触发），从当前已加载远程分支前缀推导候选远端。
      const inferred: string[] = []
      for (const row of branchesRef.current?.remote ?? []) {
        const slash = row.name.indexOf('/')
        if (slash > 0) {
          const r = row.name.slice(0, slash)
          if (!inferred.includes(r)) inferred.push(r)
        }
      }
      if (inferred.length > 0) {
        quickFix = {
          ...quickFix,
          remotes: inferred,
          defaultRemote: quickFix.defaultRemote || (inferred.includes('origin') ? 'origin' : inferred[0]),
        }
      }
    }
    return {
      text: analyzed.text,
      kind: 'err',
      ...(analyzed.raw ? { raw: analyzed.raw } : {}),
      ...(analyzed.showAuthForm ? { showAuthForm: true } : {}),
      ...(quickFix ? { quickFix } : {}),
    }
  }, [])

  // 成功类型（kind: 'ok'）的非阻塞提示，3 秒后自动消失
  useEffect(() => {
    if (!message || message.kind !== 'ok' || busy || message.showAuthForm) return
    const timer = setTimeout(() => {
      setMessage(null)
    }, 3000)
    return () => clearTimeout(timer)
  }, [message, busy])

  // 会话切换回来时，若全局正在执行后台操作，恢复视图上的状态
  useEffect(() => {
    // 切走再切回：上一个仓库那次未完成的生成已经不适用了，别让新仓库的按钮一直转圈。
    setGenerating(false)
    // 同理，切换仓库时先丢弃上一个仓库的变更结论：否则在新请求返回前，状态摘要
    // 会拿旧仓库的 changes 去描述新仓库（比如把有改动的仓库说成「干净」）。
    setChanges([])
    setStagedStats({})
    setUnstagedStats({})
    setStash(null)
    setRawErrorOpen(false)
    setRawCopied(false)
    const globalState = GLOBAL_GIT_BUSY_MAP.get(path)
    if (globalState) {
      if (globalState.busy !== undefined) setBusyState(globalState.busy)
      if (globalState.pendingOp !== undefined) setPendingOpState(globalState.pendingOp)
      if (globalState.message !== undefined) {
        setMessageState(globalState.message ?? null)
        const qf = globalState.message?.quickFix
        if (qf?.kind === 'push-upstream') {
          setSelectedPushRemote(qf.defaultRemote || qf.remotes[0] || '')
        }
      }
    }
  }, [path])
  // 右键上下文菜单。
  const [menu, setMenu] = useState<{
    x: number
    y: number
    row: BranchRow
    isRemote: boolean
    isCurrent: boolean
  } | null>(null)
  const [menuMode, setMenuMode] = useState<'main' | 'rename' | 'confirm-delete'>('main')
  const [renameValue, setRenameValue] = useState('')
  // 写操作：提交信息、变更状态、暂存列表。
  const [commitMsg, setCommitMsg] = useState('')
  // 生成提交信息时的模型降级记录（某一级报错、正改用下一个）。
  // 生成结束后刻意保留，让用户知道发生过降级、以及是哪个模型出的问题。
  // detail 存 provider 原始报错，悬浮时以 tooltip 展示，便于排查。
  const [fallbackNotes, setFallbackNotes] = useState<Array<{ text: string; detail?: string }>>([])

  /**
   * 任何新的 git 操作开始时，作废上一次生成留下的模型降级记录。
   *
   * 这些记录是「上一次生成」的上下文，与当前操作无关；不清就会在成功提示下方
   * 残留过期报错（用户实测：执行其他操作后旧报错仍挂在界面上）。
   *
   * 为什么不用 setMessage 统一清：生成过程中 setMessage 会被多次调用
   * （起始 / 终态），在那里清会把刚收集到的记录冲掉。而所有其他操作都会把
   * pendingOp 置为非空，generateMessage 全程不碰它 —— 用它当界碑最干净。
   */
  useEffect(() => {
    if (pendingOp !== null) setFallbackNotes([])
  }, [pendingOp])
  // 自动生成提交信息进行中（生成按钮的转圈与禁用）。
  const [generating, setGenerating] = useState(false)
  // 生成中的请求控制器：供「取消生成」中止在飞的请求。
  const generateAbortRef = useRef<AbortController | null>(null)
  // 本次生成已产生的降级记录条数。用 ref 而非读 state：回调里 setState 是异步的，
  // 失败分支需要同步知道「下面到底有没有逐条记录」，以决定红字要不要复述长文。
  const fallbackCountRef = useRef(0)
  // 提交信息输入框：textarea 随内容自适应高度。
  const commitRef = useRef<HTMLTextAreaElement | null>(null)
  // 上一次由自适应写入的 inline height；被外部改过即说明用户拖了高度。
  const appliedHeightRef = useRef<string | null>(null)
  const [statusText, setStatusText] = useState('')
  // 抽屉（stash 栈）概览：条目数与文件总数。null = 还没读到。
  const [stash, setStash] = useState<{ entries: number; files: number } | null>(null)
  // 变更文件列表 + 增删行统计 + 选中的文件 diff。
  const [changes, setChanges] = useState<Array<{ code: string; file: string }>>([])
  const [stagedStats, setStagedStats] = useState<Record<string, { insertions: number; deletions: number }>>({})
  const [unstagedStats, setUnstagedStats] = useState<Record<string, { insertions: number; deletions: number }>>({})
  const { conflicts, staged, unstaged } = useMemo(
    () => classifyChanges(changes, { stagedStats, unstagedStats }),
    [changes, stagedStats, unstagedStats],
  )
  const [diffState, setDiffState] = useState<{ file: string; scope: DiffScope; content: string; busy: boolean } | null>(null)
  /** 列表项高亮：同一个文件可能同时出现在已暂存/未暂存两组，必须连作用域一起比。 */
  const isDiffActive = (file: string, scope: DiffScope): boolean =>
    diffState !== null && diffState.file === file && diffState.scope === scope
  const diffStateRef = useRef(diffState)
  diffStateRef.current = diffState
  // 分支名快速搜索过滤。
  const [branchSearch, setBranchSearch] = useState('')
  // 各变更分组的折叠状态（默认未折叠）。
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const toggleGroup = useCallback((group: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [group]: !prev[group] }))
  }, [])
  // 放弃更改确认弹窗的目标文件。
  const [discardTarget, setDiscardTarget] = useState<{ file: string; untracked: boolean } | null>(null)
  // 全部放弃确认弹窗的开启状态。
  const [discardAllOpen, setDiscardAllOpen] = useState(false)

  ensureStyle()

  /**
   * 提交信息框按内容自适应高度。
   *
   * 两个容易踩的点，都已实证（无头 Edge 实测）：
   *
   * 1. **必须补上边框**：`.dsh-gp *` 有 `box-sizing:border-box`，而 `scrollHeight`
   *    不含边框、border-box 的 `height` 含边框。直接写 `height = scrollHeight`
   *    会让内容区比内容矮 2px——连一行短文本都持续溢出，滚动条永远挂着。
   * 2. **用户拖过之后必须停手**：`resize:vertical` 的把手由浏览器写 inline
   *    `height`，本效果也在写同一个属性，一打字就会把用户拖出来的高度冲掉。
   *    判据是「inline height 是否还等于上一次我们自己写入的值」——被外部改过
   *    即视为用户接管。（不用元素 resize 事件：那依赖事件触发时机，而比较
   *    inline 值确定可测。）接管后不再干预，直到输入框清空时交还自适应。
   */
  useLayoutEffect(() => {
    const el = commitRef.current
    if (el === null) return
    // 空内容代表一次提交完成 / 新会话：交还控制权给自适应。
    if (commitMsg === '') {
      el.style.height = ''
      appliedHeightRef.current = null
      return
    }
    // 用户拖过高度（inline 值已不是我们上次写的那个）：不要再覆盖。
    if (appliedHeightRef.current !== null && el.style.height !== appliedHeightRef.current) return

    el.style.height = 'auto'
    const border = el.offsetHeight - el.clientHeight
    const next = `${el.scrollHeight + border}px`
    el.style.height = next
    appliedHeightRef.current = next
  }, [commitMsg])

  // 请求防重入与并发锁：避免任何情况下的重复请求并发轰炸宿主
  const loadInFlightRef = useRef(false)
  const statusInFlightRef = useRef(false)
  const stashInFlightRef = useRef(false)
  const lastAutoRefreshRef = useRef(0)
  /** 上一次 status 签名（porcelain 输出 + 双侧 numstat），用于通知工作区变更树按需静默同步。 */
  const lastStatusSigRef = useRef<string | null>(null)

  const load = useCallback(async (silent = false) => {
    if (!path || loadInFlightRef.current) return
    loadInFlightRef.current = true
    // 会话切换：在加载新路径前丢弃上一个仓库的数据，这样一次失败的加载永不
    // 会在屏幕上留下过期的分支。序列号保护会丢弃在新路径再次改变之后才返回的
    // 响应（来自旧会话的在途请求绝不能落地）。
    const seq = ++loadSeq.current
    if (!silent) {
      setLoading(true)
      setBranches(null)
      setMessage(null)
    }
    try {
      const b = await api.branches(path)
      if (seq !== loadSeq.current) return
      if (b.ok) {
        if (!silent || !areBranchesEqual(branchesRef.current, b.value)) {
          setBranches(b.value)
        }
      }
      if (!silent) {
        if (!b.ok) setMessage(buildErrorMessage(b.error, b.error.message))
        setLoading(false)
      }
    } finally {
      loadInFlightRef.current = false
    }
  }, [path, api])

  useEffect(() => {
    void load()
  }, [load])

  // ---- 写操作（commit / push / stash） ----
  const refreshStatus = useCallback(async (): Promise<void> => {
    if (!path || statusInFlightRef.current) return
    statusInFlightRef.current = true
    try {
      const result = await api.status(path)
      const output = result.ok ? result.value.output : ''
      setStatusText(output)
      const nextStaged = result.ok && result.value.stagedStats ? result.value.stagedStats : {}
      const nextUnstaged = result.ok && result.value.unstagedStats ? result.value.unstagedStats : {}
      const nextStagedJson = JSON.stringify(nextStaged)
      const nextUnstagedJson = JSON.stringify(nextUnstaged)
      // 值相同就复用旧对象：status 每 6 秒一轮，新对象会让右侧变更列表每轮重渲染（闪烁）。
      setStagedStats((prev) => (JSON.stringify(prev) === nextStagedJson ? prev : nextStaged))
      setUnstagedStats((prev) => (JSON.stringify(prev) === nextUnstagedJson ? prev : nextUnstaged))
      // porcelain 固定宽度：前 2 字符是 XY 状态码，第 3 字符是分隔空格，其余是路径。
      // 不能用 /^(\S+)\s+/：未暂存修改的 X 位本身是空格（" M path"），会被整行漏掉，
      // 导致「仅工作区修改」的文件在变更列表里彻底消失。
      const list: Array<{ code: string; file: string }> = []
      for (const line of output.split('\n')) {
        if (line.trim() === '' || line.length < 4) continue
        const code = line.slice(0, 2)
        const file = line.slice(3).trim()
        if (file !== '') list.push({ code, file })
      }
      // 内容不变时复用旧数组，避免每 6 秒刷新都换引用导致右侧栏与内联 diff 重渲染。
      setChanges((prev) => {
        if (prev.length !== list.length) return list
        for (let i = 0; i < list.length; i += 1) {
          const a = prev[i]
          const b = list[i]
          if (a === undefined || b === undefined) return list
          if (a.code !== b.code || a.file !== b.file) return list
        }
        return prev
      })
      // 工作区已经一个变更都不剩：内联 diff 的锚点（变更清单）随之消失，必须一并
      // 收掉 diffState。否则 has-diff 模式会把 .dsh-gp-body 整体 display:none，
      // 分支搜索框与全部分支列表变白屏（用户实测：打开 diff 后提交，切到「分支」
      // 标签什么都没有，点「图谱」再切回来才恢复）。彻底对齐用 discardAll 里
      // 早已单独补的 setDiffState(null)，改在唯一的公共刷新出口收口。
      if (result.ok && list.length === 0) setDiffState(null)
      if (result.ok) {
        const signature = `${output}\n${nextStagedJson}\n${nextUnstagedJson}`
        const changed = lastStatusSigRef.current !== null && lastStatusSigRef.current !== signature
        lastStatusSigRef.current = signature
        window.dispatchEvent(new CustomEvent('dsh-git-panel:status-sync', { detail: { path, changedCount: list.length, changed } }))
      }
      const viewing = diffStateRef.current
      if (viewing !== null) {
        void api.diffFile(path, viewing.file, viewing.scope).then((res) => {
          if (res.ok) {
            setDiffState((prev) => (prev && prev.file === viewing.file && prev.scope === viewing.scope
              ? { ...prev, content: res.value.output }
              : prev))
          }
        })
      }
    } finally {
      statusInFlightRef.current = false
    }
  }, [path, api])

  /**
   * 刷新抽屉概览。与变更状态一起调用：储藏/恢复都会改变抽屉内容，而抽屉的
   * 文件数只能由宿主逐条 `stash show -u` 算出来（`stash list` 不含文件）。
   */
  const refreshStash = useCallback(async (): Promise<void> => {
    if (!path || stashInFlightRef.current) return
    stashInFlightRef.current = true
    try {
      const result = await api.stashSummary(path)
      setStash(result.ok ? result.value : null)
    } finally {
      stashInFlightRef.current = false
    }
  }, [path, api])

  /**
   * 点击变更文件：交给外部（GitTabBody）在中间会话主区域打开它的差异。
   *
   * 早期版本在这里直接内联渲染下方差异面板；现在首要通道是中间区的「审查」Tab。
   * 只有外部没接线（`onOpenDiff` 缺省或返回 false）时才退回内联面板，
   * 保证面板单独使用时仍然可用。
   */
  const loadDiff = useCallback(async (file: string, scope: DiffScope = DEFAULT_DIFF_SCOPE): Promise<void> => {
    if (!path) return
    if (onOpenDiff !== undefined && onOpenDiff(file, scope)) {
      // 中间区已接管：收起内联差异面板，避免两处同时显示同一个文件。
      if (diffStateRef.current !== null) setDiffState(null)
      return
    }
    // 再点同一个「文件 + 作用域」才收起；换组点同一文件是切换作用域，不是关掉。
    const held = diffStateRef.current
    if (held !== null && held.file === file && held.scope === scope) {
      setDiffState(null)
      return
    }
    setDiffState({ file, scope, content: '', busy: true })
    const result = await api.diffFile(path, file, scope)
    setDiffState({ file, scope, content: result.ok ? result.value.output : tError(result.error?.code, result.error?.message ?? ''), busy: false })
  }, [path, api, onOpenDiff])

  /** 跳转到右侧高亮编辑页，同时清掉可能展开的内联差异面板。 */
  const openFileInEditor = useCallback((file: string): void => {
    if (diffStateRef.current !== null) setDiffState(null)
    const sid = sessionId ?? path
    if (sid && file) reviewStore.selectPreviewFile(sid, file)
  }, [sessionId, path])

  /** 在系统文件管理器中打开所在文件夹并选中文件，复用宿主已有 openPath(reveal)。 */
  const revealInFolder = useCallback(async (file: string): Promise<void> => {
    if (!path) return
    const result = await api.openPath(path, file, true)
    if (!result.ok) {
      setMessage(buildErrorMessage(result.error, result.error?.message || t('op.failed')))
    }
  }, [path, api, buildErrorMessage, t])

  useEffect(() => {
    lastStatusSigRef.current = null
    void (async () => {
      await refreshStatus()
      await refreshStash()
    })()
  }, [refreshStatus, refreshStash])

  /** 全量刷新：串行拉取分支/提交图、工作区状态、储藏，避免同时 fork 十几个 git。 */
  const refreshAll = useCallback(async (): Promise<void> => {
    if (!path || busy) return
    onRefreshStatus?.()
    await load(false)
    await refreshStatus()
    await refreshStash()
  }, [path, busy, onRefreshStatus, load, refreshStatus, refreshStash])

  // 订阅后台 statusCache 变更通知：一旦有文件变动，实时触发变更区轻量刷新（仅 status，不查沉重图谱）
  useEffect(() => {
    if (!statusCache || !path) return undefined
    const unsubscribe = statusCache.subscribe(() => {
      if (busy) return
      void refreshStatus()
    })
    return unsubscribe
  }, [statusCache, path, busy, refreshStatus])

  // 面板在前台展示时，轻量轮询变更区状态（6 秒一次，仅刷新文件变更，绝不拉取昂贵的分支/提交图/抽屉）。
  // 每次 status 会在宿主 fork 4 个 git 进程，2.5 秒一次会让事件循环长期被进程创建占住。
  useEffect(() => {
    if (!path) return undefined
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !busy) {
        void refreshStatus()
      }
    }, 6000)
    return () => clearInterval(timer)
  }, [path, busy, refreshStatus])

  // 窗口切回前台时，立即轻量刷新变更区，并顺带同步分支与抽屉
  useEffect(() => {
    if (!path) return undefined
    const onFocus = (): void => {
      if (document.visibilityState === 'visible' && !busy) {
        void refreshStatus()
        void refreshStash()
        void load(true)
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [path, busy, refreshStatus, refreshStash, load])

  const runWrite = useCallback(async (action: 'commit' | 'push' | 'stash-push' | 'stash-pop' | 'stage' | 'unstage' | 'discard' | 'sync', extra?: string): Promise<void> => {
    if (!path || busy) return
    setBusy(true)
    setPendingOp(action)
    setMessage(null)
    let result: Envelope<OpResult>
    try {
      if (action === 'commit') {
        if (staged.length === 0) {
          setMessage({ text: t('write.commit.emptyStageNotice'), kind: 'err' })
          setPendingOp(null)
          setBusy(false)
          return
        }
        result = await api.commit(path, extra ?? commitMsg)
      } else if (action === 'push') {
        result = await api.push(path)
      } else if (action === 'sync') {
        // 官方此前的 sync 按钮漏了分支，会掉进最后的 discard 兜底（等同误删改动），这里补上。
        result = await api.sync(path)
      } else if (action === 'stash-push') {
        result = await api.stashPush(path, extra)
      } else if (action === 'stash-pop') {
        result = await api.stashPop(path)
      } else if (action === 'stage') {
        result = await api.stageFile(path, extra ?? '')
      } else if (action === 'unstage') {
        result = await api.unstageFile(path, extra ?? '')
      } else {
        const [file, untracked] = (extra ?? '').split('|')
        result = await api.discardFile(path, file, untracked === 'untracked')
      }
    } catch (error) {
      result = { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
    }
    if (result.ok) {
      setMessage({ text: result.value.output || t('op.ok'), kind: 'ok' })
      if (action === 'commit' || action === 'stash-pop') setCommitMsg('')
      void refreshStatus()
      // 储藏/恢复会改变抽屉内容，状态行上的「已储藏 N 个文件」必须跟着更新。
      void refreshStash()
      void load(true)
      onRefreshStatus?.()
      window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    } else {
      setMessage(buildErrorMessage(result.error, result.error.message || t('op.failed')))
    }
    setPendingOp(null)
    setBusy(false)
  }, [path, api, busy, commitMsg, t, refreshStatus, refreshStash, load, onRefreshStatus, staged.length, buildErrorMessage])

  /** 一键推送当前分支并绑定选定的远程上游（git push --set-upstream）。 */
  const handleQuickPushUpstream = useCallback(async (remote: string, branch?: string): Promise<void> => {
    if (!path || busy || !remote) return
    setBusy(true)
    setPendingOp('push')
    setMessage({ text: t('op.pushing'), kind: 'ok' })
    let result: Envelope<OpResult>
    try {
      result = await api.push(path, { remote, setUpstream: true })
    } catch (error) {
      result = { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
    }
    if (result.ok) {
      const target = result.value.output && result.value.output.includes('/')
        ? result.value.output
        : `${remote}${branch ? `/${branch}` : ''}`
      setMessage({ text: t('err.pushUpstreamDone', { target }), kind: 'ok' })
      void refreshStatus()
      void refreshStash()
      await load(true)
      onRefreshStatus?.()
      window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    } else {
      setMessage(buildErrorMessage(result.error, result.error.message || t('op.failed')))
    }
    setPendingOp(null)
    setBusy(false)
  }, [path, api, busy, t, refreshStatus, refreshStash, load, onRefreshStatus, buildErrorMessage])

  /** 改动阻塞切换/拉取时，一键安全储藏改动（含未跟踪文件）并提醒重试。 */
  const handleQuickStash = useCallback(async (): Promise<void> => {
    if (!path || busy) return
    setBusy(true)
    setPendingOp('stash-push')
    setMessage({ text: t('panel.running', { label: t('write.stash') }), kind: 'ok' })
    let result: Envelope<OpResult>
    try {
      result = await api.stashPush(path)
    } catch (error) {
      result = { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
    }
    if (result.ok) {
      setMessage({ text: t('err.fixStashedDone'), kind: 'ok' })
      void refreshStatus()
      void refreshStash()
      void load(true)
      onRefreshStatus?.()
      window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    } else {
      setMessage(buildErrorMessage(result.error, result.error.message || t('op.failed')))
    }
    setPendingOp(null)
    setBusy(false)
  }, [path, api, busy, t, refreshStatus, refreshStash, load, onRefreshStatus, buildErrorMessage])

  const confirmDiscard = useCallback(async (): Promise<void> => {
    if (!discardTarget) return
    const { file, untracked } = discardTarget
    setDiscardTarget(null)
    await runWrite('discard', `${file}|${untracked ? 'untracked' : ''}`)
  }, [discardTarget, runWrite])

  const confirmDiscardAll = useCallback(async (): Promise<void> => {
    if (!path || busy || unstaged.length === 0) return
    setDiscardAllOpen(false)
    setBusy(true)
    setPendingOp('discard')
    setMessage({ text: t('panel.running', { label: t('changes.discardAll') }), kind: 'ok' })
    const outcome = await runBatch(unstaged.map((c) => c.file), async (file) => {
      try {
        const item = unstaged.find((c) => c.file === file)
        const isUntracked = item?.code === '??'
        return await api.discardFile(path, file, isUntracked)
      } catch (error) {
        return { ok: false as const, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
      }
    })
    if (outcome.failure === null) {
      setMessage({ text: t('changes.discardAllDone', { count: String(outcome.done) }), kind: 'ok' })
    } else {
      setMessage({
        text: t('changes.batchFailed', {
          count: String(outcome.done),
          reason: tError(outcome.failure.code, outcome.failure.message),
        }),
        kind: 'err',
      })
    }
    setDiffState(null)
    void refreshStatus()
    void refreshStash()
    void load(true)
    onRefreshStatus?.()
    window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    setPendingOp(null)
    setBusy(false)
  }, [path, busy, unstaged, t, api, refreshStatus, refreshStash, load, onRefreshStatus])

  useEffect(() => {
    if (!discardTarget && !discardAllOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setDiscardTarget(null)
        setDiscardAllOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [discardTarget, discardAllOpen])

  /**
   * 批量暂存 / 取消暂存一组文件。
   *
   * 复用既有的单文件接口（串行执行的理由见 batch-stage.ts）。失败时仍要刷新：
   * 前面已成功的部分已经改动了 index，界面必须跟上磁盘。
   */
  const runBatchStage = useCallback(async (
    files: string[],
    action: 'stage' | 'unstage',
  ): Promise<void> => {
    if (!path || busy || files.length === 0) return
    setBusy(true)
    setPendingOp(action)
    setMessage({ text: t('panel.running', { label: t(action === 'stage' ? 'changes.stageAll' : 'changes.unstageAll') }), kind: 'ok' })
    const outcome = await runBatch(files, async (file) => {
      try {
        return await (action === 'stage' ? api.stageFile(path, file) : api.unstageFile(path, file))
      } catch (error) {
        return { ok: false as const, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
      }
    })
    if (outcome.failure === null) {
      setMessage({ text: t(action === 'stage' ? 'changes.stageAllDone' : 'changes.unstageAllDone', { count: String(outcome.done) }), kind: 'ok' })
    } else {
      // 报告已完成数量，绝不把「部分成功」谎报成成功。
      setMessage({
        text: t('changes.batchFailed', {
          count: String(outcome.done),
          reason: tError(outcome.failure.code, outcome.failure.message),
        }),
        kind: 'err',
      })
    }
    void refreshStatus()
    void load(true)
    onRefreshStatus?.()
    window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    setPendingOp(null)
    setBusy(false)
  }, [path, api, busy, t, refreshStatus, load, onRefreshStatus])

  /**
   * 依据暂存区变更自动生成提交信息并回填输入框。
   *
   * 失败路径刻意**不**触碰 `commitMsg`：用户在输入框里手写的内容永远不该被一次
   * 失败的生成抹掉。只有拿到非空结果时才覆盖（无论输入框原本有没有文字）。
   *
   * 面板实例会跨会话复用（`path` 是 prop），因此这里用发起时的 `path` 做快照：
   * 结果回来时若已经切到别的仓库，一律丢弃——否则一次慢生成会把上一个仓库的
   * 提交信息写进当前会话的输入框。
   */
  const generateMessage = useCallback(async (): Promise<void> => {
    if (!path || generating || busy) return
    const target = path
    const controller = new AbortController()
    generateAbortRef.current = controller
    setGenerating(true)
    setFallbackNotes([])
    fallbackCountRef.current = 0
    setMessage({ text: t('write.commit.generating'), kind: 'ok' })
    let result: Envelope<{ message: string }>
    try {
      // 流式：某级模型报错时立刻把「正改用下一个」append 到降级记录，
      // 这样用户在该级被跳过之前就看到了原因，而不是只看到转圈。
      result = await api.generateCommitMessageStream(target, (event) => {
        if (event.type === 'fallback') {
          const hasNext = event.nextProvider !== undefined && event.nextModel !== undefined
          fallbackCountRef.current += 1
          // 没有下一级时不能渲染「正改用下一个」（会悬空无宾语）——最后一级
          // 必须明确告知已无后备模型。reason 已是宿主提炼过的短文，
          // 原始长报错放进 detail 由悬浮提示承载。
          const text = hasNext
            ? t('write.commit.fallback', {
              index: String(event.index),
              total: String(event.total),
              model: `${event.provider}/${event.model}`,
              reason: event.reason,
              next: `${event.nextProvider}/${event.nextModel}`,
            })
            : t('write.commit.fallbackLast', {
              index: String(event.index),
              total: String(event.total),
              model: `${event.provider}/${event.model}`,
              reason: event.reason,
            })
          setFallbackNotes((prev) => [...prev, { text, detail: event.detail }])
        } else if (event.type === 'effort-retry') {
          fallbackCountRef.current += 1
          setFallbackNotes((prev) => [
            ...prev,
            {
              text: t('write.commit.effortRetry', {
                model: `${event.provider}/${event.model}`,
                effort: event.droppedEffort,
              }),
            },
          ])
        }
      }, controller.signal)
    } catch (error) {
      result = { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error) } }
    }
    // 已取消：不覆盖消息区（取消提示由 cancelGenerate 负责），也不动输入框
    if (generateAbortRef.current === controller) generateAbortRef.current = null
    if (pathRef.current !== target) {
      setGenerating(false)
      return
    }
    if (!result.ok && result.error.code === 'cancelled') {
      setGenerating(false)
      return
    }
    if (result.ok) {
      const text = result.value.message.trim()
      if (text !== '') {
        setCommitMsg(text)
        setMessage({ text: t('write.commit.generated'), kind: 'ok' })
      } else {
        setMessage({ text: t('write.commit.failed', { reason: t('op.failed') }), kind: 'err' })
      }
    } else if (result.error.code === 'empty-stage') {
      setMessage({ text: t('write.commit.emptyStage'), kind: 'err' })
    } else if (result.error.code === 'no-model') {
      setMessage({ text: t('write.commit.noModel'), kind: 'err' })
      onOpenAiSettings?.()
    } else if (result.error.code === 'generate-failed' && fallbackCountRef.current > 0) {
      // 逐条失败原因已在下方黄字里列过一遍，红字只给一句总结，
      // 不再复述 host 那串原始报错（界面噪音翻倍，且无新增信息）。
      setMessage({ text: t('write.commit.allFailed'), kind: 'err' })
    } else {
      const analyzed = buildErrorMessage(result.error, result.error.message)
      setMessage({
        ...analyzed,
        text: t('write.commit.failed', { reason: analyzed.text }),
      })
    }
    setGenerating(false)
  }, [path, api, generating, busy, t])

  /** 取消正在进行的提交信息生成：中止请求并复位按钮。 */
  const cancelGenerate = useCallback((): void => {
    generateAbortRef.current?.abort()
    generateAbortRef.current = null
    setGenerating(false)
    setMessage({ text: t('write.commit.cancelled'), kind: 'ok' })
  }, [t])

  // 输入 dock 的 chip 会在一次成功的分支切换后派发这个事件。
  useEffect(() => {
    const onSwitched = (): void => {
      void refreshStatus()
      void refreshStash()
      void load(true)
    }
    window.addEventListener('dsh-git-panel:switched', onSwitched)
    return () => window.removeEventListener('dsh-git-panel:switched', onSwitched)
  }, [load, refreshStatus, refreshStash])

  if (!path) {
    return (
      <div className="dsh-gp">
        <div className="dsh-gp-head">{t('panel.title')}</div>
        <div className="dsh-gp-empty">{t('panel.empty')}</div>
      </div>
    )
  }

  const runOp = useCallback(async (label: string, op: () => Promise<Envelope<OpResult>>, kind?: string): Promise<void> => {
    setBusy(true)
    setPendingOp(kind ?? label)
    setMessage({ text: t('panel.running', { label: label }), kind: 'ok' })
    const result = await op()
    if (result.ok) {
      setMessage({ text: result.value.output || t('op.done', { label }), kind: 'ok' })
      void refreshStatus()
      void refreshStash()
      await load(true)
      window.dispatchEvent(new CustomEvent('dsh-git-panel:switched'))
    } else {
      setMessage(buildErrorMessage(result.error, result.error.message || t('panel.opFailed')))
    }
    setPendingOp(null)
    setBusy(false)
  }, [load, t, refreshStatus, refreshStash, buildErrorMessage])

  const repoName = branches?.repo ?? ''

  /**
   * 状态行文案：显示**抽屉（stash 栈）里的内容**。
   *
   * 原先这里显示变更文件数量（`N 个文件已改动 · A 已暂存 · B 未暂存`），但那是
   * 冗余信息——下方的变更列表已按「已暂存的更改 / 更改」两组把每个文件列出来了，
   * 再报一遍数字没有增量。真正看不到、只能用文字表达的是抽屉里的东西。
   */
  const drawerSummary = (() => {
    // 抽屉（stash 栈）里的内容不在变更列表里，用户无从判断「储藏进去没有、里面
    // 有几个文件」——这才是状态行唯一无法从下方列表看出来的信息，因此这里显示它。
    // 抽屉为空时不显示任何文案（空抽屉没什么可说的，避免噪声）。
    if (stash === null || stash.files === 0) return ''
    return t('write.stash.drawer', { count: String(stash.files), entries: String(stash.entries) })
  })()
  // 进行中操作的本地化名称（用于进度条/按钮的无障碍标签）。
  const pendingOpLabel =
    pendingOp === 'pull' ? t('op.pulling')
    : pendingOp === 'push' ? t('op.pushing')
    : pendingOp === 'sync' ? t('op.syncing')
    : pendingOp === 'fetch' ? t('op.fetching')
    : pendingOp !== null ? t('panel.running', { label: pendingOp })
    : null

  // ---- 上下文菜单操作 ----
  // 稳定的引用，使被 memo 化的 BranchRowView 不会因无关状态变化（message、
  // menu、tab…）而重渲染。
  const openMenu = useCallback((event: React.MouseEvent, row: BranchRow, isRemote: boolean): void => {
    const pos = toFixedMenuPos(event.clientX, event.clientY, 190, 240)
    setMenu({
      ...pos,
      row,
      isRemote,
      isCurrent: !isRemote && row.name === branches?.current,
    })
    setMenuMode('main')
    setRenameValue(row.name)
  }, [branches?.current])

  const activateLocal = useCallback((branch: string): void => {
    if (branch === branches?.current) {
      void runOp(t('op.pull'), () => api.pull(path), 'pull')
    } else {
      void runOp(t('op.switch'), () => api.switchBranch(path, branch))
    }
  }, [branches?.current, runOp, api, path])

  const activateRemote = useCallback((branch: string): void => {
    void runOp(t('op.checkout'), () => api.switchBranch(path, branch))
  }, [runOp, api, path])

  const closeMenu = (): void => setMenu(null)

  const confirmRename = async (): Promise<void> => {
    if (!menu) return
    const name = renameValue.trim()
    if (name === '' || name === menu.row.name) {
      closeMenu()
      return
    }
    // 对 git 引用名做基本合理性检查：不允许空格或 git 禁止的字符。
    if (!/^[^\s~^:?*[\\]+$/.test(name) || name.startsWith('-')) {
      setMessage({ text: t('error.invalidName', { name }), kind: 'err' })
      return
    }
    const current = menu.row.name
    closeMenu()
    await runOp(t('op.rename'), () => api.renameBranch(path, current, name))
  }

  const confirmDelete = async (): Promise<void> => {
    if (!menu) return
    const { row, isRemote } = menu
    closeMenu()
    if (isRemote) {
      await runOp(t('op.deleteRemote'), () => api.deleteRemoteBranch(path, row.name))
    } else {
      await runOp(t('op.delete'), () => api.deleteBranch(path, row.name))
    }
  }

  const mergeInto = async (): Promise<void> => {
    if (!menu) return
    const branch = menu.row.name
    closeMenu()
    await runOp(t('op.merge', { branch }), () => api.mergeBranch(path, branch))
  }

  return (
    // has-diff 会隐藏整个 .dsh-gp-body（分支搜索框 + 本地/远程分支列表）。而内联
    // diff 的容器只在 changes 非空时才渲染，因此判据必须同时要求 changes 非空：
    // 只看 diffState 时，任何「diff 打开、清单变空」的时序都会留下一个既没有
    // diff、也没有分支列表的白屏面板。
    <div className={`dsh-gp${diffState !== null && changes.length > 0 ? ' has-diff' : ''}`}>
      <div className="dsh-gp-head">
        <span>{t('panel.title')}</span>
        <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 11 }}>{repoName}</span>
        <span className="spacer" />
        <button className="dsh-gp-btn" disabled={loading || busy} onClick={() => void refreshAll()} title={t('op.refresh')}>
          {loading || busy ? (
            <span className="dsh-gp-spinner" role="status" aria-label={busy && pendingOp === 'pull' ? t('op.pulling') : t('op.refresh')} />
          ) : (
            icon('refresh', 13)
          )}
        </button>
      </div>
      {/* 顶部不确定进度条：任何拉取/推送/同步/提交进行中都会显示 */}
      {busy ? <div className="dsh-gp-progress" role="progressbar" aria-label={pendingOpLabel ?? t('op.refresh')} /> : null}
      <div className="dsh-gp-tabs">
        <div className={`dsh-gp-tab${tab === 'branches' ? ' active' : ''}`} onClick={() => { setDiffState(null); setTab('branches') }}>{t('tab.branches')}</div>
        <div className={`dsh-gp-tab${tab === 'files' ? ' active' : ''}`} onClick={() => { setDiffState(null); setTab('files') }}>{t('tab.files')}</div>
      </div>
      <div className="dsh-gp-write">
        <div className="dsh-gp-write-row">
          <div className="dsh-gp-input-wrap">
            <textarea ref={commitRef} className="dsh-gp-input dsh-gp-textarea" rows={1} value={commitMsg}
              placeholder={t('write.commit.placeholder')}
              onChange={(event) => setCommitMsg(event.target.value)}
              onKeyDown={(event) => {
                // Enter 提交、Shift+Enter 换行：多行信息需要能写正文。
                if (event.key === 'Enter' && !event.shiftKey && commitMsg.trim() !== '') {
                  event.preventDefault()
                  void runWrite('commit')
                }
              }} />
            <button type="button"
              className={`dsh-gp-input-btn${generating ? ' dsh-gp-gen-btn' : ''}`}
              disabled={busy}
              aria-label={generating ? t('write.commit.cancel') : t('write.commit.generate')}
              {...tipProps(generating ? t('write.commit.cancel') : t('write.commit.generate'))}
              onClick={() => { generating ? cancelGenerate() : void generateMessage() }}>
              {generating ? (
                <>
                  <span className="dsh-gp-gen-spin">
                    <span className="dsh-gp-spinner" role="status" aria-label={t('write.commit.generating')} />
                  </span>
                  <span className="dsh-gp-gen-cancel" aria-hidden="true">{icon('close', 13)}</span>
                </>
              ) : icon('sparkles', 13)}
            </button>
          </div>
          <button className="dsh-gp-btn" disabled={busy || commitMsg.trim() === ''}
            onClick={() => void runWrite('commit')}>{t('write.commit')}</button>
          <button className="dsh-gp-btn" disabled={busy}
            onClick={() => void runWrite('push')}>
            {pendingOp === 'push' ? <><span className="dsh-gp-spinner" /> {t('op.pushing')}</> : t('write.push')}
          </button>
          <button className="dsh-gp-btn" disabled={busy}
            onClick={() => void runWrite('sync')}>
            {pendingOp === 'sync' ? <><span className="dsh-gp-spinner" /> {t('op.syncing')}</> : t('write.sync')}
          </button>
        </div>
        <div className="dsh-gp-write-row">
          <button className="dsh-gp-btn" disabled={busy} {...tipProps(t('write.stash.tip'))}
            onClick={() => void runWrite('stash-push')}>{t('write.stash')}</button>
          <button className="dsh-gp-btn" disabled={busy} {...tipProps(t('write.stashPop.tip'))}
            onClick={() => void runWrite('stash-pop')}>{t('write.stashPop')}</button>
          <button className="dsh-gp-btn" disabled={busy} {...tipProps(t('write.status.tip'))}
            onClick={() => { void refreshStatus(); void refreshStash() }}>{t('write.status')}</button>
          {/* 抽屉概览：变更列表看不到 stash 里的内容，这里补上「已储藏 N 个文件」。
              抽屉为空时不渲染任何东西（无内容可报，也避免噪声）。 */}
          {drawerSummary !== '' ? (
            <span className="dsh-gp-write-status" {...tipProps(drawerSummary)}>{drawerSummary}</span>
          ) : null}
        </div>
        {(() => {
          if (changes.length === 0) return null

          return (
            <div className="dsh-gp-changes">
              <div className="dsh-gp-changes-title">
                <span>{t('changes.title')} ({changes.length})</span>
              </div>
              <div className="dsh-gp-changes-groups">
                {conflicts.length > 0 ? (
                  <div className="dsh-gp-conflict-banner">
                    {icon('conflict', 13)} {t('changes.conflicts', { count: String(conflicts.length) })}
                  </div>
                ) : null}

                {conflicts.length > 0 ? (
                  <div className="dsh-gp-changes-group">
                    <div
                      className="dsh-gp-changes-group-head"
                      style={{ color: 'var(--danger)' }}
                      onClick={() => toggleGroup('conflicts')}
                    >
                      <div className="dsh-gp-group-title">
                        <span className="dsh-gp-group-chevron">
                          {icon(collapsedGroups['conflicts'] ? 'chevronRight' : 'chevronDown', 11)}
                        </span>
                        <span>{t('changes.conflictsGroup')} ({conflicts.length})</span>
                      </div>
                    </div>
                    {!collapsedGroups['conflicts'] ? (
                      <div className="dsh-gp-changes-list">
                        {conflicts.map((c) => (
                          <div key={c.file} className={`dsh-gp-changes-item${isDiffActive(c.file, 'worktree') ? ' active' : ''}`} onClick={() => void loadDiff(c.file, 'worktree')}>
                            <ChangeBadge code={c.code} />
                            <span className="dsh-gp-changes-file" title={c.file}>{c.file}</span>
                            <FileStats insertions={c.insertions} deletions={c.deletions} />
                            <span className="dsh-gp-changes-spacer" />
                            <RowAction icon="edit" label={t('changes.openInEditor')}
                              onClick={(e) => {
                                e.stopPropagation()
                                openFileInEditor(c.file)
                              }} />
                            <RowAction icon="folder" label={t('diff.openInFolder')}
                              onClick={(e) => { e.stopPropagation(); void revealInFolder(c.file) }} />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {staged.length > 0 ? (
                  <div className="dsh-gp-changes-group">
                    <div
                      className="dsh-gp-changes-group-head"
                      onClick={() => toggleGroup('staged')}
                    >
                      <div className="dsh-gp-group-title">
                        <span className="dsh-gp-group-chevron">
                          {icon(collapsedGroups['staged'] ? 'chevronRight' : 'chevronDown', 11)}
                        </span>
                        <span>{t('changes.staged')} ({staged.length})</span>
                      </div>
                      <div className="dsh-gp-group-actions" onClick={(e) => e.stopPropagation()}>
                        <RowAction icon="minus" label={t('changes.unstageAll')}
                          onClick={(e) => {
                            e.stopPropagation()
                            void runBatchStage(staged.map((c) => c.file), 'unstage')
                          }} />
                      </div>
                    </div>
                    {!collapsedGroups['staged'] ? (
                      <div className="dsh-gp-changes-list">
                        {staged.map((c) => (
                          <div key={c.file} className={`dsh-gp-changes-item${isDiffActive(c.file, 'staged') ? ' active' : ''}`} onClick={() => void loadDiff(c.file, 'staged')}>
                            <ChangeBadge code={c.code} />
                            <span className="dsh-gp-changes-file" title={c.file}>{c.file}</span>
                            <FileStats insertions={c.insertions} deletions={c.deletions} />
                            <span className="dsh-gp-changes-spacer" />
                            <RowAction icon="copy" label={t('changes.copyPath')}
                              onClick={(e) => {
                                e.stopPropagation()
                                try {
                                  navigator.clipboard.writeText(c.file)
                                  setMessage({ kind: 'ok', text: t('changes.copyPathDone') })
                                } catch {}
                              }} />
                            <RowAction icon="edit" label={t('changes.openInEditor')}
                              onClick={(e) => {
                                e.stopPropagation()
                                openFileInEditor(c.file)
                              }} />
                            <RowAction icon="folder" label={t('diff.openInFolder')}
                              onClick={(e) => { e.stopPropagation(); void revealInFolder(c.file) }} />
                            <RowAction icon="minus" label={t('changes.unstage')}
                              onClick={(e) => { e.stopPropagation(); void runWrite('unstage', c.file) }} />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {unstaged.length > 0 ? (
                  <div className="dsh-gp-changes-group">
                    <div
                      className="dsh-gp-changes-group-head"
                      onClick={() => toggleGroup('unstaged')}
                    >
                      <div className="dsh-gp-group-title">
                        <span className="dsh-gp-group-chevron">
                          {icon(collapsedGroups['unstaged'] ? 'chevronRight' : 'chevronDown', 11)}
                        </span>
                        <span>{t('changes.unstaged')} ({unstaged.length})</span>
                      </div>
                      <div className="dsh-gp-group-actions" onClick={(e) => e.stopPropagation()}>
                        <RowAction icon="plus" label={t('changes.stageAll')}
                          onClick={(e) => {
                            e.stopPropagation()
                            void runBatchStage(unstaged.map((c) => c.file), 'stage')
                          }} />
                        <RowAction icon="undo" danger label={t('changes.discardAll')}
                          onClick={(e) => {
                            e.stopPropagation()
                            setDiscardAllOpen(true)
                          }} />
                      </div>
                    </div>
                    {!collapsedGroups['unstaged'] ? (
                      <div className="dsh-gp-changes-list">
                        {unstaged.map((c) => (
                          <div key={c.file} className={`dsh-gp-changes-item${isDiffActive(c.file, 'unstaged') ? ' active' : ''}`}
                            onClick={() => void loadDiff(c.file, 'unstaged')}>
                            <ChangeBadge code={c.code} />
                            <span className="dsh-gp-changes-file" title={c.file}>{c.file}</span>
                            <FileStats insertions={c.insertions} deletions={c.deletions} />
                            <span className="dsh-gp-changes-spacer" />
                            <RowAction icon="copy" label={t('changes.copyPath')}
                              onClick={(e) => {
                                e.stopPropagation()
                                try {
                                  navigator.clipboard.writeText(c.file)
                                  setMessage({ kind: 'ok', text: t('changes.copyPathDone') })
                                } catch {}
                              }} />
                            <RowAction icon="edit" label={t('changes.openInEditor')}
                              onClick={(e) => {
                                e.stopPropagation()
                                openFileInEditor(c.file)
                              }} />
                            <RowAction icon="folder" label={t('diff.openInFolder')}
                              onClick={(e) => { e.stopPropagation(); void revealInFolder(c.file) }} />
                            <RowAction icon="plus" label={t('changes.stage')}
                              onClick={(e) => { e.stopPropagation(); void runWrite('stage', c.file) }} />
                            <RowAction icon="undo" danger label={t('changes.discard')}
                              onClick={(e) => {
                                e.stopPropagation()
                                setDiscardTarget({ file: c.file, untracked: c.code === '??' })
                              }} />
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {diffState !== null ? (
                <div className="dsh-gp-changes-diff">
                  <div className="dsh-gp-changes-head" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t('changes.diff')}: {diffState.file}</span>
                    <button type="button" className="dsh-gp-btn"
                      onClick={() => setDiffState(null)} style={{ marginLeft: 'auto', fontSize: 11, padding: '0 6px' }}>
                      {icon('close', 13)}
                    </button>
                  </div>
                  {diffState.busy ? (
                    <div className="dsh-gp-changes-empty">…</div>
                  ) : diffState.content === '' ? (
                    <div className="dsh-gp-changes-empty">{t('changes.empty')}</div>
                  ) : (
                    <div className="dsh-gp-changes-pre">
                      {(() => {
                        let oldNum = 0
                        let newNum = 0
                        return diffState.content.slice(0, 30000).split('\n').map((line, idx) => {
                          let kind = ''
                          let numStr = ''
                          if (line.startsWith('@@')) {
                            kind = 'hunk'
                            const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
                            if (m) {
                              oldNum = parseInt(m[1], 10)
                              newNum = parseInt(m[2], 10)
                            }
                            numStr = '@@'
                          } else if (line.startsWith('+') && !line.startsWith('+++')) {
                            kind = 'add'
                            numStr = String(newNum++)
                          } else if (line.startsWith('-') && !line.startsWith('---')) {
                            kind = 'del'
                            numStr = String(oldNum++)
                          } else if (line.startsWith(' ') || line === '') {
                            numStr = String(newNum++)
                            oldNum++
                          }
                          return (
                            <div key={idx} className={`dsh-gp-diff-line ${kind}`}>
                              <span className="dsh-gp-diff-line-num">{numStr}</span>
                              <span className="dsh-gp-diff-line-text">{line || ' '}</span>
                            </div>
                          )
                        })
                      })()}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )
        })()}
      </div>
      <div className="dsh-gp-body">
        {loading && !branches ? <div className="dsh-gp-empty">{t('loading')}</div> : null}
        {!loading && message && !branches ? (
          <div className="dsh-gp-warn">{message.text}</div>
        ) : null}
        {message && branches ? (
          <div className={`dsh-gp-msg ${message.kind}`}>
            <div className="dsh-gp-msg-row">
              <span className="dsh-gp-msg-text">
                {busy ? <span className="dsh-gp-spinner" aria-hidden="true" /> : null}
                <span>{message.text}</span>
              </span>
              {busy ? (
                <button
                  type="button"
                  className="dsh-gp-cancel"
                  title={t('panel.cancelOp')}
                  aria-label={t('panel.cancelOp')}
                  onClick={() => {
                    // 真正中止后台 git 进程，而不只是把界面状态清掉。
                    void api.cancel(path)
                    setPendingOp(null)
                    setBusy(false)
                    setMessage({ text: t('panel.cancelled'), kind: 'ok' })
                  }}
                >
                  {icon('close', 12)}
                  <span>{t('menu.cancel')}</span>
                </button>
              ) : message.kind === 'err' ? (
                <button
                  type="button"
                  className="dsh-gp-msg-dismiss"
                  title={t('err.dismiss')}
                  aria-label={t('err.dismiss')}
                  onClick={() => setMessage(null)}
                >
                  {icon('close', 12)}
                </button>
              ) : null}
            </div>
            {!busy && message.kind === 'err' && (message.quickFix || message.raw) ? (
              <div className="dsh-gp-msg-actions">
                {message.quickFix?.kind === 'push-upstream' && message.quickFix.remotes.length > 0 ? (() => {
                  const qf = message.quickFix
                  const chosen = qf.remotes.includes(selectedPushRemote)
                    ? selectedPushRemote
                    : (qf.defaultRemote || qf.remotes[0] || '')
                  return (
                    <>
                      {qf.remotes.length >= 2 ? (
                        <>
                          <span className="dsh-gp-msg-remote-label">{t('err.targetRemote')}</span>
                          <select
                            className="dsh-gp-msg-select"
                            aria-label={t('err.targetRemote')}
                            value={chosen}
                            onChange={(e) => setSelectedPushRemote(e.target.value)}
                          >
                            {qf.remotes.map((r) => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        </>
                      ) : null}
                      <button
                        type="button"
                        className="dsh-gp-btn dsh-gp-msg-fix"
                        onClick={() => void handleQuickPushUpstream(chosen, qf.branch)}
                      >
                        {icon('arrowUp', 12)}
                        <span>
                          {qf.remotes.length === 1
                            ? t('err.fixPushUpstreamTo', { remote: chosen })
                            : t('err.fixPushUpstream')}
                        </span>
                      </button>
                    </>
                  )
                })() : null}
                {message.quickFix?.kind === 'sync-before-push' ? (
                  <button
                    type="button"
                    className="dsh-gp-btn dsh-gp-msg-fix"
                    onClick={() => void runWrite('sync')}
                  >
                    {icon('sync', 12)}
                    <span>{t('err.fixSyncBeforePush')}</span>
                  </button>
                ) : null}
                {message.quickFix?.kind === 'stash-changes' ? (
                  <button
                    type="button"
                    className="dsh-gp-btn dsh-gp-msg-fix"
                    onClick={() => void handleQuickStash()}
                  >
                    {icon('save', 12)}
                    <span>{t('err.fixStashChanges')}</span>
                  </button>
                ) : null}
                {message.quickFix?.kind === 'view-conflicts' ? (
                  <button
                    type="button"
                    className="dsh-gp-btn dsh-gp-msg-fix"
                    onClick={() => {
                      const sid = sessionId ?? path
                      const targetFile = message.quickFix?.kind === 'view-conflicts'
                        ? (message.quickFix.files?.[0] ?? conflicts[0]?.file)
                        : conflicts[0]?.file
                      if (sid) {
                        reviewStore.openWorkspaceChanges(sid)
                        if (targetFile) reviewStore.setChangesFile(sid, targetFile, 'worktree')
                      }
                      void refreshStatus()
                    }}
                  >
                    {icon('conflict', 12)}
                    <span>{t('err.fixViewConflicts')}</span>
                  </button>
                ) : null}
                {message.raw ? (
                  <button
                    type="button"
                    className="dsh-gp-msg-toggle"
                    aria-expanded={rawErrorOpen}
                    onClick={() => setRawErrorOpen((prev) => !prev)}
                  >
                    {icon(rawErrorOpen ? 'chevronDown' : 'chevronRight', 11)}
                    <span>{t(rawErrorOpen ? 'err.hideRaw' : 'err.showRaw')}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {!busy && message.kind === 'err' && message.raw && rawErrorOpen ? (
              <div className="dsh-gp-msg-raw-wrap">
                <div className="dsh-gp-msg-raw-head">
                  <span>Git stderr</span>
                  <button
                    type="button"
                    className="dsh-gp-msg-toggle"
                    onClick={() => {
                      if (navigator?.clipboard?.writeText && message.raw) {
                        void navigator.clipboard.writeText(message.raw)
                        setRawCopied(true)
                        setTimeout(() => setRawCopied(false), 1500)
                      }
                    }}
                  >
                    {icon(rawCopied ? 'check' : 'copy', 11)}
                    <span>{t(rawCopied ? 'err.copiedRaw' : 'err.copyRaw')}</span>
                  </button>
                </div>
                <pre className="dsh-gp-msg-raw">{message.raw}</pre>
              </div>
            ) : null}
            {/* 模型降级记录：生成结束后保留，让用户知道哪个模型出过错。
                原始报错很长，放进 tooltip（title）而不是铺在界面上。 */}
            {fallbackNotes.length > 0 ? (
              <div className="dsh-gp-fallbacks">
                {fallbackNotes.map((note, i) => (
                  <div key={i} className="dsh-gp-fallback" title={note.detail ?? note.text}>
                    {note.text}
                  </div>
                ))}
              </div>
            ) : null}
            {message.showAuthForm ? (
              <div style={{
                background: 'rgba(128,128,128,0.12)',
                padding: 8,
                borderRadius: 6,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginTop: 4,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: 11 }}>{icon('key', 13)}{t('auth.title')}</div>
                <input
                  id="dsh-git-auth-user"
                  className="dsh-gp-input"
                  placeholder={t('auth.usernamePlaceholder')}
                  defaultValue="jaden.tang"
                />
                <input
                  id="dsh-git-auth-pass"
                  type="password"
                  className="dsh-gp-input"
                  placeholder={t('auth.passwordPlaceholder')}
                />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 2 }}>
                  <button
                    type="button"
                    className="dsh-gp-btn"
                    onClick={async () => {
                      const u = (document.getElementById('dsh-git-auth-user') as HTMLInputElement)?.value.trim()
                      const p = (document.getElementById('dsh-git-auth-pass') as HTMLInputElement)?.value.trim()
                      if (!u || !p) {
                        alert(t('auth.fillBoth'))
                        return
                      }
                      setMessage({ text: t('auth.saving'), kind: 'ok' })
                      const res = await api.setCredential(path, 'gitlab.sjfood.us', u, p)
                      if (res.ok) {
                        setMessage({ text: t('auth.saved'), kind: 'ok' })
                        void runOp(t('op.pull'), () => api.pull(path), 'pull')
                      } else {
                        setMessage({ text: t('auth.saveFailed', { reason: tError(res.error?.code, res.error?.message ?? String(res)) }), kind: 'err' })
                      }
                    }}
                  >
                    {icon('save', 13)} {t('auth.saveAndRetry')}
                  </button>
                  <button
                    type="button"
                    className="dsh-gp-btn"
                    onClick={() => setMessage(null)}
                  >
                    {t('menu.cancel')}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'branches' && branches ? (
          <>
            <input
              className="dsh-gp-branch-search"
              value={branchSearch}
              placeholder={t('branches.search')}
              onChange={(e) => setBranchSearch(e.target.value)}
            />
            {(() => {
              const q = branchSearch.trim().toLowerCase()
              const match = (name: string): boolean => q === '' || name.toLowerCase().includes(q)
              const localFiltered = branches.local.filter((r) => match(r.name) || (r.subject && r.subject.toLowerCase().includes(q)))
              const remoteFiltered = branches.remote.filter((r) => match(r.name) || (r.subject && r.subject.toLowerCase().includes(q)))
              return (
                <>
                  <div className="dsh-gp-section">{t('section.local')} ({localFiltered.length})</div>
                  {localFiltered.length === 0 ? <div className="dsh-gp-empty">{t('empty.local')}</div> : null}
                  {localFiltered.map((row) => (
                    <BranchRowView
                      key={row.name}
                      row={row}
                      isRemote={false}
                      current={branches.current}
                      busy={busy}
                      onSelect={(branch) => {
                        const sid = sessionId ?? path
                        if (sid) reviewStore.focusBranchInGraph(sid, branch)
                      }}
                      onActivate={activateLocal}
                      onPull={() => void runOp(t('op.pull'), () => api.pull(path), 'pull')}
                      onContextMenu={openMenu}
                    />
                  ))}
                  <div className="dsh-gp-section">{t('section.remote')} ({remoteFiltered.length})</div>
                  {remoteFiltered.length === 0 ? <div className="dsh-gp-empty">{t('empty.remote')}</div> : null}
                  {remoteFiltered.map((row) => (
                    <BranchRowView
                      key={row.name}
                      row={row}
                      isRemote
                      current={branches.current}
                      busy={busy}
                      onSelect={(branch) => {
                        const sid = sessionId ?? path
                        if (sid) reviewStore.focusBranchInGraph(sid, branch)
                      }}
                      onActivate={activateRemote}
                      onContextMenu={openMenu}
                    />
                  ))}
                </>
              )
            })()}
            <div style={{ padding: 8 }}>
              <button className="dsh-gp-btn" disabled={busy} onClick={() => void runOp(t('fetch.all'), () => api.fetchAll(path), 'fetch')}>
                {t('fetch.all')}
              </button>
            </div>
          </>
        ) : null}

        {tab === 'files' ? (
          <FileTreeTab
            cwd={path}
            api={api}
            changes={changes}
            activeFile={activeChangesFile ?? activePreviewFile}
            onSelectFile={openFileInEditor}
          />
        ) : null}
      </div>

      {menu && typeof document !== 'undefined' ? createPortal(
        <>
          <div className="dsh-gp-menu-backdrop" onClick={closeMenu}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); closeMenu() }} />
          <div className="dsh-gp-menu" style={{ left: menu.x, top: menu.y }}>
            {menuMode === 'rename' ? (
              <>
                <div className="dsh-gp-menu-title">{t('menu.title.rename', { name: menu.row.name })}</div>
                <input
                  className="dsh-gp-menu-input"
                  value={renameValue}
                  autoFocus
                  onChange={(event) => setRenameValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void confirmRename()
                    if (event.key === 'Escape') setMenuMode('main')
                  }}
                />
                <div className="dsh-gp-menu-actions">
                  <button className="dsh-gp-btn" onClick={() => void confirmRename()}>{t('menu.confirm')}</button>
                  <button className="dsh-gp-btn" onClick={() => setMenuMode('main')}>{t('menu.cancel')}</button>
                </div>
              </>
            ) : menuMode === 'confirm-delete' ? (
              <>
                <div className="dsh-gp-menu-title">
                  {menu.isRemote
                    ? t('menu.title.deleteRemote', { name: menu.row.name })
                    : t('menu.title.delete', { name: menu.row.name })}
                </div>
                <div className="dsh-gp-menu-actions">
                  <button className="dsh-gp-btn" style={{ color: 'var(--danger)' }}
                    onClick={() => void confirmDelete()}>{t('menu.delete')}</button>
                  <button className="dsh-gp-btn" onClick={() => setMenuMode('main')}>{t('menu.cancel')}</button>
                </div>
              </>
            ) : (
              <>
                {!menu.isCurrent ? (
                  <div
                    className={`dsh-gp-menu-item ${busy ? 'disabled' : ''}`}
                    style={busy ? { opacity: 0.4, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                    onClick={() => {
                      if (busy) return
                      const targetBranch = menu.row.name
                      const isRemote = menu.isRemote
                      closeMenu()
                      if (isRemote) {
                        void runOp(t('op.checkout'), () => api.switchBranch(path, targetBranch))
                      } else {
                        void runOp(t('op.switch'), () => api.switchBranch(path, targetBranch))
                      }
                    }}
                  >
                    {busy ? (
                      t('menu.busySyncing')
                    ) : (
                      <>{menuIcon('branch')}{menu.isRemote ? t('menu.checkout') : t('menu.switch')}</>
                    )}
                  </div>
                ) : null}
                <div className="dsh-gp-menu-item" onClick={() => {
                  if (navigator?.clipboard?.writeText) {
                    void navigator.clipboard.writeText(menu.row.name)
                    setMessage({ text: `${t('menu.copyName.done')}: ${menu.row.name}`, kind: 'ok' })
                  }
                  closeMenu()
                }}>{t('menu.copyName')}</div>
                {menu.isCurrent ? (
                  <div
                    className={`dsh-gp-menu-item ${busy ? 'disabled' : ''}`}
                    style={busy ? { opacity: 0.4, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                    onClick={() => {
                      if (busy) return
                      closeMenu()
                      void runOp(t('op.pull'), () => api.pull(path), 'pull')
                    }}
                  >
                    {busy && pendingOp === 'pull' ? (
                      <><span className="dsh-gp-spinner" /> {t('op.pulling')}</>
                    ) : busy ? (
                      t('menu.busySyncing')
                    ) : (
                      <>{menuIcon('arrowDown')}{t('menu.pull')}</>
                    )}
                  </div>
                ) : null}
                <div
                  className={`dsh-gp-menu-item ${busy ? 'disabled' : ''}`}
                  style={busy ? { opacity: 0.4, cursor: 'not-allowed', pointerEvents: 'none' } : undefined}
                  onClick={() => {
                    if (busy) return
                    closeMenu()
                    void runOp(t('fetch.all'), () => api.fetchAll(path), 'fetch')
                  }}
                >
                  {busy && pendingOp === 'fetch' ? (
                    <><span className="dsh-gp-spinner" /> {t('op.fetching')}</>
                  ) : busy ? (
                    t('menu.busySyncing')
                  ) : (
                    <>{menuIcon('fetch')}{t('menu.fetchAll')}</>
                  )}
                </div>
                <div className="dsh-gp-menu-item" onClick={() => setMenuMode('rename')}>{t('menu.rename')}</div>
                {!menu.isCurrent && !menu.isRemote ? (
                  <div className="dsh-gp-menu-item danger" onClick={() => setMenuMode('confirm-delete')}>{t('menu.delete')}</div>
                ) : null}
                {menu.isRemote ? (
                  <div className="dsh-gp-menu-item danger" onClick={() => setMenuMode('confirm-delete')}>{t('menu.deleteRemote')}</div>
                ) : null}
                {!menu.isCurrent ? (
                  <div className="dsh-gp-menu-item" onClick={() => void mergeInto()}>{t('menu.merge')}</div>
                ) : null}
              </>
            )}
          </div>
        </>,
        document.body,
      ) : null}

      {discardTarget && typeof document !== 'undefined' ? createPortal(
        <div
          className="dsh-gp-modal-backdrop"
          onClick={() => setDiscardTarget(null)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void confirmDiscard()
          }}
        >
          <div
            className="dsh-gp-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dsh-gp-discard-title"
            aria-describedby="dsh-gp-discard-desc"
            onClick={(event) => event.stopPropagation()}
          >
            <div id="dsh-gp-discard-title" className="dsh-gp-modal-title">
              <span style={{ color: 'var(--danger)', display: 'inline-flex' }}>{icon('undo', 15)}</span>
              <span>{t('changes.discard')}</span>
            </div>
            <div id="dsh-gp-discard-desc" className="dsh-gp-modal-desc">
              <div>
                {t('changes.discardConfirm', { file: discardTarget.file })}
              </div>
            </div>
            <div className="dsh-gp-modal-actions">
              <button
                type="button"
                className="dsh-gp-modal-btn"
                onClick={() => setDiscardTarget(null)}
              >
                {t('menu.cancel')}
              </button>
              <button
                type="button"
                className="dsh-gp-modal-btn danger"
                autoFocus
                onClick={() => void confirmDiscard()}
              >
                {t('changes.discard')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}

      {discardAllOpen && typeof document !== 'undefined' ? createPortal(
        <div
          className="dsh-gp-modal-backdrop"
          onClick={() => setDiscardAllOpen(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void confirmDiscardAll()
          }}
        >
          <div
            className="dsh-gp-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dsh-gp-discard-all-title"
            aria-describedby="dsh-gp-discard-all-desc"
            onClick={(event) => event.stopPropagation()}
          >
            <div id="dsh-gp-discard-all-title" className="dsh-gp-modal-title">
              <span style={{ color: 'var(--danger)', display: 'inline-flex' }}>{icon('undo', 15)}</span>
              <span>{t('changes.discardAll')}</span>
            </div>
            <div id="dsh-gp-discard-all-desc" className="dsh-gp-modal-desc">
              <div>
                {t('changes.discardAllConfirm', { count: String(unstaged.length) })}
              </div>
            </div>
            <div className="dsh-gp-modal-actions">
              <button
                type="button"
                className="dsh-gp-modal-btn"
                onClick={() => setDiscardAllOpen(false)}
              >
                {t('menu.cancel')}
              </button>
              <button
                type="button"
                className="dsh-gp-modal-btn danger"
                autoFocus
                onClick={() => void confirmDiscardAll()}
              >
                {t('changes.discardAll')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </div>
  )
}
