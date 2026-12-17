import { View, div, svg, image } from "gpui-kit";
import { Button, h_flex, Scrollbar, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, checking, run, openOverlay, theme, window, shared, setShared, layout, settings, exec, readTextFile, watchFolder, home } from "herdr";
import { SIDEBAR, DEFAULT_SIDEBAR_WIDTH, expanded, findNode, railWidth, sidebarMode, sidebarWidthKey, resizeSidebar, rememberWidth, toggleSidebar, hideSidebar, showSidebar } from "./sidebar.js";

// Shared VM state with mods/concepts/main.js.
const STORE_KEY = Symbol.for("herdr.concepts.v1");
const store = globalThis[STORE_KEY] ??= {
  probes: new Map(),
  access: new Map(),
  clearedBefore: 0,
  pendingCommit: new Map(),
  version: 0,
};

const RECENT_MS = 10 * 60 * 1000;
const joinPath = (a, b) => `${a.replace(/\/+$/, "")}/${b.replace(/^\/+/, "")}`;

// The nearest concepts/index.md from cwd up to the git repository root, so a project folder
// inside a larger repository keeps its own bundle. Outside git, only cwd is checked.
// Same as findBundle in mods/concepts/main.js; keep the two in step.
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

function activeLocation() {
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
  return { cwd, on };
}

const locKey = () => {
  const { cwd, on } = activeLocation();
  return JSON.stringify([on ?? null, cwd ?? ""]);
};

