// Local process and Codex session metadata, cached for a few seconds.
import { exec, appHome, home, window } from "herdr";
import { codexDatabase, sqlite, sqlText } from "./mac-data.js";

export const mac = () => window()?.platform === "macos";

const SCRIPT = () => `${appHome()}/mods/work-map/win.ps1`;
// Shared by every load of the mod: a reload never starts a second listing while one runs.
const cache = (globalThis.__workMapProcs ??= {});

async function cached(what, ttl, read) {
  const c = cache[what];
  if (c && Date.now() - c.at < ttl) return c.value;
  if (c?.pending) return c.pending;
  const pending = read();
  cache[what] = { ...c, pending };
  try {
    const value = await pending;
    cache[what] = { at: Date.now(), value };
    return value;
  } catch (e) {
    cache[what] = c;
    throw e;
  }
}

function windowsLines(what) {
  return exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT(), what], { timeout: 30000 })
    .then((r) => r.stdout.split(/\r?\n/).filter(Boolean));
}

async function macProcesses() {
  const result = await exec("/usr/bin/env", ["LC_ALL=C", "/bin/ps", "-axo", "pid=,ppid=,lstart=,comm="], { timeout: 5000 });
  if (result.code !== 0) throw new Error("Could not read the macOS process table.");
  const processes = new Map();
  for (const row of result.stdout.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d+:\d+:\d+\s+\d{4})\s+(.+)$/.exec(row);
    if (!m) continue;
    const [, pid, ppid, started, command] = m;
    const name = command.split("/").pop().toLowerCase();
    processes.set(Number(pid), { ppid: Number(ppid), created: Date.parse(started) || 0, name });
  }
  return processes;
}

/** Map pid → { ppid, created, name }. */
export function processes() {
  return cached("procs", 4000, async () => {
    if (mac()) return macProcesses();
    const processes = new Map();
    for (const row of await windowsLines("procs")) {
      const [pid, ppid, created, ...name] = row.split(" ");
      processes.set(Number(pid), { ppid: Number(ppid), created: Number(created), name: name.join(" ").toLowerCase() });
    }
    return processes;
  });
}

/** Prefer the terminal's foreground process over other agents in the same shell. */
export function agentProcess(procs, term, match) {
  for (const pid of [term.foreground?.pid, term.pid]) {
    const info = procs.get(pid);
    if (info && match(info)) return { pid, ...info };
  }
  return term.pid ? descendants(procs, term.pid).find(match) : undefined;
}

/** Processes under `root` (the terminal's own pid included), nearest first. */
export function descendants(procs, root) {
  const out = [], queue = [root];
  while (queue.length) {
    const p = queue.shift();
    for (const [pid, info] of procs) if (info.ppid === p && pid !== p) { out.push({ pid, ...info }); queue.push(pid); }
  }
  return out;
}

/** Is `pid` under `root`? */
export function under(procs, pid, root) {
  for (let p = pid, i = 0; p && i < 16; p = procs.get(p)?.ppid, i++) if (p === root) return true;
  return false;
}

/** The rollout of one Codex session by id, however old. */
export async function codexRollout(id) {
  if (!/^[0-9a-f-]{20,}$/i.test(id)) return null;
  if (mac()) {
    const db = await codexDatabase(home());
    if (!db) return null;
    const [row] = await sqlite(db, `SELECT rollout_path AS path FROM threads WHERE id = ${sqlText(id)}`);
    return validRollout(row?.path) ? row.path : null;
  }
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT(), "codexpath", id], { timeout: 30000 });
  return r.stdout.trim().split(/\r?\n/)[0] || null;
}

function validRollout(path) {
  const root = `${home()}/.codex`;
  return typeof path === "string" && !path.includes("/../") &&
    (path.startsWith(`${root}/sessions/`) || path.startsWith(`${root}/archived_sessions/`)) &&
    /\/rollout-[^/]+\.jsonl$/.test(path);
}

/** Recent Codex rollouts: { modified, path, cwd, started }. */
export function codexRollouts() {
  return cached("codex", 5000, async () => {
    if (mac()) {
      const db = await codexDatabase(home());
      if (!db) return [];
      const rows = await sqlite(db, `SELECT updated_at * 1000 AS modified, rollout_path AS path, cwd,
        created_at * 1000 AS started FROM threads WHERE archived = 0
        ORDER BY updated_at DESC LIMIT 80`);
      return rows.filter((row) => validRollout(row.path));
    }
    return (await windowsLines("codex")).map((row) => {
      const [modified, path, cwd, ts] = row.split("\t");
      let dir = "";
      try { dir = JSON.parse(`"${cwd}"`); } catch { dir = cwd; }
      return { modified: Number(modified), path, cwd: dir, started: Date.parse(ts) || 0 };
    });
  });
}
