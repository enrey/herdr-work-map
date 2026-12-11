// OpenCode (the it2code build): sessions come from its local service API, not from files.
// The service writes its address and password to %LOCALAPPDATA%\it2g\state\opencode\service.json;
// the password is used only for requests to that local address and is never shown.
import * as fs from "fs/promises";
import { home } from "herdr";
import { classify, shellStation } from "./classify.js";
import { push, finish, line, emptyBoard } from "./board.js";
import { mac, processes, descendants } from "./procs.js";
import { findMacSession, macMessages } from "./opencode-mac.js";

export const name = "OpenCode";

const SERVICE = () => `${home()}/AppData/Local/it2g/state/opencode/service.json`;
const FIRST_LOAD = 400; // messages read the first time, newest first
const PAGE = 80;        // messages read on each refresh

let svc = null;
async function service(force) {
  if (!svc || force) {
    const s = JSON.parse(await fs.readFile(SERVICE(), "utf8"));
    const url = String(s.url).replace(/\/$/, "");
    if (!/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/i.test(url)) {
      throw new Error("OpenCode service must use a loopback HTTP address with an explicit port.");
    }
    svc = { url, auth: "Basic " + b64(`opencode:${s.password}`) };
  }
  return svc;
}

async function api(path) {
  let s = await service(false), r;
  try { r = await fetch(s.url + path, { headers: { Authorization: s.auth } }); } catch { r = null; }
  // The service restarted: a new port or password.
  if (!r || r.status === 401) { s = await service(true); r = await fetch(s.url + path, { headers: { Authorization: s.auth } }); }
  if (!r.ok) throw new Error(`OpenCode service answered ${r.status}`);
  return r.json();
}
const data = (r) => (Array.isArray(r) ? r : r?.data ?? []);
const norm = (p) => String(p ?? "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

/** The session this terminal shows: its title is "IT2Code | <session title>". */
export async function find(term, claimed = new Set()) {
  if (mac()) return findMacSession(term, claimed);
  const title = String(term.title ?? "").split(" | ").slice(1).join(" | ").trim();
  const dirs = new Set([norm(term.cwd), norm(term.foreground?.cwd)].filter(Boolean));
  const sessions = data(await api("/api/session"));
  const newest = (list) => list.sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0))[0];
  const here = (list) => list.filter((s) => dirs.has(norm(s.location?.directory)));
  const named = title ? sessions.filter((s) => s.title === title) : [];
  let s = newest(here(named)) ?? newest(named);
  if (!s) {
    // No title yet (a fresh window): only a session begun after this terminal's OpenCode started, never an older one.
    const procs = await processes();
    const mine = descendants(procs, term.pid).find((p) => /^opencode(?!-pty)/.test(p.name));
    const since = (mine?.created ?? term.created_ms ?? Date.now()) - 5000;
    const fresh = sessions.filter((x) => (x.time?.created ?? 0) >= since && !claimed.has(x.id));
    s = newest(here(fresh)) ?? newest(fresh);
  }
  return s ? { id: s.id, path: s.id } : null;
}

