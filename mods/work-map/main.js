// Work Map: a live map of what the focused coding agent is doing, after lot-map
// (github.com/alexeyw/lot-map, MIT). Reads the agent's own session log; installs nothing into the agent.
import { View, div, svg, PathBuilder, Background } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, focused, spaces, theme, checking, window as appWindow } from "herdr";
import { STATIONS, TITLES } from "./classify.js";
import { emptyBoard } from "./board.js";
import * as claude from "./claude.js";
import * as codex from "./codex.js";
import * as opencode from "./opencode.js";

// Readers by the app name an agent reports to herdr-core.
const ADAPTERS = { "claude-code": claude, codex, opencode };

const HOLD_MS = 40_000, FADE_MS = 20_000; // a route leg stays, then fades (as in lot-map)
const GLOW_MS = 3_200;                    // a station glows this long after a call ends
const RETURN_MS = 1_600;                  // an answer's dashes run back to the core this long
const DASH = 5, DASH_PERIOD = 11;         // dash and dash + gap, px
const DASH_SPEED = 0.07;                  // px per ms the dashes run
// How far out from the core a route leg bends, by how many stations apart its ends are (from lot-map).
const BEND = [0.5, 0.5, 0.4, 0.45, 0.55, 0.75];
const RELOOK_MS = 10_000;                 // look the session up again: /clear or /new starts another
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Each load of this file gets a number; a view from an older load (the mod was reloaded) stops working.
// (`herdr-app check` loads it too, and takes no number.)
let LOAD = 0;
const stale = () => globalThis.__workMapLoad !== LOAD;

function fmt(ms) {
  if (ms == null || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms / 100) * 100 || 100} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