function lookupProbe(on, cwd) {
  const key = JSON.stringify([on ?? null, cwd ?? ""]);
  const exact = store.probes.get(key);
  if (exact) return exact;
  if (!cwd) return null;
  // While probing a subdirectory of a folder already known to hold a bundle, reuse its probe to avoid UI flicker.
  let best = null;
  for (const [k, probe] of store.probes) {
    if (!probe?.available || !probe.isGit || !probe.root) continue;
    let probeOn = null;
    try { probeOn = JSON.parse(k)[0] ?? null; } catch { continue; }
    if (probeOn !== (on ?? null)) continue;
    const prefix = probe.root.endsWith("/") ? probe.root : probe.root + "/";
    if (cwd === probe.root || cwd.startsWith(prefix)) {
      if (!best || probe.root.length > best.root.length) best = probe;
    }
  }
  return best;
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

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();
const TAB_HEIGHT = 35;

function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

function inkOn(hex) {
  const lin = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff";
}

function mix(background, foreground, weight) {
  return "#" + [1, 3, 5].map(i => {
    const base = parseInt(background.slice(i, i + 2), 16);
    const ink = parseInt(foreground.slice(i, i + 2), 16);
    return Math.round(base + (ink - base) * weight).toString(16).padStart(2, "0");
  }).join("");
}

function shownPanel(panel, body) {
  return panel && !panel.hidden ? body?.active ?? null : null;
}

function savedPanels() {
  try {
    const panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (panels && typeof panels === "object" && !Array.isArray(panels)) return panels;
  } catch {}
  return {};
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.probeKey = null;
    this.probing = false;
    this.lastStoreVersion = store.version;
    if (checking()) return;
    this.probeConcepts(cx, true);
    this.pollAccess(cx, true);
    this.watchAccessLog(cx);
    cx.timer.every(1500, cx => this.tickConcepts(cx));
  }

  tickConcepts(cx) {
    if (checking()) return;
    if (this.lastStoreVersion !== store.version) {
      this.lastStoreVersion = store.version;
      cx.notify();
    }
    if (window()?.active === false) return;
    const key = locKey();
    const cached = store.probes.get(key);
    const now = Date.now();
    if (!this.probing && (!cached || now - cached.checkedAt >= 12000 || this.probeDirty)) {
      this.probeDirty = false;
      this.probeConcepts(cx, false);
    }
    if (!this.accessPolling && now >= (this.nextAccessAt ?? 0)) {
      this.pollAccess(cx, false);
    }
  }

  watchBundle(bundleDir, on, cx) {
    if (checking() || on || this.bundleWatch?.dir === bundleDir) return;
    this.bundleWatch?.pending?.cancel();
    const watch = { dir: bundleDir };
    this.bundleWatch = watch;
    cx.spawn(async cx => {
      try {
        while (this.bundleWatch === watch) {
          watch.pending = watchFolder(bundleDir);
          const paths = await watch.pending;
          if (paths.length && this.bundleWatch === watch) {
            this.probeDirty = true;
            this.probeConcepts(cx, true);
          }
        }
      } catch {
        if (this.bundleWatch === watch) this.bundleWatch = null;
      }
    });
  }

  watchAccessLog(cx) {
    if (checking() || this.accessWatch) return;
    const dir = joinPath(home(), ".local/state/concepts");
    const watch = { dir };
    this.accessWatch = watch;
    cx.spawn(async cx => {
      try {
        while (this.accessWatch === watch) {
          watch.pending = watchFolder(dir);
          const paths = await watch.pending;
          if (paths.length && this.accessWatch === watch) {
            this.pollAccess(cx, true);
          }
        }
      } catch {
        if (this.accessWatch === watch) this.accessWatch = null;
      }
    });
  }

  pollAccess(cx, force = false) {
    if (checking() || this.accessPolling) return;
    const { on } = activeLocation();
    const mkey = on ?? "__local__";
    const now = Date.now();
    this.nextAccessAt = now + (on ? 5000 : (this.accessWatch ? 12000 : 3000));
    const cached = store.access.get(mkey);
    if (!force && cached && now - cached.fetchedAt < (on ? 4500 : 1500)) return;
    this.accessPolling = true;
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
        store.access.set(mkey, { fetchedAt: Date.now(), events: parseAccessLines(text) });
        store.version++;
        this.lastStoreVersion = store.version;
      } catch {}
      finally {
        this.accessPolling = false;
        cx.notify();
      }
    });
  }

  probeConcepts(cx, force = false) {
    if (checking() || this.probing) return;
    const { cwd, on } = activeLocation();
    const key = locKey();
    this.probeKey = key;
    if (!cwd) {
      store.probes.set(key, { checkedAt: Date.now(), available: false, pendingCount: 0, pendingIds: [] });
      return;
    }
    const cached = store.probes.get(key);
    if (!force && cached && Date.now() - cached.checkedAt < 8000) return;
    this.probing = true;
    cx.spawn(async cx => {
      try {
        const { found, isGit, root, bundleDir } = await findBundle(cwd, on);
        if (!found) {
          store.probes.set(key, { checkedAt: Date.now(), available: false, isGit, root, bundleDir, canonicalDir: bundleDir, pendingCount: 0, pendingIds: [] });
          store.version++;
          this.lastStoreVersion = store.version;
          return;
        }
        let canonicalDir = bundleDir;
        const real = await exec("sh", ["-c", 'cd "$1" 2>/dev/null && pwd -P', "real", bundleDir], { on }).catch(() => null);
        if (real?.code === 0 && real.stdout.trim()) canonicalDir = real.stdout.trim();
        const pendRes = await exec("concepts", ["pending", "-no-log", "-json", "-dir", bundleDir], { cwd: root, on }).catch(() => null);
        if (!pendRes || pendRes.code !== 0) {
          store.probes.set(key, { checkedAt: Date.now(), available: false, isGit, root, bundleDir, canonicalDir, pendingCount: 0, pendingIds: [] });
          store.version++;
          this.lastStoreVersion = store.version;
          return;
        }
        const pend = JSON.parse(pendRes.stdout || "[]");
        if (locKey() === key) this.watchBundle(bundleDir, on, cx);
        store.probes.set(key, {
          checkedAt: Date.now(),
          available: true,
          isGit,
          root,
          bundleDir,
          canonicalDir,
          pendingCount: pend.length,
          pendingIds: pend.map(p => p.id),
        });
        store.version++;
        this.lastStoreVersion = store.version;
      } catch {
        store.probes.set(key, { checkedAt: Date.now(), available: false, pendingCount: 0, pendingIds: [] });
      } finally {
        this.probing = false;
        cx.notify();
      }
    });
  }

  hasRecentAccess(probe, on) {
    if (!probe?.available || !probe.canonicalDir) return false;
    const events = store.access.get(on ?? "__local__")?.events ?? [];
    const cutoff = Math.max(store.clearedBefore, Date.now() - RECENT_MS);
    for (let i = events.length - 1; i >= 0; i--) {
      const ev = events[i];
      if (ev.tsMs <= cutoff) break;
      if (ev.dir === probe.canonicalDir) return true;
    }
    return false;
  }

  savePanel(space, value) {
    const panels = savedPanels();
    if (checking() || panels[space] === value) return;
    localStorage.setItem("panels", JSON.stringify({ ...panels, [space]: value }));
  }

  showPanel(value, cx) {
    const pending = { want: value };
    this.pending = pending;
    cx.timer.after(1000, cx => {
      if (this.pending !== pending) return;
      this.pending = null;
      cx.notify();
    });
    if (value) {
      run("layout.select", { stack: "panel-body", child: value });
      run("layout.show", { id: "panel" });
    } else {
      run("layout.hide", { id: "panel" });
    }
  }

  choosePanel(space, value, cx) {
    if (space) this.savePanel(space.id, value);
    this.showPanel(value, cx);
  }

  syncSidebar(sidebar) {
    const previous = this.sidebarMode;
    const mode = this.sidebarMode = sidebarMode();
    if (!sidebar) return;

    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    if (mode === "hide" && !expanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) hideSidebar();
      const remembered = shared(sidebarWidthKey());
      resizeSidebar(expanded(remembered) ? remembered : DEFAULT_SIDEBAR_WIDTH);
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (expanded(width)) setShared(sidebarWidthKey(), width);
      resizeSidebar(railWidth());
      showSidebar();
    }
  }

  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  syncPanel(space, panel, body, enabled, conceptsProbe, cx) {
    if (!space || !panel) return;
    const now = shownPanel(panel, body);
    const stored = savedPanels()[space.id];
    if (space.id !== this.space) {
      const switching = this.space !== undefined;
      this.space = space.id;
      this.pending = null;
      const want = enabled.includes(stored)
        ? stored
        : (stored === "concepts" && conceptsProbe === null ? "concepts" : null);
      if (switching && want !== now) {
        this.showPanel(want, cx);
        return;
      }
    }
    // Auto-hide Concepts panel once probe confirms this space lacks concepts/ or concepts CLI.
    if (now === "concepts" && conceptsProbe && conceptsProbe.available === false && !this.pending) {
      this.showPanel(null, cx);
      return;
    }
    if (this.pending && this.pending.want !== now) return;
    this.pending = null;
    if (now !== null || typeof stored !== "string" || enabled.includes(stored)) {
      this.savePanel(space.id, now);
    }
  }

  render(cx) {
    const { cwd, on } = activeLocation();
    const key = JSON.stringify([on ?? null, cwd ?? ""]);
    if (!checking() && key !== this.probeKey) {
      this.probeConcepts(cx, true);
      this.pollAccess(cx, false);
    }
    const conceptsProbe = lookupProbe(on, cwd);
    const conceptsAvailable = Boolean(conceptsProbe?.available);
    const pendingCount = conceptsProbe?.pendingCount ?? 0;
    const recentAccess = this.hasRecentAccess(conceptsProbe, on);

    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    const allPanes = panes();
    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
    rememberWidth(root, sidebar);
    this.syncSidebar(sidebar);
    const leftMargin = findNode(root, "sheet-left-margin");
    if (leftMargin && Boolean(leftMargin.hidden) === Boolean(sidebar?.hidden))
      run(sidebar?.hidden ? "layout.show" : "layout.hide", { id: "sheet-left-margin" });
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(0, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 0;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const baseEnabled = shared("workspace.panels") ?? ["files", "changes"];
    const enabled = conceptsAvailable ? [...baseEnabled, "concepts"] : baseEnabled;
    const windows = w?.platform === "windows";
    const rowWidth = (this.rowWidth ?? Infinity) / settings().zoom;
    const captions = w?.buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0;
    const restore = sidebar?.hidden ? 28 : 0;
    const compact = rowWidth - Math.max(11, lightsPadding) - 12 - captions - restore - 28 < 90;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const captionWidth = w?.buttons && compact ? 3 * 20 + 2 * 4 : captions;
    const tabRoom = rowWidth - left - right - restore - captionWidth - 28;
    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0) + (conceptsAvailable ? (pendingCount > 0 ? 114 : 96) : 0);
    const iconWidths = (enabled.filter(p => p === "files" || p === "changes").length + (conceptsAvailable ? 1 : 0)) * 32;
    const panelLabels = tabRoom >= 110 + panelWidths;
    const panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    const narrowTab = tabWidth < 145;

    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size).flex_none().flex().items_center().justify_center()
      .rounded(round ? size / 2 : 6).when(round, el => el.bg(t.raised)).text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
      .accessibility_label(label).tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    const onSheet = allPanes.filter(p => p.tab === selected);
    const sheetColor = (onSheet.find(p => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null))?.program_background ?? null;
    const sheetInk = sheetColor && inkOn(sheetColor);
    const closeInk = sheetColor && mix(sheetColor, sheetInk, 0.78);
    const foot = side => svg(`mods/concepts-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetColor ?? t.background);
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id && p.program?.agent) ?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const programSheet = c.active && sheetColor;
      const ink = c.active ? sheetInk ?? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tab = h_flex().id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(sheetColor ?? t.background).font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 18))).tooltip(name)))
        .when(!programSheet, el => el.hover(s => s.bg(t.hover)))
        .text_color(ink)
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = c.id; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from && from !== c.id && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && Boolean(c.zoomed), el => el.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(t.accent)))
        .when(!squeeze && c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`).flex_none().text_color(closeInk ?? t.dim).hover(s => s.text_color(ink))
          .accessibility_label("Close tab").tooltip("Close tab")
          .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
      return h_flex().id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .when(c.active && !compact, el => el.px(9))
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .child(tab)
        .when(c.active && !compact, el => el.child(foot("left").left(0)))
        .when(c.active && !compact, el => el.child(foot("right").right(0)));
    };
    const panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    this.syncPanel(space, panel, body, enabled, conceptsProbe, cx);
    const panelButton = (id, label, icon, extra = null) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).relative().h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(label).when(!panelLabels, el => el.tooltip(label))
        .text_size(12.5).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(space, on ? null : id, cx))
        .child(svg(icon).size(14))
        .when(panelLabels, el => el.child(label))
        .when(Boolean(extra), el => el.child(extra));
    };
    const conceptsExtras = (pendingCount > 0 || recentAccess)
      ? h_flex().gap(4).items_center().flex_none()
          .when(pendingCount > 0, el => el.child(div().px(4).py(0.5).rounded(4).bg(t.blocked + "28").text_size(10).font_semibold().text_color(t.blocked).child(String(pendingCount))))
          .when(recentAccess, el => el.child(div().size(6).rounded_full().bg(t.working).loop("opacity", { from: 0.4, to: 1, period: 1400 })))
      : null;

    const windowIcon = name => svg(`mods/tabs/win-${name}.svg`).size(windows && !compact ? 16 : 14);
    const captionSize = compact ? 20 : windows ? 28 : 22;
    return h_flex().id("sheet-tab-row").relative().size_full().min_w(0).pl(left).pr(right)
      .on_size_change(({ width }, cx) => {
        if (width === this.rowWidth) return;
        this.rowWidth = width;
        cx.notify();
      })
      .on_window_mouse_move(e => { if (e.pressed_button !== "left") this.pressed = null; })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .when(Boolean(sidebar?.hidden), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
          .text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground)).focus(s => s.bg(t.selected))
          .accessibility_label("Show sidebar").tooltip("Show sidebar").on_mouse_down("left", stop)
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map(item)))
        .when(shown.length > 0, el => el.child(Scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9))))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(div().flex_1())
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .when(panelIcons && conceptsAvailable, el => el.child(panelButton("concepts", "Concepts", "mods/concepts/concepts.svg", conceptsExtras)))
        .when(panelIcons && baseEnabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
        .when(panelIcons && baseEnabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
        .when(w?.buttons, el => el.child(h_flex().ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none()
          .child(button("minimize", windowIcon("min"), "Minimize", () => run("window.minimize"), !windows, captionSize))
          .child(button("maximize", windowIcon(w.maximized ? "restore" : "max"), w.maximized ? "Restore" : "Maximize", () => run("window.maximize"), !windows, captionSize))
          .child(button("close-window", windowIcon("close"), "Close window", () => run("window.close"), !windows, captionSize)))));
  }
}
