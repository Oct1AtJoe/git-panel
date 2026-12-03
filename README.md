# Git Panel

Agent-free standalone local Git workbench powered by a local Node HTTP server and Microsoft Edge `--app` desktop window.

## Features

- Multi-repo persistent sidebar (`~/.git-panel/state.json`), batch folder scanning, pin & alias management
- Branch manager (search, checkout, pull, fetch all, rename, merge, delete local/remote)
- Virtualized commit DAG graph (cherry-pick, revert, commit detail & split/unified file diff)
- Working tree changes, batch stage, inline edit & save, 3-way merge conflict resolver
- Lazy-loaded workspace file tree with Git status indicators & read-only preview
- OpenAI-compatible AI commit message streaming generator with fallback models
- Desktop window bounds persistence, in-UI server restart & shutdown, Light/Dark themes (ZH/EN/ES)

## Quick Start

Requires Node.js 20+:

```bash
# Run directly with prebuilt dist/
node bin/git-panel.mjs [repo-path]

# Or rebuild from source
pnpm install
pnpm typecheck
pnpm build
```
