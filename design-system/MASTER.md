# Git Panel Design System (`MASTER.md`)

## 1. Aesthetic Direction & Surface Mode
- **Surface Mode**: `Operate` — high-density local developer desktop workbench (3-column layout: Repo Rail + Git Operations Panel + Diff/Commit Review Canvas).
- **Visual Identity**: **墨玉 Mono (Ink Mono)** — 纯中性灰阶表面，近黑主交互，彩色仅用于状态与提交泳道。极简、高对比、无彩色噪音，靠明度层级与细边框分隔，而非依赖阴影或高饱和强调色。

## 2. Color Tokens (Verified >= 4.5:1 Body Contrast)

### Light Mode (日光)
| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Surface 0 (Rail) | `--app-bg-rail` | `#F1F1F1` | Topbar, Repo sidebar background |
| Surface 1 (Panel) | `--app-surface` | `#FAFAFA` | Middle Git panel & elevated inputs |
| Surface 2 (Canvas) | `--app-bg` | `#FFFFFF` | Right Diff / Review / Preview canvas |
| Floating Surface | `--dsw-specific-menu` | `#FFFFFF` | Menus, popovers, modals |
| Border Subtle (L1) | `--app-border` | `rgba(0, 0, 0, 0.10)` | Pane dividers, hairline rules |
| Border Control (L2) | `--app-border-strong` | `rgba(0, 0, 0, 0.18)` | Inputs, buttons, active outlines |
| Text Primary | `--app-fg` | `#0A0A0A` | Primary headings, branch names, code |
| Text Secondary | `--dsw-alias-label-secondary` | `#3F3F46` | Toolbar labels, commit subjects |
| Text Muted | `--app-muted` | `#6B6B73` | Paths, metadata, line numbers |
| Ink Accent | `--app-accent` | `#111111` | Active tab, selected repo rail, focus, primary buttons |
| On Ink | `--app-on-accent` | `#FFFFFF` | Text/icon on ink-filled primary controls |
| Success / Added | `--dsw-alias-state-success-primary` | `#1A7F37` | `+N` stats, staged/added lines |
| Warning / Modified | `--dsw-alias-state-business-primary` | `#9A6700` | Modified status badges & dirty tags |
| Danger / Deleted | `--app-danger` | `#CF222E` | `-N` stats, deleted lines, destructive actions |
| Renamed | `--gp-status-renamed` | `#6E7781` | `R` status badge (neutral, non-color) |

### Dark Mode (子夜)
| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Surface 0 (Rail) | `--app-bg-rail` | `#08080A` | Topbar, Repo sidebar background |
| Surface 1 (Panel) | `--app-surface` | `#111113` | Middle Git panel & secondary surfaces |
| Surface 2 (Canvas) | `--app-bg` | `#0B0B0C` | Right Diff / Review / Preview canvas |
| Floating Surface | `--dsw-specific-menu` | `#151517` | Menus, popovers, modals |
| Border Subtle (L1) | `--app-border` | `rgba(255, 255, 255, 0.09)` | Pane dividers, hairline rules |
| Border Control (L2) | `--app-border-strong` | `rgba(255, 255, 255, 0.17)` | Inputs, buttons, interactive controls |
| Text Primary | `--app-fg` | `#F2F2F3` | Primary text, code |
| Text Secondary | `--dsw-alias-label-secondary` | `#C6C6CB` | Secondary controls, subjects |
| Text Muted | `--app-muted` | `#8B8B90` | Line numbers, paths, subtle metadata |
| Ink Accent | `--app-accent` | `#E6E6E6` | Active selections, focus, primary buttons |
| On Ink | `--app-on-accent` | `#0B0B0C` | Text/icon on ink-filled primary controls |
| Success / Added | `--dsw-alias-state-success-primary` | `#3FB950` | `+N` stats, added code |
| Warning / Modified | `--dsw-alias-state-business-primary` | `#D29922` | Modified badges, conflict warning |
| Danger / Deleted | `--app-danger` | `#F85149` | `-N` stats, deleted code |
| Renamed | `--gp-status-renamed` | `#8B949E` | `R` status badge (neutral) |

## 2b. Commit-Graph Lane Palette (documented exception)
分支泳道是唯一保留彩色之处——纯灰度会导致多分支无法区分，属可用性例外。采用低饱和、可区分配色：
- **Light**: `#5B6570` `#0F766E` `#B45309` `#9D174D` `#5B21B6` `#3F6212` `#0369A1` `#A16207` `#BE123C` `#075985` `#9A3412` `#115E59`
- **Dark**: `#8A94A4` `#2DD4BF` `#E3B341` `#F472B6` `#A78BFA` `#A3E635` `#38BDF8` `#FACC15` `#FB7185` `#7DD3FC` `#FB923C` `#34D399`

## 3. Typography & Rhythm
- **UI Font Stack**: `"Inter", "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif`
- **Code & Tabular Font Stack**: `"JetBrains Mono", "Cascadia Code", "Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, monospace`
- **Numeric Style**: `font-variant-numeric: tabular-nums;` on all line numbers, commit stats (`+N / -M`), badges, and timestamps.
- **Scale**: Topbar `12px` / `44px` height; Controls `28px` / compact `24px`; Code Diff `12px` (`1.6` line-height); Cards `6px–8px` radius; Modals `12px` radius.

## 4. Interaction, Accessibility & Craft Rules
- Zero structural emojis/text glyphs (`☀`, `☾`, `↑`, `↓`, `←`) — always use unified `1.5px` stroke vector SVG from `src/client/icons.tsx`.
- Consistent visible `:focus-visible` ring using a `2px` neutral halo derived from `--app-fg`; never drop focus visibility.
- Smooth `120ms–160ms` color/border transitions without box-size layout shifts; obey `@media (prefers-reduced-motion: reduce)`.
- Primary ink controls always set both `background` and `--app-on-accent` text, so dark-mode near-white ink never loses its label.
- Preserve all virtualized row heights and Diff split-column `50%/50%` geometry contracts.
