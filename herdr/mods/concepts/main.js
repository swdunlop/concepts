// OKF v0.3 Concepts browser, live agent-access monitor, diff viewer, and verifier for Herdr.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Scrollbar, v_virtual_list, TextView, Editor, EditorState } from "gpui-base";
import { spaces, panes, agents, terminals, focused, exec, readTextFile, watchFolder, home, theme, settings, window, props, run, checking, notify } from "herdr";

// Shared VM state between the tab-bar button (concepts-tabs) and this panel (concepts).
const STORE_KEY = Symbol.for("herdr.concepts.v1");
const store = globalThis[STORE_KEY] ??= {
  probes: new Map(),      // key(on, cwd) -> { checkedAt, available, root, bundleDir, canonicalDir, pendingCount, pendingIds }
  access: new Map(),      // machineKey -> { fetchedAt, events }
  clearedBefore: 0,       // epoch ms set when user clicks Clear on activity strip
  pendingCommit: new Map(), // bundleKey -> Set<repoRelativePath>
  version: 0,
};

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const RECENT_MS = 10 * 60 * 1000;
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const allPanes = panes();
  const pane = f?.pane ? allPanes.find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  let cwd = (f?.shown ? f.cwd : null) || pane?.cwd || f?.cwd || null;
  if (!cwd && space) {
    const activeTab = space.tabs?.find(t => t.active)?.id;
    const tabIds = new Set((space.tabs ?? []).map(t => t.id));
    cwd = (activeTab && allPanes.find(p => p.tab === activeTab && p.cwd)?.cwd)
      || allPanes.find(p => tabIds.has(p.tab) && p.cwd)?.cwd
      || space.folder;
  }
  return { cwd, on, space: space?.id };
}

const locKey = () => {
  const { cwd, on } = location();
  return JSON.stringify([on ?? null, cwd ?? ""]);
};

const joinPath = (a, b) => `${a.replace(/\/+$/, "")}/${b.replace(/^\/+/, "")}`;

// The nearest concepts/index.md from cwd up to the git repository root, so a project folder
// inside a larger repository keeps its own bundle. Outside git, only cwd is checked.
// prefix is root relative to the repository root ("" or "sub/dir/"), as git status reports paths.
// Same as findBundle in mods/concepts-tabs/main.js; keep the two in step.
async function findBundle(cwd, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel", "--show-prefix"], { cwd, on }).catch(() => null);
  const [repo = "", rel = ""] = top?.code === 0 ? top.stdout.split("\n") : [];
  const isGit = Boolean(repo.trim());
  const parts = isGit ? rel.split("/").filter(Boolean) : [];
  const candidates = [];
  for (let n = parts.length; n >= 0; n--) {
    const sub = parts.slice(0, n);
    candidates.push({ root: isGit ? (n ? joinPath(repo, sub.join("/")) : repo) : cwd, prefix: sub.map(p => p + "/").join("") });
  }
  for (const c of candidates) {
    const bundleDir = joinPath(c.root, "concepts");
    if (await readTextFile(joinPath(bundleDir, "index.md"), { on }).catch(() => null) !== null)
      return { found: true, isGit, ...c, bundleDir };
  }
  const last = candidates[candidates.length - 1];
  return { found: false, isGit, ...last, bundleDir: joinPath(last.root, "concepts") };
}

function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns++;
  }
  return columns;
}

const rowHeight = size => Math.ceil(size * 1.8);
const charWidth = size => size * 0.64;
const untab = text => text.replace(/[^\t]*\t/g, s => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map(line => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) { old = +match[1]; next = +match[2]; return { kind: "@", text: line }; }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") { old++; return { kind, number: next++, text: untab(line.slice(1)) || " " }; }
    return { kind: "", text: line };
  });
}

function relativeTime(tsMs, now = Date.now()) {
  const sec = Math.max(0, Math.floor((now - tsMs) / 1000));
  if (sec < 5) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function shortDate(iso) {
  if (!iso) return "";
  return iso.length >= 16 ? iso.slice(0, 16).replace("T", " ") : iso;
}

function resolveConceptLink(currentId, href) {
  if (!href || /^[a-z]+:/i.test(href) || href.startsWith("#")) return null;
  const clean = href.split("#")[0].split("?")[0];
  if (!clean.endsWith(".md")) return null;
  const baseParts = currentId.includes("/") ? currentId.split("/").slice(0, -1) : [];
  const parts = clean.startsWith("/") ? [] : [...baseParts];
  for (const seg of clean.replace(/^\/+/, "").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") { if (!parts.length) return null; parts.pop(); }
    else parts.push(seg);
  }
  const rel = parts.join("/");
  if (!rel || rel === "index.md" || rel === "log.md") return null;
  return rel.replace(/\.md$/, "");
}

function parseAccessLines(text) {
  if (!text) return [];
  const out = [];
  const lines = text.split("\n");
  for (let i = Math.max(0, lines.length - 400); i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const ev = JSON.parse(line);
      const tsMs = Date.parse(ev.ts);
      if (!Number.isFinite(tsMs) || !ev.dir) continue;
      out.push({ ...ev, tsMs });
    } catch {}
  }
  return out;
}

function resolveAgentLabel(terminalId, on) {
  if (!terminalId) return null;
  const addr = on ? `${on}/${terminalId}` : terminalId;
  const ag = agents().find(a => a.address === addr || a.address === terminalId);
  if (ag) return { label: ag.program?.name || ag.app || terminalId, address: ag.address, live: true };
  const pane = panes().find(p => p.terminal === addr || p.terminal === terminalId);
  if (pane) return { label: pane.program?.name || pane.name || terminalId, address: pane.terminal, live: true };
  const term = terminals().find(t => t.address === addr || t.address === terminalId);
  if (term) return { label: term.program?.name || terminalId, address: term.address, live: true };
  return { label: terminalId, address: null, live: false };
}

