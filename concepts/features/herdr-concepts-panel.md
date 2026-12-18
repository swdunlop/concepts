---
type: Feature
title: "Herdr Concepts Panel Integration"
description: "Personal Herdr layout and GPUI-kit mods that auto-detect OKF concept bundles, surface live agent reads, diff changes, and verify concepts."
tags: [herdr, ui, review, diff, feature]
generated: {by: "claude-code/claude-opus-5-5", at: "2026-12-18T16:43:35Z"}
verified:
  - {by: "human:swdunlop", at: "2026-12-08T03:34:10Z"}
  - {by: "human:swdunlop", at: "2026-12-08T03:35:08Z"}
  - {by: "human:swdunlop", at: "2026-12-08T16:17:32Z"}
  - {by: "human:swdunlop", at: "2026-12-12T22:54:30Z"}
  - {by: "human:swdunlop", at: "2026-12-12T23:43:37Z"}
  - {by: "human:swdunlop", at: "2026-12-17T21:55:24Z"}
  - {by: "human:swdunlop", at: "2026-12-17T23:49:40Z"}
  - {by: "human:swdunlop", at: "2026-12-18T17:02:56Z"}
---

# Herdr Concepts Panel Integration

`herdr/` packages a personal `herdr-app` layout (`concepts.json`) and two GPUI-kit mods (`concepts` and `concepts-tabs`) that add a **Concepts** panel alongside Herdr's built-in **Files** and **Changes** panels.

## Layout and Mounting Architecture

Herdr overwrites its shipped layouts and mods (`main`, `sheet-tabs`) on every start, and panel-stack mods do not mount until first opened. To keep the integration update-safe and immediately live:

- **`herdr/layouts/concepts.json`** clones `main` as a personal layout (`Herdr + Concepts`), swapping `sheet-tabs` for `concepts-tabs` and adding `concepts` (`bare: true`, `reviewer: "human:swdunlop"`) to the `panel-body` stack.
- **`herdr/mods/concepts-tabs/`** is always mounted in the top tab bar and runs the lightweight availability, pending-count, and access-log probe for the focused terminal's location (falling back to the active space).
- **`herdr/mods/concepts/`** implements the right-hand panel itself.
- Both mods stay self-contained inside their own directories (no cross-mod relative imports) and share cached probe, access-log, clear-timestamp, and pending-commit state through `globalThis[Symbol.for("herdr.concepts.v1")]`.
- **`herdr/install.sh`** symlinks both mod folders and `concepts.json` into `${HERDR_APP_HOME:-~/.config/herdr-app}` (the same path on Linux and macOS); Herdr-generated `gpui-kit.d.ts` and `jsconfig.json` files inside `herdr/mods/*/` are gitignored.
- Installing does not switch layouts. Both mods declare `"place": "none"`, so nothing appears until the layout is shown once per host with `herdr-app do layout.switch --name concepts` (or `ctrl-shift-l` to cycle layouts); Herdr remembers the choice in `shared.json` after that.

## Conditional Activation (Local and Remote Spaces)

The **Concepts** tab-bar button appears only when **both** conditions hold on the focused terminal's machine (`on: space.machine`, or the terminal's machine prefix when focusing an overlay/layout terminal block):

