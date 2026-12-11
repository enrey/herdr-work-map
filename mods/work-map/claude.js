// Claude Code: its session from ~/.claude/sessions/<pid>.json, its transcript from ~/.claude/projects.
import * as fs from "fs/promises";
import { home } from "herdr";
import { classify, shortModel } from "./classify.js";
import { push, finish, line, ts, readNew, emptyBoard } from "./board.js";
import { processes, under } from "./procs.js";

export const name = "Claude";

/** { id, path } of the Claude session running under the terminal, or null. */
export async function find(term) {
  const dir = `${home()}/.claude/sessions`;
  let names = [];
  try { names = (await fs.readdir(dir)).filter((n) => /^\d+\.json$/.test(n)); } catch { return null; }
  const sessions = [];
  for (const n of names) {
    try { sessions.push(JSON.parse(await fs.readFile(`${dir}/${n}`, "utf8"))); } catch {}
  }
  // Claude's pid under this terminal, once found, is kept while its session file is there: no process listing every time.
  const known = (globalThis.__workMapClaude ??= new Map());
  let s = sessions.find((x) => x.pid === term.foreground?.pid)
    ?? sessions.find((x) => x.pid === term.pid)
    ?? sessions.find((x) => x.pid === known.get(term.pid));
  if (!s && sessions.length) {
    const procs = await processes();
    s = sessions.find((x) => under(procs, x.pid, term.pid));
  }
  if (!s) return null;
  known.set(term.pid, s.pid);
  return { id: s.sessionId, path: `${home()}/.claude/projects/${String(s.cwd).replace(/[^A-Za-z0-9]/g, "-")}/${s.sessionId}.jsonl` };
}

export async function read(b) {
  const r = await readNew(b, onLine, () => Object.assign(b, emptyBoard(b.path)));
  // Subscription limits, saved by statusline.mjs when it is Claude Code's statusline (one account: one file).
  try { const x = JSON.parse(await fs.readFile(`${home()}/.claude/work-map-rate.json`, "utf8")); b.rate = x?.now ? { now: x.now, week: x.week } : null; } catch { b.rate = null; }
  return r;
}

function onLine(b, d) {
  if (d.isSidechain) return;
  if (d.type === "assistant") onAssistant(b, d);
  else if (d.type === "user") onUser(b, d);
  else if (d.type === "attachment") onAttachment(b, d);
}

function onAssistant(b, d) {
  const m = d.message ?? {};
  const at = ts(d);
  if (m.id && !b.steps.has(m.id)) {
    b.steps.add(m.id);
    b.step++;
    const model = shortModel(m.model);
    if (b.model && model && model !== b.model && m.model !== "<synthetic>") {
      push(b, { station: "model", label: `${b.model} → ${model}`, start: at, end: at, status: "switch" });
    }
    if (m.model !== "<synthetic>") b.model = model || b.model;
    push(b, { station: "model", label: `${b.model} · step ${b.step}`, start: b.lastTs || at, end: at, status: "ok" });
  }
  const u = m.usage;
  if (u) b.ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  for (const c of Array.isArray(m.content) ? m.content : []) {
    if (c.type !== "tool_use") continue;
    const { station, label } = classify(c.name, c.input);
    b.tools.set(c.id, push(b, { station, label, start: at, end: null, status: "run" }));
  }
}

function onUser(b, d) {
  const at = ts(d);
  const content = d.message?.content;
  if (typeof content === "string" || (Array.isArray(content) && content.some((c) => c.type === "text"))) {
    const text = typeof content === "string" ? content : content.find((c) => c.type === "text")?.text ?? "";
    // Real prompts only: not reminders, command echoes or skill bodies Claude Code adds.
    if (!d.isMeta && !/^\s*<(local-command|command-|system-reminder|task-notification)/.test(text) && !d.toolUseResult) {
      push(b, { station: "you", label: "your message", start: at, end: at, status: "ok" });
      b.faults = {};
    }
  }
  for (const c of Array.isArray(content) ? content : []) {
    if (c.type !== "tool_result") continue;
    const row = b.tools.get(c.tool_use_id);
    if (!row) continue;
    b.tools.delete(c.tool_use_id);
    finish(b, row, !c.is_error ? "ok"
      : d.toolDenialKind || /denied|rejected|blocked/i.test(String(c.content).slice(0, 200)) ? "block" : "err", at);
  }
  b.lastTs = at;
}

function onAttachment(b, d) {
  const a = d.attachment ?? {};
  if (!/^hook/.test(a.type ?? "")) return;
  const bad = /error|block|denied|cancel/i.test(a.type);
  const at = ts(d);
  const row = push(b, { station: "hooks", label: line(a.hookName ?? a.hookEvent ?? a.type), start: at, end: at, status: "ok" });
  if (bad) finish(b, row, "block", at);
}
