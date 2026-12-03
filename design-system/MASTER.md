# Git Panel Design System (`MASTER.md`)

## 1. Aesthetic Direction & Surface Mode
- **Surface Mode**: `Operate` — high-density local developer desktop workbench (3-column layout: Repo Rail + Git Operations Panel + Diff/Commit Review Canvas).
- **Visual Identity**: **Zed / Linear Precision Graphite** — crisp 3-level surface luminance separation without noisy drop shadows on static panels, razor-thin 1px borders, disciplined cobalt/azure accent, high-contrast semantic Diff colors, and tabular monospace numbers across SHAs, diff stats, and line numbers.

## 2. Color Tokens (Verified >= 4.5:1 Body Contrast)

### Light Mode (Precision Daylight)
| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Surface 0 (Rail) | `--app-bg-rail` | `#F2F4F8` | Topbar, Repo sidebar background |
| Surface 1 (Panel) | `--app-surface` | `#F8FAFC` | Middle Git panel & elevated inputs |
| Surface 2 (Canvas) | `--app-bg` | `#FFFFFF` | Right Diff / Review / Preview canvas |
| Floating Surface | `--dsw-specific-menu` | `#FFFFFF` | Menus, popovers, modals |
| Border Subtle (L1) | `--app-border` | `rgba(15, 23, 42, 0.10)` | Pane dividers, hairline rules |
| Border Control (L2) | `--dsw-alias-border-l2` | `rgba(15, 23, 42, 0.18)` | Inputs, buttons, active outlines |
| Text Primary | `--app-fg` | `#0F172A` | Primary headings, branch names, code |
| Text Secondary | `--dsw-alias-label-secondary` | `#334155` | Toolbar labels, commit subjects |
| Text Muted | `--app-muted` | `#5B6574` | Paths, metadata, line numbers |
| Brand Accent | `--app-accent` | `#2563EB` | Active tab, selected repo rail, focus ring |
| Success / Added | `--dsw-alias-state-success-primary` | `#15803D` | `+N` stats, staged/added lines |
| Warning / Modified | `--dsw-alias-state-business-primary` | `#B45309` | Modified status badges & dirty tags |
| Danger / Deleted | `--app-danger` | `#DC2626` | `-N` stats, deleted lines, destructive actions |

### Dark Mode (Zed Midnight Graphite)
| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Surface 0 (Rail) | `--app-bg-rail` | `#0D1016` | Topbar, Repo sidebar background |
| Surface 1 (Panel) | `--app-surface` | `#131720` | Middle Git panel & secondary surfaces |
| Surface 2 (Canvas) | `--app-bg` | `#171C26` | Right Diff / Review / Preview canvas |
| Floating Surface | `--dsw-specific-menu` | `#1C222E` | Menus, popovers, modals |
| Border Subtle (L1) | `--app-border` | `rgba(226, 232, 240, 0.09)` | Pane dividers, hairline rules |
| Border Control (L2) | `--dsw-alias-border-l2` | `rgba(226, 232, 240, 0.17)` | Inputs, buttons, interactive controls |
| Text Primary | `--app-fg` | `#EDF2F7` | Primary text, code |
| Text Secondary | `--dsw-alias-label-secondary` | `#BCC6D4` | Secondary controls, subjects |
| Text Muted | `--app-muted` | `#8794A6` | Line numbers, paths, subtle metadata |
| Brand Accent | `--app-accent` | `#58A6FF` | Active selections, focus indicator |
| Success / Added | `--dsw-alias-state-success-primary` | `#3FB950` | `+N` stats, added code |
| Warning / Modified | `--dsw-alias-state-business-primary` | `#E3B341` | Modified badges, conflict warning |
| Danger / Deleted | `--app-danger` | `#F85149` | `-N` stats, deleted code |

## 3. Typography & Rhythm
- **UI Font Stack**: `"Inter", "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif`
- **Code & Tabular Font Stack**: `"JetBrains Mono", "Cascadia Code", "Cascadia Mono", ui-monospace, SFMono-Regular, Consolas, monospace`
- **Numeric Style**: `font-variant-numeric: tabular-nums;` on all line numbers, commit stats (`+N / -M`), badges, and timestamps.
- **Scale**: Topbar `12px` / `44px` height; Controls `28px` / compact `24px`; Code Diff `12px` (`1.6` line-height); Cards `6px–8px` radius; Modals `12px` radius.

## 4. Interaction, Accessibility & Craft Rules
- Zero structural emojis/text glyphs (`☀`, `☾`, `↑`, `↓`, `←`) — always use unified `1.5px` stroke vector SVG from `src/client/icons.tsx`.
- Consistent visible `:focus-visible` ring using `2px` soft accent halo; never drop focus visibility.
- Smooth `120ms–160ms` color/border transitions without box-size layout shifts; obey `@media (prefers-reduced-motion: reduce)`.
- Preserve all virtualized row heights and Diff split-column `50%/50%` geometry contracts.
