import * as fs from "fs/promises";
import { home } from "herdr";
import { agentProcess, processes } from "./procs.js";
import { macFolder, sqlite, sqlText } from "./mac-data.js";

const database = () => `${home()}/.local/share/opencode/opencode.db`;
const MESSAGE_LIMIT = 120;

async function sessionTable() {
  const db = database();
  if (!await fs.exists(db)) return null;
  const rows = await sqlite(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session_v2', 'session')");
  if (rows.some((row) => row.name === "session_v2")) return "session_v2";
  if (rows.some((row) => row.name === "session")) return "session";
  return null;
}

export async function findMacSession(term, claimed) {
  const table = await sessionTable();
  if (!table) return null;
  const dirs = [...new Set([term.foreground?.cwd, term.cwd].map(macFolder).filter(Boolean))];
  if (!dirs.length) return null;

  const sessions = (await sqlite(database(), `SELECT id, directory, title, time_created AS started
    FROM ${table} WHERE parent_id IS NULL AND directory IN (${dirs.map(sqlText).join(", ")})
    ${table === "session_v2" ? "AND time_archived IS NULL" : ""} ORDER BY time_updated DESC LIMIT 80`))
    .filter((session) => !claimed.has(session.id));

  const argv = term.foreground?.argv ?? [];
  const sessionFlag = argv.findIndex((arg) => arg === "--session" || arg === "-s");
  const explicit = (sessionFlag < 0 ? null : argv[sessionFlag + 1])
    ?? argv.find((arg) => arg.startsWith("--session="))?.slice("--session=".length);
  let session = sessions.find((row) => row.id === explicit);

  if (!session) {
    const title = String(term.title ?? "").replace(/^[\s\u2800-\u28ff]+/u, "").replace(/^(?:IT2Code|OpenCode)\s*\|\s*/i, "").trim();
    const named = sessions.filter((row) => row.title === title);
    if (named.length === 1) session = named[0];
  }
  if (!session) {
    const process = agentProcess(await processes(), term, (p) => /^opencode(?!-pty)/.test(p.name));
    if (process?.created) {
      const fresh = sessions.filter((row) => row.started >= process.created - 5000 && row.started <= process.created + 5000);
      if (fresh.length === 1) session = fresh[0];
    }
  }
  return session ? { id: session.id, path: session.id } : null;
}

// Extract the fields the board uses; message text, outputs and attachments stay in the database.
const tool = (column) => `json_object(
  'type', 'tool', 'name', coalesce(json_extract(${column}, '$.name'), json_extract(${column}, '$.tool')),
  'time', coalesce(json_extract(${column}, '$.time'), json_object(
    'created', json_extract(${column}, '$.state.time.start'), 'completed', json_extract(${column}, '$.state.time.end'))),
  'state', json_object(
    'status', json_extract(${column}, '$.state.status'),
    'input', json_extract(${column}, '$.state.input'),
    'error', substr(json_extract(${column}, '$.state.error'), 1, 200),
    'metadata', json_object('exit', json_extract(${column}, '$.state.metadata.exit'),
      'toolCalls', json_extract(${column}, '$.state.metadata.toolCalls'))))
`;

export async function macMessages(id) {
  const table = await sessionTable();
  if (!table) return [];
  const v2 = table === "session_v2";
  const messages = v2 ? "session_message" : "message";
  const type = v2 ? "m.type" : "json_extract(m.data, '$.role')";
  const parts = v2
    ? `SELECT ${tool("c.value")} AS value FROM json_each(m.data, '$.content') c WHERE json_extract(c.value, '$.type') = 'tool'`
    : `SELECT ${tool("p.data")} AS value FROM part p WHERE p.message_id = m.id AND json_extract(p.data, '$.type') = 'tool' ORDER BY p.id`;
  const rows = await sqlite(database(), `SELECT ${type} AS type,
    coalesce(json_extract(m.data, '$.time'), json_object('created', m.time_created)) AS time,
    coalesce(json_extract(m.data, '$.model'), json_object(
      'id', json_extract(m.data, '$.modelID'), 'providerID', json_extract(m.data, '$.providerID'))) AS model,
    json_extract(m.data, '$.tokens') AS tokens,
    (SELECT json_group_array(json(value)) FROM (${parts})) AS tools
    FROM ${messages} m
    WHERE m.session_id = ${sqlText(id)} AND ${type} IN ('assistant', 'user')
    ORDER BY m.time_created DESC, m.id DESC LIMIT ${MESSAGE_LIMIT}`);
  const decode = (value) => typeof value === "string" ? JSON.parse(value) : value;
  return rows.reverse().map((row) => ({
    type: row.type, time: decode(row.time), model: decode(row.model), tokens: decode(row.tokens), content: decode(row.tools),
  }));
}