export default class Concepts extends View {
  init(_props, cx) {
    this.concepts = [];
    this.pendingMap = new Map();
    this.searchResults = null;
    this.query = "";
    this.showDeprecated = false;
    this.activityOpen = true;
    this.dirtyMap = new Map();      // repo-relative path -> git status ("M", "A", "D")
    this.selected = null;           // concept ID currently open
    this.detail = null;             // loaded show -json object
    this.detailTab = "read";        // "read" | "diff" | "source"
    this.diffMode = "working";      // "working" | "verified" | "commit"
    this.diffLabel = "";
    this.rows = [];
    this.longest = 0;
    this.gutterChars = 4;
    this.editor = null;
    this.lintIssues = [];
    this.error = null;
    this.note = null;
    this.busy = false;
    this.loading = false;
    this.handle = cx.focus_handle();
    this.searchInput = InputState.new({ placeholder: "Search concepts…" });
    this.searchInput.on("change", (_e, cx) => {
      this.query = this.searchInput.value();
      this.scheduleSearch(cx);
      cx.notify();
    });
    this.searchInput.on("submit", (_e, cx) => this.runSearch(cx));
    this.searchInput.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.searchInput.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });

    if (checking()) return;
    this.refresh(cx, true);
    this.refreshAccess(cx, true);
    this.watchAccessLog(cx);
    cx.timer.every(1000, cx => this.tick(cx));
  }

  reviewer() {
    return props()?.reviewer || "human:swdunlop";
  }

  current(context) {
    return this.context === context && locKey() === context.key;
  }

  tick(cx) {
    if (checking()) return;
    const active = window()?.active !== false;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    const context = this.context;
    if (!context) return;
    if (refocused) context.catchUp = true;
    if (!active) return;
    const now = Date.now();
    if (!this.loading && !this.busy && (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt)) {
      this.refresh(cx, false);
    }
    if (!this.accessLoading && (refocused || !this.accessWatch || context.on || now >= (this.nextAccessPoll ?? 0))) {
      if (now >= (this.nextAccessPoll ?? 0) || refocused) this.refreshAccess(cx, false);
    }
    if (this.lastStoreVersion !== store.version) {
      this.lastStoreVersion = store.version;
      cx.notify();
    }
  }

  cancelBundleWatch() {
    this.bundleWatch?.pending?.cancel();
    this.bundleWatch = null;
  }

  watchBundle(bundleDir, on, cx) {
    if (checking()) return;
    if (on) {
      this.cancelBundleWatch();
      return;
    }
    if (this.bundleWatch?.dir === bundleDir) return;
    this.cancelBundleWatch();
    const watch = { dir: bundleDir };
    this.bundleWatch = watch;
    cx.spawn(async cx => {
      try {
        while (this.bundleWatch === watch) {
          watch.pending = watchFolder(bundleDir);
          const paths = await watch.pending;
          if (paths.length && this.bundleWatch === watch && this.context && !this.context.on && this.context.bundleDir === bundleDir) {
            this.context.dirtyAt = Date.now() + 1;
            this.context.watchAt = Date.now() + 150;
            cx.notify();
          }
        }
      } catch {
        if (this.bundleWatch === watch) this.bundleWatch = null;
      }
    });
  }

  watchAccessLog(cx) {
    if (checking() || this.accessWatch) return;
    const stateDir = joinPath(home(), ".local/state/concepts");
    const watch = { dir: stateDir };
    this.accessWatch = watch;
    cx.spawn(async cx => {
      try {
        while (this.accessWatch === watch) {
          watch.pending = watchFolder(stateDir);
          const paths = await watch.pending;
          if (paths.length && this.accessWatch === watch) {
            this.refreshAccess(cx, true);
          }
        }
      } catch {
        if (this.accessWatch === watch) this.accessWatch = null;
      }
    });
  }

  refreshAccess(cx, force = false) {
    if (checking() || this.accessLoading) return;
    const on = this.context?.on ?? location().on ?? null;
    const mkey = on ?? "__local__";
    const now = Date.now();
    this.nextAccessPoll = now + (on ? 4000 : (this.accessWatch ? 10000 : 2500));
    const cached = store.access.get(mkey);
    if (!force && cached && now - cached.fetchedAt < (on ? 3500 : 1200)) return;
    this.accessLoading = true;
    cx.spawn(async cx => {
      try {
        let text = null;
        if (!on) {
          text = await readTextFile(joinPath(home(), ".local/state/concepts/access.jsonl"));
          if (text !== null && !this.accessWatch) this.watchAccessLog(cx);
        } else {
          const r = await exec("sh", ["-c", 'p="${CONCEPTS_ACCESS_LOG:-${XDG_STATE_HOME:-$HOME/.local/state}/concepts/access.jsonl}"; [ -f "$p" ] && tail -n 200 "$p" || true'], { on });
          if (r.code === 0) text = r.stdout;
        }
        const events = parseAccessLines(text);
        store.access.set(mkey, { fetchedAt: Date.now(), events });
        store.version++;
        this.lastStoreVersion = store.version;
      } catch {}
      finally {
        this.accessLoading = false;
        cx.notify();
      }
    });
  }

  projectEvents() {
    const dir = this.context?.canonicalDir;
    if (!dir) return [];
    const mkey = this.context?.on ?? "__local__";
    const all = store.access.get(mkey)?.events ?? [];
    const out = [];
    for (let i = all.length - 1; i >= 0; i--) {
      const ev = all[i];
      if (ev.dir === dir && ev.tsMs > store.clearedBefore) out.push(ev);
    }
    return out;
  }

  latestAccessByConcept(events) {
    const map = new Map();
    for (const ev of events) {
      for (const cid of ev.ids ?? []) {
        if (!map.has(cid)) map.set(cid, ev);
      }
    }
    return map;
  }

  async resolveBundle(cwd, on) {
    const { found, isGit, root, prefix, bundleDir } = await findBundle(cwd, on);
    if (!found) return { available: false, root, prefix, isGit, bundleDir, canonicalDir: bundleDir };
    let canonicalDir = bundleDir;
    const real = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && pwd -P', "real", bundleDir], { on }).catch(() => null);
    if (real?.code === 0 && real.stdout.trim()) canonicalDir = real.stdout.trim();
    return { available: true, root, prefix, isGit, bundleDir, canonicalDir };
  }

  resetBundleState() {
    this.concepts = [];
    this.pendingMap = new Map();
    this.dirtyMap = new Map();
    this.searchResults = null;
    this.query = "";
    this.searchInput.set_value("");
    this.closeDetail();
    this.lintIssues = [];
    this.error = null;
    this.note = null;
  }

  refresh(cx, force = false) {
    if (checking()) return;
    const { cwd, on } = location(), next = locKey();
    const visiting = next !== this.context?.key;
    const prev = this.context;
    const prevBundleKey = prev?.bundleKey ?? null;
    const sameRootHint = Boolean(
      visiting && prev?.available && prev.isGit && prev.on === on && prev.root && cwd &&
      (cwd === prev.root || cwd.startsWith(prev.root.endsWith("/") ? prev.root : prev.root + "/"))
    );
    if (visiting) {
      if (sameRootHint) {
        this.context = {
          key: next,
          cwd,
          on,
          root: prev.root,
          isGit: prev.isGit,
          bundleDir: prev.bundleDir,
          canonicalDir: prev.canonicalDir,
          bundleKey: prev.bundleKey,
          available: prev.available,
          dirtyAt: 0,
          pollAt: 0,
          watchAt: 0,
        };
      } else {
        this.cancelBundleWatch();
        this.context = { key: next, cwd, on, dirtyAt: 0, pollAt: 0, watchAt: 0 };
        this.resetBundleState();
      }
      this.loading = false;
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading || this.busy) return;
    context.catchUp = false;
    context.dirtyAt = 0;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    cx.spawn(async cx => {
      try {
        const resolved = await this.resolveBundle(cwd, on);
        if (!this.current(context)) return;
        const nextBundleKey = JSON.stringify([on ?? null, resolved.canonicalDir]);
        const bundleChanged = Boolean(prevBundleKey && prevBundleKey !== nextBundleKey);
        context.root = resolved.root;
        context.isGit = resolved.isGit;
        context.bundleDir = resolved.bundleDir;
        context.canonicalDir = resolved.canonicalDir;
        context.bundleKey = nextBundleKey;
        if (!resolved.available) {
          this.cancelBundleWatch();
          context.available = false;
          this.resetBundleState();
          store.probes.set(context.key, { checkedAt: Date.now(), available: false, isGit: resolved.isGit, root: resolved.root, bundleDir: resolved.bundleDir, canonicalDir: resolved.canonicalDir, pendingCount: 0, pendingIds: [] });
          store.version++;
          this.error = "No OKF concepts/ bundle in this project";
          return;
        }
        if (bundleChanged) {
          this.resetBundleState();
        }
        this.watchBundle(resolved.bundleDir, on, cx);

        // Run list + pending via concepts CLI (-no-log so Herdr never logs its own reads)
        let listRes, pendRes;
        try {
          [listRes, pendRes] = await Promise.all([
            exec("concepts", ["list", "-no-log", "-unverified", "-deprecated", "-json", "-dir", resolved.bundleDir], { cwd: resolved.root, on }),
            exec("concepts", ["pending", "-no-log", "-json", "-dir", resolved.bundleDir], { cwd: resolved.root, on }),
          ]);
        } catch (e) {
          if (!this.current(context)) return;
          this.cancelBundleWatch();
          context.available = false;
          this.resetBundleState();
          store.probes.set(context.key, { checkedAt: Date.now(), available: false, isGit: resolved.isGit, root: resolved.root, bundleDir: resolved.bundleDir, canonicalDir: resolved.canonicalDir, pendingCount: 0, pendingIds: [] });
          store.version++;
          this.error = "concepts CLI not found on PATH";
          return;
        }
        if (!this.current(context)) return;
        if (listRes.code !== 0) throw new Error(listRes.stderr.trim() || "concepts list failed");
        if (pendRes.code !== 0) throw new Error(pendRes.stderr.trim() || "concepts pending failed");

        const items = JSON.parse(listRes.stdout || "[]");
        const pend = JSON.parse(pendRes.stdout || "[]");
        const pMap = new Map();
        for (const p of pend) pMap.set(p.id, p);

        const dirtyMap = new Map();
        if (resolved.isGit) {
          const st = await exec("git", [...READ, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "concepts"], { cwd: resolved.root, on }).catch(() => null);
          if (st?.code === 0) {
            // Porcelain paths are relative to the repository root; keys are relative to the bundle's folder.
            for (const entry of st.stdout.split("\0").filter(Boolean)) {
              const xy = entry.slice(0, 2), path = entry.slice(3);
              const rel = path.startsWith(resolved.prefix) ? path.slice(resolved.prefix.length) : path;
              const kind = xy === "??" || xy.includes("A") ? "A" : xy.includes("D") ? "D" : "M";
              dirtyMap.set(rel, kind);
            }
          }
        }
        if (!this.current(context)) return;

        // Prune pendingCommit entries that are no longer dirty
        const stagedSet = store.pendingCommit.get(context.bundleKey);
        if (stagedSet) {
          for (const p of [...stagedSet]) {
            if (!dirtyMap.has(p)) stagedSet.delete(p);
          }
          if (!stagedSet.size) store.pendingCommit.delete(context.bundleKey);
        }

        context.available = true;
        this.concepts = items;
        this.pendingMap = pMap;
        this.dirtyMap = dirtyMap;
        this.error = null;

        store.probes.set(context.key, {
          checkedAt: Date.now(),
          available: true,
          isGit: resolved.isGit,
          root: resolved.root,
          bundleDir: resolved.bundleDir,
          canonicalDir: resolved.canonicalDir,
          pendingCount: pend.length,
          pendingIds: pend.map(p => p.id),
        });
        store.version++;
        this.lastStoreVersion = store.version;

        if (this.query.trim()) this.runSearch(cx);
        if (this.selected) {
          if (!items.some(c => c.id === this.selected)) this.closeDetail();
          else await this.loadDetail(this.selected, context, false);
        }
      } catch (e) {
        if (this.current(context)) this.error = String(e?.message || e);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
    if (force) this.refreshAccess(cx, true);
  }

  scheduleSearch(cx) {
    const token = ++this.searchSeq || (this.searchSeq = 1);
    if (!this.query.trim()) {
      this.searchResults = null;
      return;
    }
    cx.timer.after(180, cx => {
      if (this.searchSeq !== token) return;
      this.runSearch(cx);
    });
  }

  runSearch(cx) {
    const q = this.query.trim();
    if (!q || !this.context?.available) {
      this.searchResults = null;
      cx.notify();
      return;
    }
    const context = this.context;
    const args = ["search", "-no-log", "-unverified", "-limit", "30", "-json", "-dir", context.bundleDir];
    if (this.showDeprecated) args.push("-deprecated");
    args.push(q);
    cx.spawn(async cx => {
      try {
        const r = await exec("concepts", args, { cwd: context.root, on: context.on });
        if (!this.current(context) || this.query.trim() !== q) return;
        if (r.code === 0) this.searchResults = JSON.parse(r.stdout || "[]");
      } catch {}
      finally { cx.notify(); }
    });
  }

  closeDetail() {
    this.editor?.release();
    this.editor = null;
    this.selected = null;
    this.detail = null;
    this.setLines([]);
  }

  openConcept(conceptId, cx) {
    const context = this.context;
    if (!context?.available) return;
    const item = this.concepts.find(c => c.id === conceptId);
    const repoRel = item ? `concepts/${item.path}` : `concepts/${conceptId}.md`;
    const isDirty = this.dirtyMap.has(repoRel);
    const isPending = this.pendingMap.has(conceptId) || (item && !item.accepted && item.status !== "deprecated");

    this.selected = conceptId;
    this.detail = null;
    this.editor?.release();
    this.editor = null;
    this.setLines([]);
    this.note = null;
    // Smart default view tab & diff baseline
    this.detailTab = (isPending || isDirty) ? "diff" : "read";
    this.diffMode = isDirty ? "working" : isPending ? "verified" : "commit";

    cx.spawn(async cx => {
      await this.loadDetail(conceptId, context, true);
      cx.notify();
    });
    cx.notify();
  }

  async loadDetail(conceptId, context, updateEditor) {
    try {
      const r = await exec("concepts", ["show", "-no-log", "-unverified", "-json", "-dir", context.bundleDir, conceptId], { cwd: context.root, on: context.on });
      if (!this.current(context) || this.selected !== conceptId) return;
      if (r.code !== 0) {
        this.note = r.stderr.trim() || "Could not load concept";
        return;
      }
      const arr = JSON.parse(r.stdout || "[]");
      const doc = arr[0];
      if (!doc) return;
      this.detail = doc;
      if (updateEditor || !this.editor) {
        this.editor?.release();
        const t = theme();
        this.editor = EditorState.new({
          language: "markdown",
          readonly: true,
          value: doc.raw ?? "",
          syntax: {
            heading: t.accent,
            strong: t.foreground,
            emphasis: t.ansi3,
            code: t.ansi2,
            quote: t.muted,
            list: t.ansi4,
            link: t.ansi6,
          },
        });
      }
      await this.loadDiff(doc, context);
    } catch (e) {
      if (this.current(context) && this.selected === conceptId) this.note = String(e?.message || e);
    }
  }

  async loadDiff(doc, context) {
    if (!context.isGit) {
      this.diffLabel = "Not a git repository";
      this.setLines(["Not a git repository — diff unavailable"]);
      return;
    }
    const rel = `concepts/${doc.path}`;
    const git = args => exec("git", [...READ, ...args], { cwd: context.root, on: context.on });
    const rawLines = text => text.replace(/\n$/, "").split("\n");
    const extractHunks = stdout => {
      const all = rawLines(stdout);
      const first = all.findIndex(l => l.startsWith("@@"));
      return first < 0 ? null : all.slice(first);
    };
    const asNewFile = (text, label) => {
      this.diffLabel = label;
      const lines = rawLines(text || "");
      return [`@@ -0,0 +1,${lines.length} @@`, ...lines.slice(0, 1500).map(l => `+${l}`)];
    };

    try {
      let lines = null;
      const dirty = this.dirtyMap.get(rel);
      const hasHead = (await git(["rev-parse", "--verify", "HEAD"])).code === 0;

      if (this.diffMode === "working") {
        if (!dirty) {
          this.diffLabel = "Working tree clean";
          lines = ["No uncommitted changes in working tree"];
        } else if (dirty === "A" || !hasHead) {
          lines = asNewFile(doc.raw ?? "", "New uncommitted concept");
        } else {
          const r = await git(["diff", "HEAD", "--no-ext-diff", "--no-textconv", "--no-color", "--", rel]);
          this.diffLabel = "Working tree vs HEAD";
          lines = extractHunks(r.stdout) ?? ["No text diff in working tree"];
        }
      } else if (this.diffMode === "verified") {
        const events = doc.verified ?? [];
        const humanEvents = events.filter(e => typeof e.by === "string" && e.by.startsWith("human:"));
        const lastVerified = humanEvents[humanEvents.length - 1];
        if (!lastVerified) {
          lines = asNewFile(doc.raw ?? "", "Never verified — full concept");
        } else if (!hasHead) {
          lines = asNewFile(doc.raw ?? "", "No git commits yet");
        } else {
          // Find the latest commit touching this file at or before lastVerified.at (with 60s grace for commit right after verify)
          const untilEpoch = Math.floor(Date.parse(lastVerified.at) / 1000) + 60;
          const baseRes = Number.isFinite(untilEpoch)
            ? await git(["rev-list", "-n", "1", `--before=${untilEpoch}`, "HEAD", "--", rel])
            : { code: 1, stdout: "" };
          const baseCommit = baseRes.code === 0 ? baseRes.stdout.trim() : "";
          if (!baseCommit) {
            lines = asNewFile(doc.raw ?? "", `No commit found at verification (${shortDate(lastVerified.at)})`);
          } else {
            const r = await git(["diff", baseCommit, "--no-ext-diff", "--no-textconv", "--no-color", "--", rel]);
            const shortSha = baseCommit.slice(0, 7);
            this.diffLabel = `Since verified (${shortSha} · ${shortDate(lastVerified.at)})`;
            lines = extractHunks(r.stdout) ?? [`No changes since verified commit ${shortSha}`];
          }
        }
      } else {
        // "commit" — last commit touching this concept
        if (!hasHead) {
          lines = asNewFile(doc.raw ?? "", "No git commits yet");
        } else {
          const logRes = await git(["log", "-n", "1", "--format=%h %s", "--", rel]);
          const summary = logRes.code === 0 ? logRes.stdout.trim() : "";
          if (!summary) {
            lines = asNewFile(doc.raw ?? "", "Not yet committed in git");
          } else {
            const r = await git(["log", "-n", "1", "-p", "--no-ext-diff", "--no-textconv", "--no-color", "--", rel]);
            this.diffLabel = `Commit ${summary}`;
            lines = extractHunks(r.stdout) ?? [`No diff in ${summary}`];
          }
        }
      }

      if (this.current(context) && this.selected === doc.id) {
        this.setLines((lines ?? []).slice(0, 1500).map(l => l.length > 4000 ? l.slice(0, 4000) + "… (truncated)" : l));
      }
    } catch (e) {
      if (this.current(context) && this.selected === doc.id) {
        this.diffLabel = "Diff error";
        this.setLines([`Diff failed: ${e?.message || e}`]);
      }
    }
  }

  setDiffMode(mode, cx) {
    if (this.diffMode === mode) return;
    this.diffMode = mode;
    if (this.detail && this.context) {
      const doc = this.detail, context = this.context;
      cx.spawn(async cx => {
        await this.loadDiff(doc, context);
        cx.notify();
      });
    }
    cx.notify();
  }

  setLines(lines) {
    this.rows = diffRows(lines);
    this.longest = Math.max(0, ...this.rows.map(row => displayColumns(row.text)));
    this.gutterChars = Math.max(4, String(Math.max(0, ...this.rows.map(row => row.number ?? 0))).length);
  }

  approve(ids, cx) {
    if (!ids.length || this.busy || !this.context?.available) return;
    const context = this.context, by = this.reviewer();
    this.busy = true;
    this.note = null;
    this.lintIssues = [];
    cx.spawn(async cx => {
      try {
        const vr = await exec("concepts", ["verify", "-no-log", "-json", "-dir", context.bundleDir, "-by", by, ...ids], { cwd: context.root, on: context.on });
        if (vr.code !== 0) throw new Error((vr.stderr || vr.stdout).trim() || "concepts verify failed");

        const lr = await exec("concepts", ["lint", "-no-log", "-json", "-dir", context.bundleDir], { cwd: context.root, on: context.on }).catch(() => null);
        if (lr && lr.stdout.trim()) {
          try {
            const parsed = JSON.parse(lr.stdout);
            if (Array.isArray(parsed.issues)) this.lintIssues = parsed.issues;
          } catch {}
        }

        // Remember verified files so the optional one-click Commit verified button stages only them.
        if (context.isGit) {
          let set = store.pendingCommit.get(context.bundleKey);
          if (!set) { set = new Set(); store.pendingCommit.set(context.bundleKey, set); }
          for (const cid of ids) {
            const c = this.concepts.find(x => x.id === cid);
            set.add(c ? `concepts/${c.path}` : `concepts/${cid}.md`);
          }
          set.add("concepts/index.md");
        }

        notify({
          title: ids.length === 1 ? `Verified ${ids[0]}` : `Verified ${ids.length} concepts`,
          body: this.lintIssues.length ? `${this.lintIssues.length} lint issue(s) found` : `Accepted by ${by}`,
          level: this.lintIssues.length ? "warning" : "success",
        });
      } catch (e) {
        if (this.current(context)) this.note = `Verify failed: ${e?.message || e}`;
      } finally {
        this.busy = false;
        this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  commitVerified(cx) {
    const context = this.context;
    if (!context?.isGit || this.busy) return;
    const paths = [...(store.pendingCommit.get(context.bundleKey) ?? [])].filter(p => this.dirtyMap.has(p));
    if (!paths.length) return;
    this.busy = true;
    this.note = null;
    cx.spawn(async cx => {
      try {
        // Intent-to-add any untracked files so `git commit --only -- <paths>` commits only them without disturbing unrelated staged files.
        const untracked = paths.filter(p => this.dirtyMap.get(p) === "A");
        if (untracked.length) {
          const addRes = await exec("git", ["add", "--", ...untracked], { cwd: context.root, on: context.on });
          if (addRes.code !== 0) throw new Error((addRes.stderr || addRes.stdout).trim());
        }
        const conceptIds = paths.filter(p => p !== "concepts/index.md").map(p => p.replace(/^concepts\//, "").replace(/\.md$/, ""));
        const msg = conceptIds.length === 1
          ? `Verify concept: ${conceptIds[0]}`
          : `Verify ${conceptIds.length} concepts`;
        const cRes = await exec("git", ["commit", "--only", "-m", msg, "--", ...paths], { cwd: context.root, on: context.on });
        if (cRes.code !== 0) throw new Error((cRes.stderr || cRes.stdout).trim());
        store.pendingCommit.delete(context.bundleKey);
        notify({ title: msg, body: "Committed verification to git", level: "success" });
      } catch (e) {
        if (this.current(context)) this.note = `Commit failed: ${e?.message || e}`;
      } finally {
        this.busy = false;
        this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  gutter(size) { return Math.ceil(this.gutterChars * charWidth(size)) + 2; }

  diffRow({ kind, number, text }, t, size) {
    const height = rowHeight(size);
    if (kind === "@") return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(text);
    return h_flex().w_full().h(height).flex_none().gap(10)
      .when(kind === "+", e => e.bg(t.ansi2 + "18"))
      .when(kind === "-", e => e.bg(t.ansi1 + "18"))
      .child(div().w(this.gutter(size)).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  badge(label, color, bg) {
    return div().px(5).py(1).rounded(4).text_size(10).flex_none().text_color(color).when(Boolean(bg), e => e.bg(bg)).child(label);
  }

  renderConceptRow(c, t, accessMap, isPending) {
    const repoRel = `concepts/${c.path}`;
    const dirty = this.dirtyMap.get(repoRel);
    const ev = accessMap.get(c.id);
    const isRecent = ev && (Date.now() - ev.tsMs < RECENT_MS);
    const pInfo = this.pendingMap.get(c.id);
    const subtitle = isPending && pInfo?.reason
      ? `${c.id} · ${pInfo.reason}`
      : (c.description || c.id);

    return h_flex().id(`concept-row-${c.id}`).px(8).py(6).gap(8).items_start().rounded(7).cursor_pointer()
      .when(isRecent, e => e.bg(t.accent + "10"))
      .hover(s => s.bg(t.hover))
      .on_click((_e, cx) => this.openConcept(c.id, cx))
      .child(div().mt(5).size(7).rounded_full().flex_none()
        .bg(c.status === "deprecated" ? t.dim : isPending ? t.blocked : t.done))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().min_w(0)
          .child(div().flex_1().min_w(0).truncate().font_medium().text_size(12.5).text_color(c.status === "deprecated" ? t.muted : t.foreground).child(c.title || c.id))
          .when(Boolean(dirty), e => e.child(div().text_size(10.5).flex_none().text_color(dirty === "A" ? t.ansi2 : dirty === "D" ? t.ansi1 : t.blocked).child(dirty)))
          .when(Boolean(c.type), e => e.child(div().px(4).py(0.5).rounded(4).border_1().border_color(t.border).text_size(9.5).flex_none().text_color(t.dim).child(c.type))))
        .child(div().text_size(11).text_color(t.dim).truncate().child(subtitle))
        .when(Boolean(ev), e => {
          const ag = resolveAgentLabel(ev.terminal, this.context?.on);
          const verb = ev.cmd === "search" ? "hit" : "read";
          return e.child(h_flex().gap(5).items_center().mt(1)
            .child(div().size(5).rounded_full().bg(isRecent ? t.working : t.dim))
            .child(div().text_size(10.5).text_color(isRecent ? t.accent : t.dim).truncate()
              .child(`${verb} ${relativeTime(ev.tsMs)}${ag ? ` · ${ag.label}` : ""}`)));
        }))
      .when(isPending && c.status !== "deprecated", e => e.child(
        div().id(`quick-approve-${c.id}`).mt(1).px(7).py(2).rounded(5).flex_none()
          .bg(t.raised).border_1().border_color(t.border)
          .text_size(10.5).text_color(t.foreground).cursor_pointer()
          .hover(s => s.bg(t.solid).text_color(t.solid_foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.approve([c.id], cx); })
          .child("Approve")));
  }

  renderActivityStrip(events, t) {
    if (!events.length) return null;
    const shown = events.slice(0, 5);
    const hasRecent = Date.now() - events[0].tsMs < RECENT_MS;
    return v_flex().flex_none().border_b(1).border_color(t.border).bg(t.chrome + "55")
      .child(h_flex().h(28).px(10).gap(6).items_center()
        .child(h_flex().id("toggle-activity").flex_1().min_w(0).gap(6).items_center().cursor_pointer()
          .on_click((_e, cx) => { this.activityOpen = !this.activityOpen; cx.notify(); })
          .child(div().size(6).rounded_full().flex_none().bg(hasRecent ? t.working : t.dim))
          .child(div().text_size(11).font_medium().text_color(t.muted).child(`Agent activity (${events.length})`))
          .child(div().text_size(10).text_color(t.dim).child(this.activityOpen ? "▾" : "▸")))
        .child(div().id("clear-activity").px(5).py(1).rounded(4).text_size(10.5).text_color(t.dim).cursor_pointer()
          .hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { store.clearedBefore = Date.now(); store.version++; this.lastStoreVersion = store.version; cx.notify(); })
          .child("Clear")))
      .when(this.activityOpen, el => el.child(v_flex().px(8).pb(6).gap(3).children(shown.map((ev, i) => {
        const ag = resolveAgentLabel(ev.terminal, this.context?.on);
        const firstId = ev.ids?.[0];
        const summary = ev.cmd === "search"
          ? `search "${ev.query}" (${(ev.ids ?? []).length})`
          : (ev.ids ?? []).join(", ");
        return h_flex().id(`act-${i}-${ev.tsMs}`).px(6).py(3).gap(6).items_center().rounded(5)
          .when(Boolean(firstId), e => e.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => this.openConcept(firstId, cx)))
          .child(div().px(4).py(0.5).rounded(3).text_size(9.5).flex_none()
            .bg(ev.cmd === "show" ? t.accent + "22" : t.raised)
            .text_color(ev.cmd === "show" ? t.accent : t.muted)
            .child(ev.cmd))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.foreground).child(summary || "(none)"))
          .when(Boolean(ag), e => e.child(
            div().id(`act-ag-${i}`).px(4).py(0.5).rounded(3).bg(t.raised).text_size(9.5).flex_none().text_color(t.muted)
              .when(Boolean(ag.address), b => b.cursor_pointer().hover(s => s.bg(t.selected).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => { cx.stop_propagation(); run("pane.focus", { terminal: ag.address }); }))
              .child(ag.label)))
          .child(div().text_size(10).flex_none().text_color(t.dim).child(relativeTime(ev.tsMs)));
      }))));
  }

  renderDetail(t, events, bare) {
    const doc = this.detail;
    const item = this.concepts.find(c => c.id === this.selected) ?? doc;
    const isPending = item && !item.accepted && item.status !== "deprecated";
    const size = settings().font_size;
    const accessEv = events.find(ev => (ev.ids ?? []).includes(this.selected));
    const tabBtn = (id, label) => {
      const on = this.detailTab === id;
      return div().id(`detail-tab-${id}`).px(8).py(3).rounded(6).text_size(11.5).cursor_pointer()
        .when(on, e => e.bg(t.selected).text_color(t.foreground).font_medium())
        .when(!on, e => e.text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => { this.detailTab = id; cx.notify(); })
        .child(label);
    };
    const diffBtn = (id, label) => {
      const on = this.diffMode === id;
      return div().id(`diff-mode-${id}`).px(6).py(2).rounded(5).text_size(10.5).cursor_pointer()
        .when(on, e => e.bg(t.selected).text_color(t.foreground).font_medium())
        .when(!on, e => e.text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => this.setDiffMode(id, cx))
        .child(label);
    };

    const lastVer = (doc?.verified ?? []).filter(v => v.by?.startsWith("human:")).slice(-1)[0];
    const provLine = lastVer
      ? `Verified by ${lastVer.by} · ${shortDate(lastVer.at)}`
      : doc?.generated?.by
        ? `Generated by ${doc.generated.by} · ${shortDate(doc.generated.at)}`
        : "Not yet reviewed";

    return v_flex().size_full().min_h(0)
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(12).gap(8).items_center()
        .when(!bare, e => e.border_b(1).border_color(t.border))
        .child(div().id("concepts-back").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.closeDetail(); cx.notify(); }).child("←"))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_size(12.5).child(item?.title || this.selected))
        .when(Boolean(isPending), e => e.child(
          div().id("detail-approve").px(9).py(3).rounded(6).flex_none()
            .bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground)
            .text_size(11.5).font_medium().when(!this.busy, b => b.cursor_pointer())
            .on_click((_e, cx) => this.approve([this.selected], cx))
            .child(this.busy ? "Verifying…" : "Approve"))))
      .child(v_flex().flex_none().px(12).py(8).gap(4).border_b(1).border_color(t.border)
        .child(h_flex().gap(6).items_center().flex_wrap()
          .child(this.badge(
            item?.status === "deprecated" ? "Deprecated" : isPending ? "Pending" : "Verified",
            item?.status === "deprecated" ? t.dim : isPending ? t.blocked : t.done,
            (item?.status === "deprecated" ? t.raised : isPending ? t.blocked + "20" : t.done + "20")))
          .when(Boolean(item?.type), e => e.child(this.badge(item.type, t.muted, t.raised)))
          .child(div().text_size(10.5).text_color(t.dim).truncate().child(this.selected)))
        .child(div().text_size(11).text_color(t.muted).truncate().child(provLine))
        .when(Boolean(accessEv), e => {
          const ag = resolveAgentLabel(accessEv.terminal, this.context?.on);
          return e.child(div().text_size(10.5).text_color(t.accent).truncate()
            .child(`Last ${accessEv.cmd === "search" ? "matched" : "read"} ${relativeTime(accessEv.tsMs)}${ag ? ` by ${ag.label}` : ""}`));
        })
        .when(Boolean(item?.tags?.length), e => e.child(
          h_flex().gap(4).flex_wrap().mt(1).children(item.tags.slice(0, 8).map(tag =>
            div().px(5).py(0.5).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.dim).child(tag))))))
      .child(h_flex().flex_none().px(10).py(6).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tabBtn("read", "Read"))
        .child(tabBtn("diff", "Diff"))
        .child(tabBtn("source", "Source"))
        .child(div().flex_1())
        .when(this.detailTab === "diff", e => e.child(h_flex().gap(2)
          .child(diffBtn("working", "Working"))
          .child(diffBtn("verified", "Verified"))
          .child(diffBtn("commit", "Commit")))))
      .when(this.detailTab === "diff" && Boolean(this.diffLabel), e => e.child(
        div().flex_none().px(12).py(4).border_b(1).border_color(t.border).bg(t.chrome + "40").text_size(10.5).text_color(t.dim).truncate().child(this.diffLabel)))
      .when(Boolean(this.note), e => e.child(div().flex_none().px(12).py(6).text_size(11).text_color(t.ansi1).child(this.note)))
      .when(this.detailTab === "read", el => el.child(
        div().flex_1().min_h(0).relative()
          .child(v_flex().id("concepts-md-scroll").absolute().inset_0().overflow_y_scroll().p(12)
            .child(doc
              ? TextView.markdown(`concept-md-${doc.id}`, (doc.body ?? "").trim() || "_Empty concept body._")
                  .selectable(true).raw_html(false)
                  .on_link_click((url, cx) => {
                    const target = resolveConceptLink(doc.id, url);
                    if (target && this.concepts.some(c => c.id === target)) {
                      this.openConcept(target, cx);
                    } else if (/^https?:\/\//i.test(url)) {
                      const opener = window()?.platform === "macos" ? "open" : "xdg-open";
                      exec(opener, [url]).catch(() => {});
                    }
                  })
              : div().text_color(t.dim).child("Loading concept…")))
          .child(Scrollbar.vertical("concepts-md-scroll").absolute().inset_0())))
      .when(this.detailTab === "diff", el => el.child(
        div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
          .child(div().id("concepts-diff-x").size_full().overflow_x_scrollbar()
            .child(div().w_full().min_w(Math.max(300, this.longest * charWidth(size) + this.gutter(size) + 20)).h_full()
              .child(v_virtual_list("concepts-diff", this.rows.length, rowHeight(size), i => String(i),
                range => this.rows.slice(range.start, range.end).map(row => this.diffRow(row, t, size))).size_full())))
          .child(Scrollbar.vertical("concepts-diff").viewport_from_layout().absolute().inset_0())))
      .when(this.detailTab === "source", el => el.child(
        this.editor
          ? Editor.new(this.editor).font_family(settings().font_family ?? "JetBrains Mono").text_size(size).flex_1().min_h(0)
          : div().p(12).text_color(t.dim).child("Loading source…")));
  }

  renderList(t, events, bare) {
    const accessMap = this.latestAccessByConcept(events);
    const searching = Boolean(this.query.trim());
    const source = searching ? (this.searchResults ?? []) : this.concepts;
    const pending = [];
    const verified = [];
    const deprecated = [];
    for (const c of source) {
      if (c.status === "deprecated") {
        if (this.showDeprecated) deprecated.push(c);
      } else if (!c.accepted) {
        pending.push(c);
      } else {
        verified.push(c);
      }
    }
    const deprecatedTotal = this.concepts.filter(c => c.status === "deprecated").length;
    const readyToCommit = this.context?.isGit
      ? [...(store.pendingCommit.get(this.context.bundleKey) ?? [])].filter(p => this.dirtyMap.has(p))
      : [];
    const commitConceptCount = readyToCommit.filter(p => p !== "concepts/index.md").length;

    const root = this.context?.root;
    const projectLeaf = root ? root.replace(/\/+$/, "").split("/").filter(Boolean).pop() : null;
    const activeSpace = spaces().find(s => s.active);
    const headerTitle = (projectLeaf && projectLeaf !== activeSpace?.name)
      ? `Concepts · ${projectLeaf}`
      : "Concepts";

    return v_flex().size_full().min_h(0)
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, e => e.text_size(12.5))
        .when(!bare, e => e.border_b(1).border_color(t.border))
        .child((bare ? div().font_medium() : div().font_semibold()).id("concepts-header-title").min_w(0).truncate()
          .when(Boolean(root), e => e.tooltip(root))
          .child(headerTitle))
        .when(this.concepts.length > 0, e => e.child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).flex_none().text_color(t.muted).child(String(this.concepts.filter(c => c.status !== "deprecated").length))))
        .when(pending.length > 0 && !searching, e => e.child(this.badge(`${pending.length} pending`, t.blocked, t.blocked + "20")))
        .child(div().flex_1())
        .when(deprecatedTotal > 0, e => e.child(
          div().id("toggle-deprecated").px(6).py(2).rounded(5).flex_none().text_size(10.5).cursor_pointer()
            .when(this.showDeprecated, b => b.bg(t.selected).text_color(t.foreground))
            .when(!this.showDeprecated, b => b.text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)))
            .on_click((_e, cx) => { this.showDeprecated = !this.showDeprecated; if (searching) this.runSearch(cx); cx.notify(); })
            .child(`Deprecated (${deprecatedTotal})`)))
        .child(div().id("refresh-concepts").size(22).flex_none().flex().items_center().justify_center().rounded(5).cursor_pointer()
          .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Refresh")
          .on_click((_e, cx) => { this.refresh(cx, true); cx.notify(); }).child("↻")))
      .child(h_flex().flex_none().px(10).pb(8).pt(2).gap(6).items_center().border_b(1).border_color(t.border)
        .child(h_flex().id("concepts-search-box").flex_1().min_w(0).h(28).px(8).gap(6).items_center().rounded(7)
          .border_1().border_color(this.typing ? t.accent : t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.searchInput).flex_1().min_w(0).h_full().text_size(12).text_color(t.foreground))
          .when(searching, e => e.child(div().id("clear-search").text_size(12).text_color(t.dim).cursor_pointer()
            .hover(s => s.text_color(t.foreground))
            .on_click((_e, cx) => { this.query = ""; this.searchResults = null; this.searchInput.set_value(""); cx.notify(); })
            .child("×")))))
      .when(events.length > 0, e => e.child(this.renderActivityStrip(events, t)))
      .when(this.lintIssues.length > 0, e => e.child(
        v_flex().flex_none().px(10).py(6).gap(3).border_b(1).border_color(t.border).bg(t.ansi1 + "14")
          .child(h_flex().items_center().justify_between()
            .child(div().text_size(11).font_medium().text_color(t.ansi1).child(`Lint issues (${this.lintIssues.length})`))
            .child(div().id("dismiss-lint").text_size(11).text_color(t.dim).cursor_pointer().on_click((_e, cx) => { this.lintIssues = []; cx.notify(); }).child("×")))
          .children(this.lintIssues.slice(0, 6).map(msg => div().text_size(10.5).text_color(t.foreground).child(msg)))))
      .when(Boolean(this.note), e => e.child(div().flex_none().px(10).py(5).text_size(11).text_color(t.ansi1).child(this.note)))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("concepts-list").absolute().inset_0().overflow_y_scroll().p(6).gap(2)
          .when(Boolean(this.error), e => e.child(div().p(10).text_size(12).text_color(t.dim).child(this.error)))
          .when(!this.error && this.loading && !this.concepts.length, e => e.child(div().p(10).text_size(12).text_color(t.dim).child("Loading concepts…")))
          .when(!this.error && !this.loading && !pending.length && !verified.length && !deprecated.length, e => e.child(
            div().p(10).text_size(12).text_color(t.dim).child(searching ? `No concepts match "${this.query.trim()}"` : "No concepts in bundle")))
          .when(pending.length > 0, e => e.child(
            v_flex().gap(2).mb(6)
              .child(h_flex().h(26).px(8).items_center().justify_between()
                .child(div().text_size(10.5).font_semibold().text_color(t.blocked).child(`PENDING REVIEW (${pending.length})`))
                .when(!searching && pending.length > 0, h => h.child(
                  div().id("approve-all-pending").px(7).py(2).rounded(5)
                    .bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground)
                    .text_size(10.5).font_medium().when(!this.busy, b => b.cursor_pointer())
                    .on_click((_e, cx) => this.approve(pending.map(p => p.id), cx))
                    .child(this.busy ? "Verifying…" : "Approve all"))))
              .children(pending.map(c => this.renderConceptRow(c, t, accessMap, true)))))
          .when(verified.length > 0, e => e.child(
            v_flex().gap(2).mb(6)
              .child(div().h(24).px(8).flex().items_center().text_size(10.5).font_semibold().text_color(t.dim).child(searching ? `MATCHES (${verified.length})` : `VERIFIED (${verified.length})`))
              .children(verified.map(c => this.renderConceptRow(c, t, accessMap, false)))))
          .when(deprecated.length > 0, e => e.child(
            v_flex().gap(2)
              .child(div().h(24).px(8).flex().items_center().text_size(10.5).font_semibold().text_color(t.dim).child(`DEPRECATED (${deprecated.length})`))
              .children(deprecated.map(c => this.renderConceptRow(c, t, accessMap, false))))))
        .child(Scrollbar.vertical("concepts-list").absolute().inset_0()))
      .when(readyToCommit.length > 0, e => e.child(
        h_flex().flex_none().p(10).gap(8).items_center().border_t(1).border_color(t.border)
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted)
            .child(commitConceptCount > 0 ? `${commitConceptCount} verified ready to commit` : "Verification index ready to commit"))
          .child(div().id("commit-verified").h(28).px(12).flex().items_center().rounded(7)
            .bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground)
            .text_size(11.5).font_medium().when(!this.busy, b => b.cursor_pointer())
            .on_click((_e, cx) => this.commitVerified(cx))
            .child(this.busy ? "Committing…" : "Commit verified"))));
  }

  render(cx) {
    if (!checking()) {
      if (locKey() !== this.context?.key) {
        this.refresh(cx, true);
        this.refreshAccess(cx, true);
      }
    }
    const t = theme();
    const bare = props()?.bare === true;
    const events = this.projectEvents();
    return v_flex().id("concepts-panel").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, e => e.rounded(10).bg(t.background).border_1().border_color(t.border))
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); }
          else if (this.selected) { this.closeDetail(); cx.stop_propagation(); cx.notify(); }
        }
      })
      .child(this.selected ? this.renderDetail(t, events, bare) : this.renderList(t, events, bare));
  }
}
