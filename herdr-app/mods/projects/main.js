// Projects: each space is a project, its tabs are the repos you work in.
// A tab row shows its agent's status, the branch it's on, and git badges:
// files changed (yellow), commits ahead (green) and behind (red).
// Click a space or a tab to go there, + adds a tab, right-click a space for
// its menu, drag a space to reorder. A space with one tab is just its header row.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, exec, home, readTextFile } from "herdr";

// `git status` walks the whole tree: each folder is looked at this often.
const GIT_EVERY = 15000;

export default class Projects extends View {
  init(_props, cx) {
    this.pressed = null; // the project row being dragged
    this.over = null; // the row it's over
    this.git = {}; // folder -> { changes, ahead, behind }, null: not a repo
    this.checked = {}; // folder -> when it was last looked at
    this.ctx = {}; // agent terminal -> context used %, saved by the Claude Code status line
    this.folded = new Set();
    try { this.folded = new Set(JSON.parse(localStorage.getItem("projects.folded") ?? "[]")); } catch {}
    cx.timer.every(2000, (cx) => this.tick(cx));
  }

  // The folders the tabs are working in now (this computer's only).
  places() {
    const ps = panes();
    const out = new Set();
    for (const s of spaces()) {
      if (s.machine) continue;
      for (const tab of s.tabs) {
        const cwd = ps.find((p) => p.tab === tab.id && p.cwd)?.cwd;
        if (cwd) out.add(cwd);
      }
    }
    return [...out];
  }

  // New folders at once, the rest when their turn comes round.
  tick(cx) {
    const now = Date.now();
    const due = this.places().filter((c) => now - (this.checked[c] ?? 0) > GIT_EVERY);
    if (due.length && !this.looking) this.look(due, cx);
    this.readContext(cx);
  }

  // Each Claude agent's context %, from the file ~/.claude/statusline-command.sh keeps for its terminal.
  readContext(cx) {
    if (this.reading) return;
    const terminals = panes().filter((p) => p.terminal && p.program?.agent && !p.terminal.includes("/")).map((p) => p.terminal);
    this.reading = true;
    cx.spawn(async (cx) => {
      let changed = false;
      for (const id of terminals) {
        const text = await readTextFile(`${home()}/.cache/herdr-app/claude/${id}.json`).catch(() => null);
        let ctx = null;
        try { ctx = text ? JSON.parse(text).ctx ?? null : null; } catch {}
        if (this.ctx[id] !== ctx) { this.ctx[id] = ctx; changed = true; }
      }
      this.reading = false;
      if (changed) cx.notify();
    });
  }

  // How full a tab's agent's context is: green, then yellow from 50%, red from 80%.
  context(tab, ps, t) {
    const agent = ps.find((p) => p.tab === tab.id && p.terminal && p.program?.agent);
    const used = agent ? this.ctx[agent.terminal] : null;
    if (used == null) return div().flex_none();
    const color = used >= 80 ? t.ansi1 : used >= 50 ? t.ansi3 : t.ansi2;
    return div().flex_none().w(30).flex().justify_end().text_size(11.5).text_color(color)
      .tooltip("Context used").child(`${Math.round(used)}%`);
  }

  look(folders, cx) {
    this.looking = true;
    cx.spawn(async (cx) => {
      for (const cwd of folders) await this.check(cwd);
      this.looking = false;
      cx.notify();
    });
  }

