// Claude Code statusline: saves the subscription limits Claude Code passes in for the Work Map, prints them short.
// Setup is documented in the Work Map README.
import { writeFileSync, renameSync } from "node:fs";
import { homedir } from "node:os";

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  let d = {};
  try { d = JSON.parse(raw); } catch {}
  const rl = d.rate_limits ?? {};
  const win = (w) => (w && Number.isFinite(Number(w.used_percentage))
    ? { used: Number(w.used_percentage), resets: Number(w.resets_at) * 1000 || 0 } : null);
  const now = win(rl.five_hour), week = win(rl.seven_day);
  if (now) {
    const file = `${homedir()}/.claude/work-map-rate.json`;
    try { writeFileSync(file + ".tmp", JSON.stringify({ now, week, at: Date.now() })); renameSync(file + ".tmp", file); } catch {}
  }
  const left = (w) => `${Math.round(100 - w.used)}%`;
  const model = d.model?.display_name ?? "";
  process.stdout.write([model, now && `5h ${left(now)}`, week && `7d ${left(week)}`].filter(Boolean).join(" · "));
});