/** Reads the newest messages and rebuilds the board from every message seen so far. */
export async function read(b) {
  if (mac()) {
    const messages = await macMessages(b.path);
    Object.assign(b, emptyBoard(b.path));
    for (const message of messages) onMessage(b, message);
    return true;
  }
  if (!b.msgs) {
    b.msgs = new Map();
    let cursor = null, n = 0;
    do {
      const r = await api(`/api/session/${b.path}/message?order=desc&limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      for (const m of data(r)) { b.msgs.set(m.id, m); n++; }
      cursor = data(r).length === PAGE ? r.cursor?.next : null;
    } while (cursor && n < FIRST_LOAD);
  } else {
    for (const m of data(await api(`/api/session/${b.path}/message?order=desc&limit=${PAGE}`))) b.msgs.set(m.id, m);
  }
  const msgs = b.msgs, limits = b.limits ?? {};
  Object.assign(b, emptyBoard(b.path), { msgs, limits });
  for (const m of [...msgs.values()].sort((x, y) => (x.time?.created ?? 0) - (y.time?.created ?? 0))) onMessage(b, m);
  // The model's context window, once per model.
  const key = b.modelKey;
  if (key && !(key in limits)) {
    limits[key] = 0;
    try {
      const m = data(await api("/api/model")).find((x) => `${x.providerID}/${x.id}` === key);
      limits[key] = Number(m?.limit?.context) || 0;
    } catch {}
  }
  b.limit = limits[key] ?? 0;
  return true;
}

function onMessage(b, m) {
  const at = m.time?.created ?? 0;
  if (m.type === "user") {
    push(b, { station: "you", label: "your message", start: at, end: at, status: "ok" });
    b.faults = {};
    return;
  }
  if (m.type !== "assistant") return;
  const model = m.model?.id ?? null;
  if (b.model && model && model !== b.model) push(b, { station: "model", label: `${b.model} → ${model}`, start: at, end: at, status: "switch" });
  b.model = model ?? b.model;
  if (m.model) b.modelKey = `${m.model.providerID}/${m.model.id}`;
  b.step++;
  const done = m.time?.completed ?? null;
  push(b, { station: "model", label: `${b.model ?? "model"} · step ${b.step}`, start: at, end: done, status: done ? "ok" : "run" });
  const tk = m.tokens;
  if (tk) b.ctx = (tk.input ?? 0) + (tk.cache?.read ?? 0) + (tk.cache?.write ?? 0) || b.ctx;
  for (const c of m.content ?? []) {
    if (c.type !== "tool") continue;
    const st = c.state ?? {};
    const { station, label } = tool(c.name, st);
    const row = push(b, { station, label, start: c.time?.created ?? at, end: null, status: "run" });
    if (st.status === "completed") finish(b, row, Number(st.metadata?.exit ?? 0) !== 0 ? "err" : "ok", c.time?.completed ?? done ?? at);
    else if (st.status === "error") finish(b, row, /permission|reject|denied/i.test(JSON.stringify(st.error ?? "")) ? "block" : "err", c.time?.completed ?? done ?? at);
  }
}

const base = (p) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const MEMORY = /[\\/]\.claude[\\/].*[\\/]memory[\\/]|[\\/]memory[\\/]/i;

// Station and label for one OpenCode tool call.
function tool(name, st) {
  const input = st.input ?? {};
  switch (name) {
    case "shell": case "bash":
      return { station: shellStation(input.command), label: line(input.description || input.command) };
    case "read": case "write": case "edit": case "multiedit": case "patch": case "apply_patch": case "list": case "ls": {
      const path = input.filePath ?? input.file_path ?? input.path ?? "";
      return { station: MEMORY.test(path) ? "memory" : "files", label: line(`${name} ${base(path)}`) };
    }
    case "grep": case "glob":
      return { station: "files", label: line(`${name} ${input.pattern ?? ""}`) };
    case "webfetch": case "websearch": case "codesearch":
      return { station: "web", label: line(input.url ?? input.query ?? name) };
    case "task":
      return { station: "agents", label: line(input.description ?? input.prompt ?? "task") };
    case "skill":
      return { station: "skills", label: line(input.name ?? "skill") };
    case "todowrite": case "todoread": case "question":
      return { station: "you", label: name };
    case "execute": {
      // A script calling tools: the station of the first tool it called, the names of all of them.
      const calls = (st.metadata?.toolCalls ?? []).map((t) => String(t.tool ?? ""));
      const first = calls[0] ?? "";
      const station = /^memory\./.test(first) ? "memory" : /^(shell|bash)$/.test(first) ? "shell"
        : /^(read|write|edit|grep|glob|list)$/.test(first) ? "files" : /^web/.test(first) ? "web" : calls.length ? "shell" : "shell";
      return { station, label: line(calls.length ? [...new Set(calls)].join(", ") : "execute") };
    }
  }
  if (name.includes("_")) { const g = classify(`mcp__${name.replace("_", "__")}`, input); return g; }
  return { station: "shell", label: name };
}

function b64(s) {
  const bytes = [];
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += abc[(n >> 18) & 63] + abc[(n >> 12) & 63] + (i + 1 < bytes.length ? abc[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? abc[n & 63] : "=");
  }
  return out;
}