  async check(cwd) {
    this.checked[cwd] = Date.now();
    try {
      // No optional locks: a status that touched the index would fight with git in the terminals.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd });
      if (r.code !== 0) { this.git[cwd] = null; return; }
      const info = { changes: 0, ahead: 0, behind: 0 };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        } else if (line && !line.startsWith("#")) info.changes += 1;
      }
      this.git[cwd] = info;
    } catch {
      // Couldn't ask: keep what it showed.
      this.git[cwd] ??= null;
    }
  }

  // The program a tab is about: its agent if it has one, else its first terminal.
  programOf(tab, ps) {
    const mine = ps.filter((p) => p.tab === tab.id && p.terminal);
    return (mine.find((p) => p.program?.agent) ?? mine[0])?.program ?? null;
  }

  // Its logo: a one-color glyph in the text color, or a picture; a blank of the same size if it has none.
  glyph(program, size, t) {
    if (!program?.icon) return div().size(size).flex_none();
    return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.muted) : image(program.icon).w(size).h(size).flex_none();
  }

  // A tab's git, from the folder its first terminal is in.
  gitOf(s, tab, ps) {
    if (s.machine) return null;
    const cwd = ps.find((p) => p.tab === tab.id && p.cwd)?.cwd;
    return (cwd && this.git[cwd]) || null;
  }

  badges(g, t) {
    if (!g) return div().flex_none();
    return h_flex().flex_none().gap(5).items_center().text_size(11.5)
      .when(g.changes > 0, (el) => el.child(h_flex().gap(3).items_center().text_color(t.ansi3).tooltip(`${g.changes} uncommitted`)
        .child(svg("mods/workspace-chrome/git-compare.svg").size(11).flex_none()).child(String(g.changes))))
      .when(g.ahead > 0, (el) => el.child(div().text_color(t.ansi2).tooltip(`${g.ahead} to push`).child(`↑${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().text_color(t.ansi1).tooltip(`${g.behind} to pull`).child(`↓${g.behind}`)));
  }

  toggle(id, cx) {
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    try { localStorage.setItem("projects.folded", JSON.stringify([...this.folded])); } catch {}
    cx.notify();
  }

  // Working spins, blocked and done are a dot, idle says nothing.
  mark(status, t) {
    if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
    if (status === "blocked" || status === "done") return div().size(7).flex_none().rounded(4).bg(t[status]);
    return div().size(7).flex_none();
  }

  // The branch a tab's repo is on, unless it's main or master.
  branch(tab, ps) {
    const b = ps.find((p) => p.tab === tab.id && p.branch)?.branch;
    return b && b !== "main" && b !== "master" ? b : "";
  }

  // The branch, right-aligned; the first thing to shrink in a narrow row.
  tail(text, t) {
    return h_flex().flex_1().min_w(0).justify_end().items_center().gap(4).text_size(11.5).text_color(t.dim)
      .child(div().min_w(0).truncate().child(text))
      .when(Boolean(text), (el) => el.child(svg("mods/workspace-chrome/git-branch.svg").size(11).flex_none().text_color(t.dim)));
  }

  // Drag a project row onto another to move it there; a plain click goes to it.
  header(s, ps, t) {
    const folded = this.folded.has(s.id);
    const single = s.tabs.length === 1;
    const from = this.pressed === null ? -1 : spaces().findIndex((x) => x.id === this.pressed);
    const here = spaces().findIndex((x) => x.id === s.id);
    // A button inside the row must not start a drag or count as a click on the row.
    const own = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    return h_flex().relative().id(`pj-space-${s.id}`).h(30).flex_none().pl(6).pr(4).gap(6).items_center().rounded(7)
      .when(s.active && single, (el) => el.bg(t.selected))
      .when(!(s.active && single), (el) => el.hover((x) => x.bg(t.hover)))
      .when(this.pressed === s.id && this.over !== s.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === s.id && this.pressed !== s.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(from < here, (line) => line.bottom(0))
          .when(from > here, (line) => line.top(0)),
      ))
      .on_mouse_down("left", () => { this.pressed = s.id; this.over = s.id; })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find((x) => x.id === this.pressed);
        const over = source && (source.machine ?? null) === (s.machine ?? null) ? s.id : null;
        if (this.pressed !== null && this.over !== over) { this.over = over; cx.notify(); }
      })
      .on_mouse_up("left", (_e, cx) => {
        const dragged = this.pressed, over = this.over;
        this.pressed = null;
        this.over = null;
        if (dragged !== null && over === s.id && dragged !== s.id) run("space.move", { id: dragged, index: here + 1 });
        else if (dragged === s.id) run("space.select", { id: s.id });
        cx.notify();
      })
      .on_mouse_down("right", () => openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: s.id } } }))
      .child(own(div().id(`pj-fold-${s.id}`).size(18).flex_none().flex().items_center().justify_center().rounded(4))
        .when(single, (el) => el.child(this.glyph(this.programOf(s.tabs[0], ps), 16, t)))
        .when(!single, (el) => el.hover((x) => x.bg(t.raised)).on_click((_e, cx) => { cx.stop_propagation(); this.toggle(s.id, cx); })
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(10).text_color(t.dim))))
      .child(div().flex_shrink(1).min_w(0).max_w(150).truncate().font_semibold().text_color(s.active ? t.foreground : t.muted).child(s.name))
      .child(this.tail(single ? this.branch(s.tabs[0], ps) : "", t))
      .when(single, (el) => el.child(this.badges(this.gitOf(s, s.tabs[0], ps), t)).child(this.context(s.tabs[0], ps, t)))
      .when(!single && folded, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(String(s.tabs.length))))
      .when(single || folded, (el) => el.child(this.mark(s.status, t)))
      .child(own(div().id(`pj-add-${s.id}`).size(22).flex_none().flex().items_center().justify_center().rounded(5))
        .text_color(t.dim).hover((x) => x.bg(t.raised).text_color(t.foreground))
        .tooltip("New tab")
        .on_click((_e, cx) => { cx.stop_propagation(); run("tab.new", { space: s.id }); })
        .child(svg("mods/workspace-chrome/plus.svg").size(12)));
  }

  tab(s, tab, ps, t) {
    const on = s.active && tab.active;
    const branch = this.branch(tab, ps);
    return h_flex().id(`pj-tab-${tab.id}`).h(26).flex_none().pl(30).pr(8).gap(8).items_center().rounded(6)
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((x) => x.bg(t.hover)))
      .on_click(() => { run("space.select", { id: s.id }); run("tab.select", { id: tab.id }); })
      .child(this.glyph(this.programOf(tab, ps), 14, t))
      .child(div().flex_shrink(1).min_w(0).max_w(130).truncate().text_size(12.5).text_color(on ? t.foreground : t.muted).child(tab.name))
      .child(this.tail(branch, t))
      .child(this.badges(this.gitOf(s, tab, ps), t))
      .child(this.context(tab, ps, t))
      .child(this.mark(tab.status, t));
  }

  render() {
    const t = theme();
    const sp = spaces(), ps = panes();
    const rows = sp.flatMap((s) => [
      this.header(s, ps, t),
      ...(s.tabs.length > 1 && !this.folded.has(s.id) ? s.tabs.map((tab) => this.tab(s, tab, ps, t)) : []),
    ]);
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .child("Projects")
        .child(div().id("pj-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("New space").on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(8).pb(14).gap(1).overflow_y_scrollbar().mode("always")
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; this.over = null; cx.notify(); })
        .children(rows));
  }
}
