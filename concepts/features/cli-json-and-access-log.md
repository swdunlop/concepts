---
type: Feature
title: "CLI JSON Output and Access Logging"
description: "Structured -json responses and always-on JSONL access telemetry in the concepts CLI for editors, panels, and remote clients."
tags: [cli, json, telemetry, access-log, feature]
generated: {by: "antigravity/gemini-4-neon", at: "2026-12-08T03:32:00Z"}
verified:
  - {by: "human:swdunlop", at: "2026-12-08T03:34:09Z"}
  - {by: "human:swdunlop", at: "2026-12-08T03:35:08Z"}
---

# CLI JSON Output and Access Logging

The `concepts` CLI (`main.go`, `access.go`) serves both terminal users/agents (human-readable tab-delimited text) and UI integrations such as the [Herdr Concepts panel](herdr-concepts-panel.md) (structured JSON and live access telemetry).

## Structured `-json` Output

Every inspection and mutation subcommand except `index` accepts `-json` (encoded without HTML escaping so punctuation such as `—` and `<` stay readable):

| Command | JSON shape | Key fields |
|---|---|---|
| `list -json`, `search -json` | `[]conceptJSON` | `id`, `path`, `type`, `title`, `description`, `tags`, `status`, `superseded_by`, `tier`, `accepted`, `generated`, `verified` |
| `pending -json` | `[]conceptJSON` | Same fields plus `reason` (`"never reviewed"` or `"reviewed <at>, changed <at>"`) |
| `show -json` | `[]conceptJSON` | Same fields plus `body` (Markdown after frontmatter) and `raw` (full file) |
| `verify -json` | Object | `{"verified": [...], "by": "human:...", "at": "..."}` |
| `lint -json` | Object | `{"ok": bool, "issues": [...]}` (still exits non-zero when issues exist) |

`show` follows `superseded_by` chains on deprecated concepts (with cycle detection) before reading and logs the resolved concept IDs. Read commands enforce [the trust boundary](../architecture/trust-boundary-and-okf.md) identically in text and JSON modes.

## Always-On JSONL Access Logging

When `concepts show` or `concepts search` completes, `logAccess` appends one JSONL record describing what was read or searched so desktop and XR clients can display which concepts an agent actually consulted.

### Log Location and Bounds

- **Path**: `$CONCEPTS_ACCESS_LOG` if set; otherwise `${XDG_STATE_HOME:-$HOME/.local/state}/concepts/access.jsonl`.
- **Non-fatal**: all directory creation, open, write, and trim errors are silently ignored so read-only sandboxes or restricted environments never break `concepts`.
- **Self-bounding**: when the log exceeds 512 KiB, `trimAccessLog` atomically rewrites it via a sibling temp file + rename to keep the most recent 500 lines.

### Record Schema

```json
{"ts":"2026-12-08T03:24:36.123Z","cmd":"show","dir":"/home/scott/src/skytty/concepts","cwd":"/home/scott/src/skytty","ids":["architecture/xr-multi-window"],"terminal":"t2m"}
```

- `dir` and `cwd` are canonicalized (`filepath.Abs` + `filepath.EvalSymlinks`) so invocations from nested subdirectories or symlinked paths match the same bundle root.
- `ids` holds resolved concept IDs (after `superseded_by` resolution on `show`, or ranked hits on `search`).
- `query` is populated on `search`; `unverified` is included when `-unverified` was passed.
- `terminal` captures `HC_TERMINAL_ID` when invoked inside a `herdr-core` terminal, allowing clients to attribute reads to a specific agent pane.

### Self-Echo Suppression

Logging is skipped when either:
- the `-no-log` CLI flag is passed, or
- `CONCEPTS_NO_LOG` is set to any value other than empty, `"0"`, or `"false"`.

Both forms exist because some host runtimes (notably `herdr-app`'s `exec()` API) do not accept per-invocation environment variables; `-no-log` lets UI probes and panel reads suppress logging without wrapping commands in a shell.

## Decisions

- **2026-12-07**: Stored access telemetry in XDG user state (`access.jsonl`) rather than inside `.git/` so repositories stay untouched, non-git bundles work, and clients only watch one state directory per machine.
- **2026-12-07**: Added both `-no-log` and `CONCEPTS_NO_LOG=1` so UIs with or without env injection never pollute agent activity feeds with their own reads.