1. A `concepts/index.md` exists in the focused terminal's live folder (`terminal.show` replacement or focused pane `cwd`, falling back to another terminal pane in the active tab or space before `space.folder`) or one of its parents up to the git repository root; the nearest one wins. One `git rev-parse --show-toplevel --show-prefix` names the repository and the folder's path within it, and each candidate's `index.md` is read with `readTextFile`, deepest first. Outside git, only the folder itself is checked. The folder holding `concepts/` becomes the bundle's root for every `concepts` and `git` command, so a project folder inside a larger repository (a monorepo of experiments, an untracked subproject) gets its own bundle; `git status --porcelain` reports paths from the repository root, so the panel strips the folder's prefix from them. Reading `index.md` before anything else avoids spawning the `sh` canonicalization and `concepts` subprocesses in repositories without a concept bundle. Herdr reports the cwd of the pane's own shell, so a pane whose shell started in `~` and launched a nested shell or agent inside the repository still reads as `~`.
2. `concepts` is available on `$PATH` on that machine (verified by running `concepts pending -no-log -json`, which simultaneously populates the pending badge). That is Herdr's own `$PATH`, not the user's shell's: on macOS the app's PATH includes `~/.local/bin` and `/opt/homebrew/bin` but not `~/go/bin`, where `go install` places `concepts`. A `concepts` older than the mods also fails this check, since it rejects `-no-log`.

While probing a subdirectory of a folder already known to hold a bundle, `concepts-tabs` reuses that folder's cached probe to avoid button flicker and `concepts` preserves the open concept detail, diff, search, and folder watch unless the lookup resolves to a different bundle. Switching to a pane or space that lacks either condition hides the **Concepts** button and automatically closes the panel if it was showing `concepts`.

## Browsing, Live Activity, and Diffs

- **List view**: Shows `Concepts · <repo>` in the header (with the resolved root path as a tooltip) whenever the resolved repository leaf differs from the active space name. Groups **Pending review** at top (with **Approve all** and per-row **Approve**) above **Verified** and toggleable **Deprecated**, with BM25 search via `concepts search -no-log -unverified -json`.
- **Live agent activity**: Watches `~/.local/state/concepts` locally (and tails the remote state file over SSH on remote spaces) for [JSONL access events](cli-json-and-access-log.md). Maps `HC_TERMINAL_ID` back to `agents()`, `panes()`, or `terminals()` to badge which agent read or searched a concept, highlights recently accessed rows inline, pulses a dot on the tab-bar button, and exposes a collapsible **Agent activity** strip with clickable concept navigation, clickable agent-terminal focus (`pane.focus`), and a **Clear** button.
- **Detail view**: Offers **`Read`** (`TextView.markdown` with in-bundle relative `.md` link navigation), **`Diff`** (unified diff in a measured `list` whose lines wrap to the panel width, continuation lines indented past the line-number gutter so the number stands alone in its column; no horizontal scrolling), and **`Source`** (read-only Markdown `Editor` showing raw frontmatter). Defaults to **`Diff`** for pending or uncommitted concepts and **`Read`** for clean verified concepts.
- **Smart diff baselines**: Defaults to **Working** (working tree vs `HEAD`) when dirty, **Verified** (diff from the commit at/before the latest `human:` verification timestamp to working tree/`HEAD`, or full `+` lines if never verified) when clean and pending, and **Commit** (the latest git commit touching the file) when clean and verified. All three baselines are switchable via selector pills.

## Verification and Git Commit Control

- Clicking **Approve** (single concept) or **Approve all** runs `concepts verify -no-log -json -by <reviewer>` followed by `concepts lint -no-log -json`, displaying any lint issues in-panel and posting a Herdr toast.
- Files are intentionally left unstaged so verification never alters git history silently or sweeps in unrelated work.
- Verified concept paths plus `concepts/index.md` are tracked per bundle in memory; while dirty, a footer **Commit verified** button stages any newly untracked verified files and runs `git commit --only -- <paths>` so only the verification changes are committed.

## Decisions

- **2026-12-07**: Used a cloned layout + cloned tab-bar mod rather than mutating shipped `main`/`sheet-tabs` so Herdr upgrades never clobber the integration and badges appear before the panel is opened.
- **2026-12-07**: Defaulted the panel's diff baseline to `Since verified` for clean pending concepts because agents following `build-concepts` commit concept updates alongside code before requesting human review, leaving `git diff HEAD` empty.
- **2026-12-07**: Left verified files unstaged after `concepts verify` with an explicit `git commit --only` button rather than auto-committing immediately.
