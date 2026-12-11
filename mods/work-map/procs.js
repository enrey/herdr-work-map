// The process table and Codex's recent sessions, from win.ps1, each cached for a few seconds.
import { exec, appHome } from "herdr";

const SCRIPT = () => `${appHome()}/mods/work-map/win.ps1`;
// Shared by every load of the mod: a reload never starts a second listing while one runs.
const cache = (globalThis.__workMapProcs ??= {});

async function run(what, ttl) {
  const c = cache[what];
  if (c && Date.now() - c.at < ttl) return c.value;
  if (c?.pending) return c.pending;
  const pending = exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT(), what], { timeout: 30000 })
    .then((r) => r.stdout.split(/\r?\n/).filter(Boolean));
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

/** Map pid → { ppid, created, name }. */
export async function processes() {
  const m = new Map();
  for (const l of await run("procs", 4000)) {
    const [pid, ppid, created, ...name] = l.split(" ");
    m.set(Number(pid), { ppid: Number(ppid), created: Number(created), name: name.join(" ").toLowerCase() });
  }
  return m;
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
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT(), "codexpath", id], { timeout: 30000 });
  return r.stdout.trim().split(/\r?\n/)[0] || null;
}

/** Recent Codex rollouts: { modified, path, cwd, started }. */
export async function codexRollouts() {
  return (await run("codex", 5000)).map((l) => {
    const [modified, path, cwd, ts] = l.split("\t");
    let dir = "";
    try { dir = JSON.parse(`"${cwd}"`); } catch { dir = cwd; }
    return { modified: Number(modified), path, cwd: dir, started: Date.parse(ts) || 0 };
  });
}
