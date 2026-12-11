// Codex: its session is the rollout in ~/.codex/sessions that its process started in the terminal's folder.
import { classify, shellStation } from "./classify.js";
import { push, drop, finish, line, ts, readNew, emptyBoard } from "./board.js";
import { mac, agentProcess, processes, codexRollouts, codexRollout } from "./procs.js";
import { macFolder } from "./mac-data.js";
import { terminals, home } from "herdr";
import * as fs from "fs/promises";

export const name = "Codex";

const norm = (p) => String(p ?? "").replace(/^file:\/\/\/?/, "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
const folder = (p) => mac() ? macFolder(p) : norm(p);
const isCodex = (p) => p.name === "codex.exe" || p.name === "codex";

/** { id, path } of the rollout this terminal's Codex writes, or null. `claimed`: paths other terminals already use. */
export async function find(term, claimed = new Set()) {
  const titleMatch = await byTitle(term, claimed);
  if (titleMatch) return titleMatch;
  return byTime(term, claimed);
}

async function byTitle(term, claimed) {
  const title = String(term.title ?? "").replace(/^[\s\u2800-\u28ff]+/u, "").trim();
  if (!title) return null;
  let index;
  try { index = await fs.readFile(`${home()}/.codex/session_index.jsonl`, "utf8"); } catch { return null; }

  // A Codex title can have a trailing workspace name and a leading activity spinner.
  const separator = title.lastIndexOf(" | ");
  const headings = separator < 0 ? [title] : [title, title.slice(0, separator).trim()];
  const matches = new Map(headings.map((heading) => [heading, new Set()]));
  for (const line of index.split("\n")) {
    if (!line) continue;
    try {
      const session = JSON.parse(line);
      if (typeof session.id === "string" && /^[0-9a-f-]{36}$/i.test(session.id)) {
        matches.get(session.thread_name)?.add(session.id);
      }
    } catch {}
  }
  for (const ids of matches.values()) {
    if (ids.size !== 1) continue;
    const [id] = ids;
    const path = (await pathFromId(id)) ?? (await codexRollout(id));
    if (path && !claimed.has(path) && await fs.exists(path)) return { id: path, path };
  }
  return null;
}

// Session ids are UUIDv7: their first 48 bits are the creation time, so the day folder is known without a search.
async function pathFromId(id) {
  const ms = parseInt(id.replace(/-/g, "").slice(0, 12), 16);
  if (!Number.isFinite(ms)) return null;
  const pad = (n) => String(n).padStart(2, "0");
  for (const shift of [0, -1, 1]) {
    const d = new Date(ms + shift * 86_400_000);
    const dir = `${home()}/.codex/sessions/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
    try {
      const f = (await fs.readdir(dir)).find((n) => n.endsWith(`${id}.jsonl`));
      if (f) return `${dir}/${f}`;
    } catch {}
  }
  return null;
}

async function byTime(term, claimed) {
  const procs = await processes();
  const mine = agentProcess(procs, term, isCodex);
  if (!mine?.created) return null;
  const dirs = new Set([folder(term.cwd), folder(term.foreground?.cwd)].filter(Boolean));
  // Only a session this Codex began: after it started, before any other terminal's Codex started.
  // A fresh Codex has none until its first message, and then shows an empty map, never another agent's.
  const later = terminals()
    .filter((t) => t.address !== term.address && !t.address.includes("/") && t.state === "live")
    .map((t) => agentProcess(procs, t, isCodex)?.created)
    .filter((c) => c && c > mine.created);
  const until = later.length ? Math.min(...later) : Infinity;
  const ours = (await codexRollouts())
    .filter((r) => !claimed.has(r.path) && r.started >= mine.created - 5000 && r.started < until
      && (!mac() || dirs.has(folder(r.cwd))))
    // Its own folder first (Codex may run in another folder than the terminal's), then the newest (a /new starts another).
    .sort((x, y) => (dirs.has(folder(y.cwd)) - dirs.has(folder(x.cwd))) || y.started - x.started);
  return ours[0] ? { id: ours[0].path, path: ours[0].path } : null;
}

export function read(b) {
  return readNew(b, onLine, () => Object.assign(b, emptyBoard(b.path)));
}

// The first statement of a script that does something, past settings, assignments and here-string marks.
function said(text) {
  const parts = String(text ?? "").split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  return line(parts.find((s) => !/^(\$[\w:]+\s*=|@['"]|['"]@|#|\{|\}|try\b|param\b|Set-StrictMode|Add-Type|\[)/i.test(s)) ?? parts[0] ?? "");
}

// What a code-mode `exec` call is about to do, from the first tool it calls.
function guess(input) {
  const s = String(input ?? "");
  const m = /tools\.(\w+)\(/.exec(s);
  const tool = m?.[1] ?? "";
  const cmd = /cmd\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s)?.[1] ?? /cmd\s*:\s*'((?:[^'\\]|\\.)*)'/.exec(s)?.[1];
  if (tool === "exec_command") return { station: shellStation(cmd ?? ""), label: said(cmd) || "command" };
  if (tool === "apply_patch") return { station: "files", label: "apply patch" };
  if (tool === "view_image") return { station: "files", label: "view image" };
  if (/^web/.test(tool)) return { station: "web", label: "web" };
  if (tool.startsWith("mcp__")) return classify(tool, {});
  return { station: "shell", label: tool || "exec" };
}

function onLine(b, d) {
  const p = d.payload ?? {}, at = ts(d);
  if (d.type === "turn_context") { if (p.model) b.model = p.model; return; }
  if (d.type === "token_usage_record") {
    b.step++;
    push(b, { station: "model", label: `${b.model ?? "model"} · step ${b.step}`, start: b.lastTs || at, end: at, status: "ok" });
    b.lastTs = at;
    return;
  }
  if (d.type === "event_msg") return onEvent(b, p, at);
  if (d.type !== "response_item") return;
  if (p.type === "custom_tool_call" || p.type === "function_call") {
    if (p.name === "sleep" || p.name === "wait") return;
    const input = p.input ?? p.arguments;
    const g = p.name === "exec" ? guess(input) : classify(p.name === "shell" ? "Bash" : p.name, safeJson(input));
    // An exec shows while it runs; the commands, edits and MCP calls inside it come as items of their own.
    b.tools.set(p.call_id, push(b, { ...g, start: at, end: null, status: "run", transient: p.name === "exec", input: String(input ?? "") }));
    return;
  }
  if (p.type === "custom_tool_call_output" || p.type === "function_call_output") {
    const row = b.tools.get(p.call_id);
    if (!row) return;
    b.tools.delete(p.call_id);
    if (row.transient) {
      drop(b, row);
      // Web calls leave no item of their own: count them here.
      for (const _ of row.input.matchAll(/tools\.web\w*\(/g)) push(b, { station: "web", label: "web", start: row.start, end: at, status: "ok" });
    } else finish(b, row, "ok", at);
    b.lastTs = at;
  }
}

function onEvent(b, p, at) {
  if (p.type === "task_started") { b.limit = Number(p.model_context_window) || b.limit; return; }
  if (p.type === "token_count") {
    const u = p.info?.last_token_usage;
    if (u) b.ctx = u.input_tokens ?? b.ctx;
    // The subscription's windows: the current (5-hour) one and the weekly one.
    const win = (w) => (w && Number.isFinite(w.used_percent) ? { used: w.used_percent, resets: Number(w.resets_at) * 1000 || 0, span: Number(w.window_minutes) * 60_000 || 0 } : null);
    const rl = p.rate_limits;
    if (rl?.primary) b.rate = { now: win(rl.primary), week: win(rl.secondary) };
    return;
  }
  if (p.type === "turn_aborted") {
    for (const [id, row] of b.tools) { if (row.transient) drop(b, row); else finish(b, row, "block", at); b.tools.delete(id); }
    return;
  }
  if (p.type !== "item_completed") return;
  const it = p.item ?? {};
  const start = Number(p.started_at_ms) || at, end = Number(p.completed_at_ms) || at;
  const add = (station, label, ok) => {
    const row = push(b, { station, label, start, end, status: "ok" });
    if (!ok) finish(b, row, "err", end);
  };
  switch (it.type) {
    case "UserMessage":
      push(b, { station: "you", label: "your message", start, end, status: "ok" });
      b.faults = {};
      b.lastTs = end;
      break;
    case "CommandExecution": {
      const parsed = Array.isArray(it.parsed_cmd) ? it.parsed_cmd : [];
      const text = parsed.map((c) => c.cmd).filter(Boolean).join(" && ") || (Array.isArray(it.command) ? it.command.slice(-1)[0] : it.command);
      const reading = parsed.length && parsed.every((c) => ["read", "search", "list_files"].includes(c.type));
      add(reading ? "files" : shellStation(text), said(text), it.status !== "failed" && Number(it.exit_code ?? 0) === 0);
      break;
    }
    case "FileChange": {
      const files = Object.keys(it.changes ?? {}).map((f) => f.split(/[\\/]/).pop());
      add("files", line(`edit ${files.join(", ")}`), it.status === "completed");
      break;
    }
    case "McpToolCall": {
      const g = classify(`mcp__${it.server}__${it.tool}`, {});
      add(g.station, g.label, it.status === "completed");
      break;
    }
    case "ImageView":
      add("files", `view ${String(it.path ?? "").split(/[\\/]/).pop()}`, true);
      break;
    case "WebSearch":
      add("web", line(it.query ?? "web search"), true);
      break;
  }
}

function safeJson(s) {
  if (typeof s !== "string") return s ?? {};
  try { return JSON.parse(s); } catch { return {}; }
}