// Time until a reset: "42m", "3h 05m", "2d 4h".
function span(ms) {
  const m = Math.round(ms / 60_000);
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}
const kTokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export default class WorkMap extends View {
  init(_props, cx) {
    this.size = { width: 360, height: 700 };
    this.term = null;        // terminal address being shown
    this.cache = new Map();  // address → { adapter, session, board, lookedAt, busy, error }
    if (checking()) return;
    if (!LOAD) LOAD = globalThis.__workMapLoad = (globalThis.__workMapLoad ?? 0) + 1;
    cx.timer.every(1000, (cx) => this.tick(cx));
    // Marching dashes need redraws; only while something moves and the panel is shown.
    cx.timer.every(90, (cx) => { if (!stale() && this.animating && this.shown()) cx.notify(); });
    this.tick(cx, true);
  }

  get entry() { return this.term ? this.cache.get(this.term) ?? null : null; }
  // An agent with no session yet (a fresh Codex before its first message) shows an empty map of its own.
  get board() {
    const e = this.entry;
    return e?.board ?? (e?.tried && !e.error ? (this.blank ??= emptyBoard(null)) : null);
  }

  shown() {
    return appWindow()?.visible !== false;
  }

  // The focused terminal, when an agent we can read runs in it; otherwise nothing (the panel clears).
  pick() {
    const focus = focused();
    const platform = appWindow()?.platform;
    if (platform !== "windows" && platform !== "macos") return null;
    const f = focus?.terminal;
    if (!f || f.includes("/") || spaces().find((space) => space.id === focus.space)?.machine) return null;
    if (platform === "windows" && focus.cwd?.startsWith("/")) return null; // WSL
    const a = f && agents().find((x) => x.address === f);
    return a && ADAPTERS[a.app] ? { address: f, adapter: ADAPTERS[a.app] } : null;
  }

  tick(cx, first = false) {
    if (stale() || (!first && !this.shown())) return;
    const p = this.pick();
    if ((p?.address ?? null) !== this.term) { this.term = p?.address ?? null; cx.notify(); }
    // Drop terminals that are gone.
    const live = new Set(terminals().map((x) => x.address));
    for (const k of this.cache.keys()) if (!live.has(k)) this.cache.delete(k);
    if (!p) return;
    let e = this.cache.get(p.address);
    if (!e || e.adapter !== p.adapter) {
      e = { adapter: p.adapter, session: null, board: null, lookedAt: 0, busy: false, error: null };
      this.cache.set(p.address, e);
    }
    if (e.busy) return;
    e.busy = true;
    cx.spawn(async (cx) => {
      try {
        const now = Date.now();
        if (!e.tried || now - e.lookedAt > (e.session ? RELOOK_MS : 3000)) {
          e.lookedAt = now;
          const term = terminals().find((x) => x.address === p.address);
          // Sessions other terminals already show are not this one's (two agents in one folder).
          const claimed = new Set([...this.cache].filter(([k, v]) => k !== p.address && v.session).map(([, v]) => v.session.path));
          const s = term ? await e.adapter.find(term, claimed) : null;
          if (s && s.id !== e.session?.id) { e.session = s; e.board = emptyBoard(s.path); }
          if (!s) { e.session = null; e.board = null; } // no session (any more): an empty map, never a stale one
        }
        if (e.board) await e.adapter.read(e.board);
        e.error = null;
      } catch (err) {
        e.error = String(err?.message ?? err);
      } finally {
        e.busy = false;
        e.tried = true;
        cx.notify();
      }
    });
  }

  render(cx) {
    const t = theme();
    const root = v_flex().id("work-map").size_full().min_h(0).rounded(10).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(12)
      .on_size_change((size, cx) => { this.size = size; cx.notify(); });
    const e = this.entry;
    if (!this.term || !e) {
      this.animating = false;
      const platform = appWindow()?.platform;
      const message = platform === "macos" || platform === "windows"
        ? "Focus a local Claude Code, Codex, or supported OpenCode terminal to see its activity."
        : "Work Map supports local macOS and native Windows terminals.";
      return root.child(this.note(t, message));
    }
    if (!this.board) {
      this.animating = false;
      if (e.error) return root.child(this.note(t, `Error: ${e.error}`));
      return root.child(h_flex().p(16).gap(8).items_center().text_color(t.muted)
        .child(div().text_color(t.working ?? t.accent).frames(SPINNER, 90)).child("Loading the session…"));
    }
    return root.child(this.map(t)).child(this.feed(t));
  }

  note(t, text) {
    return div().p(16).text_color(t.muted).child(text);
  }

  map(t) {
    const b = this.board, now = Date.now();
    const W = Math.max(240, this.size.width - 2);
    const H = Math.round(Math.min(W * 0.92, 520));
    const cx0 = W / 2, cy0 = H / 2, core = { x: cx0, y: cy0 };
    const N = Math.max(30, Math.min(48, W * 0.1)), NR = N / 2; // station circle
    // Leave room under the lowest station for its label and count.
    const R = Math.min(Math.min(W, H) * 0.38, H / 2 - NR - 34);
    const C = R * 0.36;                             // core radius
    const red = t.ansi1, hot = t.working ?? t.accent, mem = t.ansi6 ?? hot, trailC = t.muted;

    // What each station is doing now.
    const running = new Set(), glow = new Map(), returns = [];
    for (const r of b.rows) {
      if (r.status === "run") { running.add(r.station); continue; }
      if (r.end == null) continue;
      const age = now - r.end, bad = r.status === "err" || r.status === "block";
      if (age < GLOW_MS) glow.set(r.station, { age, bad: bad || glow.get(r.station)?.bad });
      if (age < RETURN_MS) returns.push({ station: r.station, age, bad });
    }
    // Working with no tool running: the model is thinking or writing.
    const status = agents().find((a) => a.address === this.term)?.status;
    if (status === "working" && running.size === 0) running.add("model");

    const pos = {};
    STATIONS.forEach((s, i) => {
      const a = (-90 + i * 36) * Math.PI / 180;
      pos[s] = { x: cx0 + R * Math.cos(a), y: cy0 + R * Math.sin(a) };
    });
    // A point `r` from `p` toward `q`.
    const toward = (p, q, r) => { const d = Math.hypot(q.x - p.x, q.y - p.y) || 1; return { x: p.x + (q.x - p.x) * r / d, y: p.y + (q.y - p.y) * r / d }; };
    const layer = (path, color, alpha = 1) =>
      div().absolute().left(0).top(0).w(W).h(H).child(window.paint_path(path, Background.solid(color).opacity(Math.max(0, Math.min(1, alpha)))));
    // Dashes running from `from` to `to`. The line starts a little behind `from`, under its circle, and moves forward.
    const march = (from, to, color, alpha, width) => {
      const phase = (now * DASH_SPEED) % DASH_PERIOD;
      const s = toward(from, to, -(DASH_PERIOD - phase));
      return layer(PathBuilder.stroke(width).move_to(s.x, s.y).line_to(to.x, to.y).dash_array([DASH, DASH_PERIOD - DASH]).build(), color, alpha);
    };
    const els = [];

    // Contours around the core: dotted, faint, still.
    for (const k of [0.5, 0.76, 1.02]) {
      const rx = R * k, ry = rx * 0.94;
      els.push(layer(PathBuilder.stroke(0.8).move_to(cx0 - rx, cy0).arc_to(rx, ry, 0, false, true, cx0 + rx, cy0)
        .arc_to(rx, ry, 0, false, true, cx0 - rx, cy0).dash_array([2, 5]).build(), t.border, 0.9));
    }

    // Spokes, core edge to station edge: thin, and worn in with use.
    for (const s of STATIONS) {
      const p = pos[s], a = toward(core, p, C + 2), z = toward(p, core, NR + 1);
      const n = b.counts[s] ?? 0, worn = Math.min(1, Math.log2(1 + n) / 7);
      const color = s === "memory" ? mem : hot;
      els.push(layer(PathBuilder.stroke(1).move_to(a.x, a.y).line_to(z.x, z.y).build(), t.border, 1));
      if (worn > 0) els.push(layer(PathBuilder.stroke(1 + 2.6 * worn).move_to(a.x, a.y).line_to(z.x, z.y).build(), color, worn * 0.55));
      if (running.has(s)) {
        // The current step: a soft beam under bright dashes running out to the station.
        els.push(layer(PathBuilder.stroke(7).move_to(a.x, a.y).line_to(z.x, z.y).build(), color, 0.14));
        els.push(march(a, z, color, 1, 2.6));
        continue;
      }
      // An answer coming back: dashes run to the core and fade; red if the call failed.
      const back = returns.filter((r) => r.station === s).sort((x, y) => x.age - y.age)[0];
      if (back) els.push(march(z, a, back.bad ? red : t.foreground, 0.8 * (1 - back.age / RETURN_MS), 1.6));
    }

    // The route: curves between the last stations, older ones fainter; the newest draws itself.
    const stops = b.route;
    let drawing = false;
    for (let k = 1; k < stops.length; k++) {
      const i = STATIONS.indexOf(stops[k - 1].station), j = STATIONS.indexOf(stops[k].station);
      const age = now - stops[k].at;
      if (i < 0 || j < 0 || i === j || age > HOLD_MS + FADE_MS) continue;
      let steps = (((j - i) % 10) + 10) % 10;
      if (steps > 5) steps -= 10;
      const mid = (-90 + (i + steps / 2) * 36) * Math.PI / 180, bend = R * (BEND[Math.abs(steps)] ?? 0.5);
      const q = { x: cx0 + bend * Math.cos(mid), y: cy0 + bend * Math.sin(mid) };
      const p0 = toward(pos[stops[k - 1].station], q, NR + 4), p2 = toward(pos[stops[k].station], q, NR + 4);
      const head = k === stops.length - 1;
      let alpha = 0.12 + (0.5 * k) / (stops.length - 1);
      if (age > HOLD_MS) alpha *= 1 - (age - HOLD_MS) / FADE_MS;
      // The newest leg grows from its start over half a second: the first part of the same curve.
      const f = head ? Math.min(1, Math.max(0, age / 500)) : 1;
      if (head && f < 1) drawing = true;
      const c1 = { x: p0.x + (q.x - p0.x) * f, y: p0.y + (q.y - p0.y) * f };
      const qe = { x: q.x + (p2.x - q.x) * f, y: q.y + (p2.y - q.y) * f };
      const e = { x: c1.x + (qe.x - c1.x) * f, y: c1.y + (qe.y - c1.y) * f };
      els.push(layer(PathBuilder.stroke(head ? 1.5 : 1.1).move_to(p0.x, p0.y).curve_to(e.x, e.y, c1.x, c1.y).build(), trailC, alpha));
      if (head && f === 1) els.push(div().absolute().left(p2.x - 2.5).top(p2.y - 2.5).size(5).rounded_full().bg(trailC).opacity(Math.min(0.85, alpha + 0.2)));
    }

    // The core.
    const anyRunning = running.size > 0;
    els.push(div().absolute().left(cx0 - C - 10).top(cy0 - C - 10).size(2 * C + 20).rounded_full().bg(hot)
      .opacity(0.08).loop("opacity", { from: 0.04, to: anyRunning ? 0.22 : 0.1, period: anyRunning ? 1800 : 4000 }));
    // The subscription limit as that ring: yellow for what is left, black for what is spent.
    // Inner ring: the current (5-hour) window, with hour marks like a clock; thin outer ring: the week.
    // Both run clockwise from the top like a clock: black is what is spent, the hand (the week: a mark) how much of the
    // window has gone. Black ahead of the hand (that stretch reddened) runs out before the reset; black behind it
    // (the yellow up to the hand brighter) leaves more than the time left can spend.
    // Its numbers show only while the pointer is on that ring.
    const rings = [], over = []; // over: drawn on top of the core
    if (b.rate?.now) {
      const leftOf = (w) => (!w ? null : w.resets && now > w.resets ? 1 : Math.max(0, Math.min(1, 1 - w.used / 100)));
      const timeOf = (w, span) => (!w?.resets ? null : Math.max(0, Math.min(1, (w.resets - now) / (w.span || span))));
      const ang = (f) => (-90 + 360 * f) * Math.PI / 180;
      const pt = (r, f) => ({ x: cx0 + r * Math.cos(ang(f)), y: cy0 + r * Math.sin(ang(f)) });
      // Short arcs (no wider than 30°) clockwise from f0 to f1 (0 = top): smooth, and exactly round.
      const arc = (rr, width, f0, f1) => {
        const n = Math.max(1, Math.ceil(12 * (f1 - f0)));
        const s0 = pt(rr, f0);
        let pb = PathBuilder.stroke(width).move_to(s0.x, s0.y);
        for (let k = 1; k <= n; k++) { const e = pt(rr, f0 + ((f1 - f0) * k) / n); pb = pb.arc_to(rr, rr, 0, false, true, e.x, e.y); }
        return pb.build();
      };
      const mark = (rr, width, f, w, color, alpha) => {
        const a = pt(rr - width / 2, f), z = pt(rr + width / 2, f);
        els.push(layer(PathBuilder.stroke(w).move_to(a.x, a.y).line_to(z.x, z.y).build(), color, alpha));
      };
      // The 5-hour window's time is a clock hand: from inside the core, across the ring, an arrowhead at its tip.
      const hand = (f) => {
        const u = { x: Math.cos(ang(f)), y: Math.sin(ang(f)) }, v = { x: -u.y, y: u.x };
        const at = (r, side = 0) => [cx0 + u.x * r + v.x * side, cy0 + u.y * r + v.y * side];
        const tip = C + 11, base = C + 2;
        over.push(layer(PathBuilder.stroke(1.4).move_to(...at(C - 9)).line_to(...at(base + 1)).build(), t.foreground, 0.6));
        over.push(layer(PathBuilder.fill().add_polygon([at(tip), at(base, 3.2), at(base, -3.2)], true).build(), t.foreground, 0.65));
      };
      const gauge = (left, time, rr, width, alpha, hours) => {
        els.push(layer(arc(rr, width, 0, 1), t.background, 1)); // spokes don't show through
        els.push(layer(arc(rr, width, 0, 1), "#000000", 0.7));
        const spent = 1 - left, gone = time == null ? null : 1 - time;
        if (left > 0.005) els.push(layer(arc(rr, width, Math.max(0, spent), 1), hot, alpha));
        if (gone != null && Math.abs(spent - gone) > 0.005) {
          if (spent > gone) els.push(layer(arc(rr, width, gone, spent), red, 0.4));
          else els.push(layer(arc(rr, width, spent, gone), hot, 0.35));
        }
        for (let k = 0; k < hours; k++) mark(rr, width, k / hours, 1.2, t.foreground, 0.45);
        if (time != null) { if (hours) hand(gone); else mark(rr, width + 4, gone, 2, t.ansi4 ?? t.accent, 0.85); }
      };
      const nowW = b.rate.now, weekW = b.rate.week;
      const cur = leftOf(nowW), curT = timeOf(nowW, 5 * 3_600_000);
      gauge(cur, curT, C + 5, 10, 0.5, 5);
      rings.push({ id: "now", from: C, to: C + 10, left: cur, resets: nowW.resets, text: "5h" });
      if (weekW) {
        const week = leftOf(weekW), weekT = timeOf(weekW, 7 * 86_400_000);
        gauge(week, weekT, C + 13.5, 3, 0.55, 0);
        rings.push({ id: "week", from: C + 10, to: C + 17, left: week, resets: weekW.resets, text: "7d" });
      }
    }
    els.push(v_flex().absolute().left(cx0 - C).top(cy0 - C).size(2 * C).rounded_full()
      .bg(t.surface).border_1().border_color(anyRunning ? hot : t.input).items_center().justify_center()
      // Three fixed one-line rows: switching agents never moves them.
      .children([
        [10, t.muted, false, !b.ctx ? "" : `ctx ${kTokens(b.ctx)}${b.limit ? ` · ${Math.round((100 * b.ctx) / b.limit)}%` : ""}`],
        [Math.max(12, Math.min(16, C * 0.26)), t.foreground, true, this.entry.adapter.name],
        [11, hot, false, b.model ?? ""],
      ].map(([size, color, bold, text]) =>
        h_flex().w(C * 1.78).h(size + 8).flex_none().justify_center().items_center().overflow_hidden()
          .child(div().min_w(0).truncate().text_size(size).text_color(color).when(bold, (e) => e.font_semibold()).child(text)))));

    els.push(...over);

    // Limit rings: the one under the pointer shows how much of it is left, at the bottom of that ring.
    if (rings.length) {
      const out = rings[rings.length - 1].to, hit = (d) => rings.find((r) => d >= r.from && d < r.to)?.id ?? null;
      const set = (id, cx) => { if (id !== this.ringHover) { this.ringHover = id; cx.notify(); } };
      els.push(div().id("limit-rings").absolute().left(cx0 - out).top(cy0 - out).size(2 * out)
        .on_mouse_move((ev, cx) => set(hit(Math.hypot(ev.local_position.x - out, ev.local_position.y - out)), cx))
        .on_hover((on, cx) => { if (!on) set(null, cx); }));
      const r = rings.find((x) => x.id === this.ringHover);
      if (r) {
        const low = r.left < 0.15;
        const until = r.resets > now ? ` · reset in ${span(r.resets - now)}` : "";
        els.push(h_flex().absolute().left(cx0 - 100).top(cy0 + (r.from + r.to) / 2 - 8).w(200).h(16).justify_center().items_center()
          .child(div().px(5).rounded_full().bg(t.surface).border_1().border_color(low ? red : t.input)
            .text_size(10).text_color(low ? red : t.foreground).child(`${r.text} · ${Math.round(r.left * 100)}% left${until}`)));
      }
    }

    // Stations.
    for (const s of STATIONS) {
      const p = pos[s], n = b.counts[s] ?? 0, fault = b.faults[s] ?? 0, g = glow.get(s), run = running.has(s);
      const color = s === "memory" ? mem : hot;
      const tone = run ? color : g?.bad || fault ? red : g ? t.foreground : n ? t.muted : t.dim;
      if (run) {
        // A breathing halo and a ring that keeps spreading while the step runs.
        els.push(div().absolute().left(p.x - NR - 10).top(p.y - NR - 10).size(N + 20).rounded_full().bg(color)
          .opacity(0.18).loop("opacity", { from: 0.1, to: 0.3, period: 1400 }));
        els.push(div().absolute().left(p.x - NR).top(p.y - NR).size(N).rounded_full().border_2().border_color(color)
          .loop("left", { from: p.x - NR, to: p.x - NR - 12, period: 1600, easing: "ease-out" })
          .loop("top", { from: p.y - NR, to: p.y - NR - 12, period: 1600, easing: "ease-out" })
          .loop("width", { from: N, to: N + 24, period: 1600, easing: "ease-out" })
          .loop("height", { from: N, to: N + 24, period: 1600, easing: "ease-out" })
          .loop("opacity", { from: 0.7, to: 0, period: 1600, easing: "ease-out" }));
      } else if (g) {
        els.push(div().absolute().left(p.x - NR - 9).top(p.y - NR - 9).size(N + 18).rounded_full()
          .bg(g.bad ? red : color).opacity(0.3 * (1 - g.age / GLOW_MS)));
      }
      els.push(div().absolute().left(p.x - NR).top(p.y - NR).size(N).rounded_full().bg(t.surface)
        .when(run, (e) => e.border_2().border_color(color))
        .when(!run, (e) => e.border_1().border_color(g?.bad ? red : g ? t.foreground : n ? t.input : t.border))
        .flex().items_center().justify_center()
        .child(svg(`mods/work-map/icons/${s}.svg`).size(N * 0.46).text_color(tone)));
      if (fault) {
        els.push(div().absolute().left(p.x - NR - 3).top(p.y - NR - 3).size(16).rounded_full().bg(red)
          .flex().items_center().justify_center().text_size(10).font_semibold().text_color(t.background).child(String(fault)));
      }
      els.push(v_flex().absolute().left(p.x - 50).top(p.y + NR + 2).w(100).items_center()
        .child(div().text_size(12).when(run, (e) => e.font_semibold())
          .text_color(run ? color : g ? t.foreground : n ? t.muted : t.dim).child(TITLES[s]))
        .when(n > 0, (e) => e.child(div().text_size(10).text_color(t.dim).child(String(n)))));
    }

    this.animating = anyRunning || returns.length > 0 || glow.size > 0 || drawing;
    return div().relative().flex_none().w(W).h(H).children(els);
  }

  feed(t) {
    const b = this.board, now = Date.now();
    const red = t.ansi1, hot = t.working ?? t.accent;
    const rows = b.rows.slice().reverse();
    const head = rows.find((r) => r.status === "run" && r.station !== "model") ?? rows.find((r) => r.station !== "model");
    const mark = { run: "●", err: "×", block: "×", switch: "◆", ok: "·" };
    const row = (r, i) => {
      const color = r.status === "run" ? hot : r.status === "err" || r.status === "block" ? red : r.status === "switch" ? hot : t.muted;
      const right = r.status === "run" ? "running" : r.status === "switch" ? "—" : fmt((r.end ?? now) - r.start);
      return h_flex().id(`r${i}`).h(20).px(12).gap(8).items_center().flex_none()
        .child(div().w(10).text_color(color).child(mark[r.status] ?? "·"))
        .child(div().w(62).flex_none().text_color(r.status === "ok" ? t.muted : color).child(TITLES[r.station]))
        .child(div().flex_1().min_w(0).truncate().text_color(r.status === "ok" ? t.foreground : color).child(r.label))
        .child(div().flex_none().text_color(r.status === "run" ? hot : t.dim).child(right));
    };
    return v_flex().flex_1().min_h(0)
      .child(h_flex().px(12).py(8).gap(8).items_center().border_t(1).border_color(t.border).text_size(13)
        .when(head?.status === "run", (e) => e.bg(t.surface)
          .child(div().flex_none().text_color(hot).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90)))
        .child(div().flex_1().min_w(0).truncate().text_color(head?.status === "run" ? hot : t.foreground)
          .child(head ? `${TITLES[head.station]}: ${head.label}` : "Waiting for the first call…")))
      .child(v_flex().id("work-map-feed").flex_1().min_h(0).overflow_y_scrollbar().pb(8)
        .children(rows.slice(0, 120).map(row)));
  }
}
