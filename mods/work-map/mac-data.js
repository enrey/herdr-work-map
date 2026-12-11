import { exec } from "herdr";
import * as fs from "fs/promises";

export async function sqlite(path, sql) {
  const result = await exec("/usr/bin/sqlite3", ["-batch", "-readonly", "-json", "-cmd", ".timeout 2000", path, sql], { timeout: 5000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "Could not read the local session database.");
  return result.stdout.trim() ? JSON.parse(result.stdout) : [];
}

export const sqlText = (value) => "'" + String(value).replace(/'/g, "''") + "'";

export async function codexDatabase(home) {
  const dir = `${home}/.codex`;
  const files = await fs.readdir(dir).catch(() => []);
  const name = files.filter((file) => /^state_\d+\.sqlite$/.test(file))
    .sort((a, b) => Number(b.slice(6, -7)) - Number(a.slice(6, -7)))[0];
  return name ? `${dir}/${name}` : null;
}

export function macFolder(path) {
  let name = String(path ?? "");
  if (name.startsWith("file://")) {
    name = name.slice("file://".length);
    try { name = decodeURIComponent(name); } catch {}
  }
  return name.replace(/\/+$/, "") || (name.startsWith("/") ? "/" : "");
}
