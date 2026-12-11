// The board every agent's reader fills: rows for the feed, counts per station, the route, the model.
import * as fs from "fs/promises";

const KEEP = 200; // rows kept for the feed

export function emptyBoard(path) {
  return { path, read: 0, rows: [], tools: new Map(), steps: new Set(), counts: {}, faults: {},
    model: null, ctx: 0, limit: 0, step: 0, lastTs: 0, route: [] };
}

/** Adds a row. A transient row shows while it runs and is dropped when it ends: it is not counted. */
export function push(b, row) {
  b.rows.push(row);
  if (b.rows.length > KEEP) b.rows.splice(0, b.rows.length - KEEP);
  if (row.transient) return row;
  b.counts[row.station] = (b.counts[row.station] ?? 0) + 1;
  if (row.station !== "model") {
    // A station visited twice in a row counts once, as in lot-map.
    const last = b.route[b.route.length - 1];
    if (last && last.station === row.station) last.at = row.start;
    else b.route.push({ station: row.station, at: row.start });
    if (b.route.length > 8) b.route.shift();
  }
  return row;
}

export function drop(b, row) {
  const i = b.rows.lastIndexOf(row);
  if (i >= 0) b.rows.splice(i, 1);
}

export function finish(b, row, status, at) {
  row.end = at;
  row.status = status;
  if (status === "err" || status === "block") b.faults[row.station] = (b.faults[row.station] ?? 0) + 1;
}

export const line = (s, n = 80) => { const t = String(s ?? "").split("\n")[0].trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
export const ts = (d) => Date.parse(d.timestamp) || 0;

const TAIL = 2_000_000; // characters of a transcript read the first time

/** Feeds the lines added to the board's file since the last call to `onLine`. True when anything was read. */
export async function readNew(b, onLine, reset) {
  let text;
  try { text = await fs.readFile(b.path, "utf8"); } catch { return false; }
  if (text.length < b.read) reset(); // rewritten: start over
  const end = text.lastIndexOf("\n") + 1;
  if (end <= b.read) return false;
  // A huge transcript: the first read takes only its tail, from a line start; parsing all of it stalls the mod.
  if (!b.read && end > TAIL) b.read = text.indexOf("\n", end - TAIL) + 1;
  const chunk = text.slice(b.read, end);
  b.read = end;
  for (const l of chunk.split("\n")) {
    if (!l || l.includes('"type":"api-request')) continue; // Claude's big request copies
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    onLine(b, d);
  }
  return true;
}
