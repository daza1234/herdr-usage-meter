#!/usr/bin/env node
// Counts the tokens each agent used and what they would cost at API prices (prices.mjs).
//   node tokens.mjs   reads what is new in the agents' own logs, writes ~/.usage-meter/tokens.json
// Claude Code: ~/.claude/projects. Codex: ~/.codex/sessions and archived_sessions, .jsonl and .jsonl.zst.
// Antigravity: ~/.gemini/antigravity*/conversations (SQLite, opened read-only).
// Grok: ~/.grok/agent-host/daemon-logs. Pi: ~/.pi/agent/sessions. Command Code: ~/.commandcode/projects.
// Kilo: ~/.local/share/kilo/kilo.db (SQLite, opened read-only).
// Keeps only counts per day and model, plus short hashes of request ids: never prompts or replies.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createHash } from "node:crypto";
import { openPrices } from "./prices.mjs";

const DIR = process.env.USAGE_METER_DIR || path.join(os.homedir(), ".usage-meter");
const STATE = "tokens-state.json", VERSION = 1;

const pad = (n) => String(n).padStart(2, "0");
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const daysAgo = (n) => { const d = new Date(); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime()); };

function write(name, data) {
  const tmp = path.join(DIR, `.${name}.${process.pid}.tmp`);
  fs.mkdirSync(DIR, { recursive: true });
  try {
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, path.join(DIR, name));
  } catch (e) { try { fs.unlinkSync(tmp); } catch { } throw e; }
}

const { price, refresh } = openPrices(DIR, write);

// files: how far each log was read. seen: request -> output tokens counted, by month.
// days: agent -> day -> model -> [input, cache write, 1-hour cache write, cache read, output].
let state;
try { state = JSON.parse(fs.readFileSync(path.join(DIR, STATE), "utf8")); } catch { }
if (state?.version !== VERSION) state = { version: VERSION, files: {}, seen: {}, days: {} };

// Requests are remembered for three calendar months. Older ones are never added, so a log that
// has to be read again cannot count twice. Their daily totals stay.
const first = new Date();
const CUTOFF = dayOf(new Date(first.getFullYear(), first.getMonth() - 2, 1, 12).getTime()).slice(0, 7);
for (const m of Object.keys(state.seen)) if (m < CUTOFF) delete state.seen[m];

// t: [input, cache write, 1-hour cache write, cache read, output], none counted twice.
function add(agent, id, ms, model, t, flags = "") {
  if (!(ms > 0) || !t.every((n) => Number.isFinite(n) && n >= 0)) return;
  const day = dayOf(ms), month = day.slice(0, 7);
  if (month < CUTOFF) return;
  const hash = createHash("sha1").update(`${agent}:${id}`).digest("base64").slice(0, 12);
  const home = Object.values(state.seen).find((m) => hash in m);
  if (home) { // a copy, or the same reply written again: only its output can have grown
    const more = t[4] - home[hash];
    if (more <= 0) return;
    home[hash] = t[4];
    t = [0, 0, 0, 0, more];
  } else (state.seen[month] ??= {})[hash] = t[4];
  const long = price(model)?.long;
  if (long && t[0] + t[1] + t[2] + t[3] > long.over) flags += "|long";
  const models = (state.days[agent] ??= {})[day] ??= {};
  const sum = models[model + flags] ??= [0, 0, 0, 0, 0];
  t.forEach((n, i) => { sum[i] += n; });
}

function claude(line) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return;
  let j;
  try { j = JSON.parse(line); } catch { return; }
  const u = j.message?.usage, model = j.message?.model;
  if (j.type !== "assistant" || !u || !model || model === "<synthetic>") return;
  // Some replies are logged with zeros here and the real numbers only under iterations.
  const empty = !u.input_tokens && !u.cache_creation_input_tokens && !u.cache_read_input_tokens && !u.output_tokens;
  const t = [0, 0, 0, 0, 0];
  for (const p of empty && u.iterations?.length ? u.iterations : [u]) {
    const written = p.cache_creation_input_tokens ?? 0, hour = Math.min(written, p.cache_creation?.ephemeral_1h_input_tokens ?? 0);
    [p.input_tokens ?? 0, written - hour, hour, p.cache_read_input_tokens ?? 0, p.output_tokens ?? 0].forEach((n, i) => { t[i] += n; });
  }
  add("claude", `${j.message.id}:${j.requestId}`, Date.parse(j.timestamp), model, t,
    (u.speed === "fast" ? "|fast" : "") + (u.inference_geo === "us" ? "|us" : ""));
}

function codex(line, file) {
  const turn = line.includes('"turn_context"');
  if (!turn && !line.includes('"token_count"')) return;
  let j;
  try { j = JSON.parse(line); } catch { return; }
  if (j.type === "turn_context") { file.model = j.payload?.model ?? file.model; return; }
  const all = j.payload?.info?.total_token_usage, u = j.payload?.info?.last_token_usage;
  if (j.payload?.type !== "token_count" || !all || !u) return;
  // A forked session starts with its parent's events under new times, so the running totals
  // identify a request and the time does not.
  const cached = u.cached_input_tokens ?? 0, written = u.cache_write_input_tokens ?? 0;
  add("codex", [all.input_tokens, all.output_tokens, u.input_tokens, u.output_tokens].join(), Date.parse(j.timestamp),
    file.model ?? "unknown", [Math.max(0, u.input_tokens - cached - written), written, 0, cached, u.output_tokens]);
}

// Grok's own usage.json only covers the last calls of a turn. Its daemon log has every call, without
// a time or an id: the time is when the log was last written, and the numbers identify the call.
function grok(line, file, f, mtime) {
  const at = line.indexOf("Setting token details for client token ring {");
  if (at < 0) return;
  let u;
  try { u = JSON.parse(line.slice(line.indexOf("{", at))); } catch { return; }
  const cached = u.cacheReadTokens ?? 0, written = u.cacheWriteTokens ?? 0;
  add("grok", [path.basename(f), u.usedTokens, u.inputTokens, u.outputTokens, cached].join(), mtime,
    u.modelName ?? "unknown", [Math.max(0, u.inputTokens - cached - written), written, 0, cached, u.outputTokens]);
}

// Forked sessions repeat entries with their id and time.
function pi(line) {
  if (!line.includes('"usage"')) return;
  let j;
  try { j = JSON.parse(line); } catch { return; }
  const u = j.message?.usage;
  if (j.type !== "message" || j.message.role !== "assistant" || !u) return;
  const written = u.cacheWrite ?? 0, hour = Math.min(written, u.cacheWrite1h ?? 0);
  add("pi", `${j.id}:${j.timestamp}`, Date.parse(j.timestamp), j.message.model ?? "unknown",
    [u.input ?? 0, written - hour, hour, u.cacheRead ?? 0, u.output ?? 0]);
}

// Here the input count includes what was cached.
function commandCode(line) {
  if (!line.includes('"usage"')) return;
  let j;
  try { j = JSON.parse(line); } catch { return; }
  const u = j.usage;
  if (j.type !== "message" || j.message?.role !== "assistant" || !u) return;
  const cached = u.cacheReadTokens ?? 0, written = u.cacheWriteTokens ?? 0, hour = Math.min(written, u.cacheWriteTokens1h ?? 0);
  add("command-code", `${j.id}:${j.timestamp}`, Date.parse(j.timestamp), j.model ?? "unknown",
    [Math.max(0, (u.inputTokens ?? 0) - cached - written), written - hour, hour, cached, u.outputTokens ?? 0]);
}

function walk(root, test) {
  try {
    return fs.readdirSync(root, { recursive: true }).filter((f) => test.test(f)).map((f) => path.join(root, f));
  } catch { return []; }
}

async function logs(agent, files, parse) {
  for (const f of files) {
    const packed = f.endsWith(".zst");
    if (packed && !zlib.createZstdDecompress) continue; // needs Node 22.15 or later
    let st;
    try { st = fs.statSync(f); } catch { continue; }
    // Codex moves sessions to the archive, so its logs go by file name.
    const key = `${agent}:${agent === "codex" ? path.basename(f) : f}`;
    let file = state.files[key];
    if (file && file.size === st.size && file.mtime === st.mtimeMs) continue;
    if (!file || packed || st.size < file.at) file = { at: 0 };
    try {
      let input = fs.createReadStream(f, { start: file.at, end: Math.max(file.at, st.size - 1), highWaterMark: 1 << 20 });
      if (packed) {
        const source = input;
        input = zlib.createZstdDecompress();
        source.on("error", (e) => input.destroy(e)).pipe(input);
      }
      let parts = [], used = 0;
      for await (const chunk of input) {
        const end = chunk.lastIndexOf(10);
        if (end < 0) { parts.push(chunk); continue; }
        const block = Buffer.concat([...parts, chunk.subarray(0, end + 1)]);
        parts = [chunk.subarray(end + 1)];
        used += block.length;
        // Only ASCII fields are needed, and latin1 decodes faster.
        for (const line of block.toString("latin1").split("\n")) parse(line, file, f, st.mtimeMs);
      }
      // An unfinished last line is read again next time.
      state.files[key] = { ...file, at: packed ? 0 : file.at + used, size: st.size, mtime: st.mtimeMs };
    } catch { /* try again on the next run */ }
    save();
  }
}

// Just enough protobuf: [field, number or bytes].
function decode(b) {
  const out = [];
  let i = 0;
  const varint = () => {
    for (let r = 0, m = 1; ; m *= 128) {
      if (i >= b.length) throw new Error("truncated");
      const c = b[i++];
      r += (c & 127) * m;
      if (c < 128) return r;
    }
  };
  while (i < b.length) {
    const k = varint(), field = Math.floor(k / 8), type = k % 8;
    if (type === 0) out.push([field, varint()]);
    else if (type === 2) { const n = varint(); out.push([field, b.subarray(i, i + n)]); i += n; }
    else if (type === 1) i += 8;
    else if (type === 5) i += 4;
    else throw new Error("unknown wire type");
  }
  return out;
}
const field = (m, n) => m.find((x) => x[0] === n)?.[1];
const text = (b) => (b instanceof Uint8Array ? Buffer.from(b).toString("utf8") : "");
const number = (n) => (typeof n === "number" ? n : 0);

// "Gemini 4 Neon (High)", "Gemini Neon (High)" -> gemini-4-neon. Internal names such as
// gemini-flash-worker-agy say less than the name shown to the user.
function agyModel(id, shown) {
  const inner = /^Orchestrator \((\w+)\)/.exec(shown)?.[1];
  const name = (inner ? `Gemini ${inner}` : shown.replace(/\s*\(.*$/, "")).toLowerCase().replace(/\s+/g, "-");
  if (name.startsWith("gemini")) return name.replace(/^gemini-(?=[a-z])/, "gemini-4-");
  return id || name || "unknown";
}

// null when this Node has no SQLite (before 22.13).
async function sqlite() {
  process.removeAllListeners("warning"); // node:sqlite is marked experimental in some versions
  try { return (await import("node:sqlite")).DatabaseSync; } catch { return null; }
}
const stamp = (f) => [f, `${f}-wal`].map((p) => { try { const s = fs.statSync(p); return `${s.size}:${s.mtimeMs}`; } catch { return ""; } }).join();

async function kilo() {
  const f = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "kilo", "kilo.db");
  const mark = stamp(f), key = `kilo:${f}`, old = state.files[key];
  if (!fs.existsSync(f) || old?.mark === mark) return;
  const Database = await sqlite();
  if (!Database) return;
  let db;
  try {
    db = new Database(f, { readOnly: true });
    let at = old?.at ?? 0;
    for (const { time_updated, data } of db.prepare("SELECT time_updated, data FROM message WHERE time_updated >= ? ORDER BY time_updated").iterate(at)) {
      at = time_updated;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      const u = j.tokens;
      // A message without an end is still being written. It comes back with a later time.
      if (j.role !== "assistant" || !u || !j.time?.completed) continue;
      // Forks copy messages under new ids, so the times identify a reply. Reasoning is counted apart from output.
      add("kilo", `${j.time.created}:${j.time.completed}`, j.time.created, j.modelID ?? "unknown",
        [u.input ?? 0, u.cache?.write ?? 0, 0, u.cache?.read ?? 0, (u.output ?? 0) + (u.reasoning ?? 0)]);
    }
    state.files[key] = { at, mark };
  } catch { /* busy or a new format: try again on the next run */ } finally { try { db?.close(); } catch { } }
  save();
}

async function agy() {
  const files = ["antigravity-cli", "antigravity"]
    .flatMap((a) => walk(path.join(os.homedir(), ".gemini", a, "conversations"), /\.db$/));
  if (!files.length) return;
  const Database = await sqlite();
  if (!Database) return;
  for (const f of files) {
    const mark = stamp(f), key = `agy:${f}`, old = state.files[key];
    if (old?.mark === mark) continue;
    let db;
    try {
      db = new Database(f, { readOnly: true });
      let at = old?.at ?? 0;
      const times = new Map();
      for (const { metadata } of db.prepare("SELECT metadata FROM steps WHERE metadata IS NOT NULL").iterate()) {
        try {
          const m = decode(metadata), u = field(m, 9), t = field(m, 1);
          if (u && t) times.set(text(field(decode(u), 7)), number(field(decode(t), 1)) * 1000);
        } catch { }
      }
      for (const { idx, data } of db.prepare("SELECT idx, data FROM gen_metadata WHERE idx >= ? ORDER BY idx").iterate(at)) {
        let u, gen, id;
        try { gen = decode(field(decode(data), 1)); u = decode(field(gen, 4)); id = text(field(u, 7)); } catch { continue; }
        if (!id) continue; // no reply yet, or it failed
        add("agy", id, times.get(id) ?? fs.statSync(f).mtimeMs, agyModel(text(field(gen, 19)), text(field(gen, 21))),
          [number(field(u, 2)), number(field(u, 4)), 0, number(field(u, 5)), number(field(u, 3))]);
        at = idx;
      }
      state.files[key] = { at, mark };
    } catch { /* busy or a new format: try again on the next run */ } finally { try { db?.close(); } catch { } }
    save();
  }
}

function cost(bucket, day, t) {
  const [model, ...flags] = bucket.split("|"), p = price(model);
  if (!p) return null;
  let rates = flags.includes("long") ? p.long.rates : p.rates;
  for (const [from, r] of Object.entries(p.from ?? {})) if (day >= from) rates = r;
  const factor = (flags.includes("fast") ? 2 : 1) * (flags.includes("us") ? 1.1 : 1);
  return t.reduce((a, n, i) => a + n * rates[i], 0) / 1e6 * factor;
}

function report() {
  const agents = {}, today = daysAgo(0), month = daysAgo(29);
  for (const [agent, days] of Object.entries(state.days)) {
    const total = (from) => {
      const r = { input: 0, cached: 0, output: 0, cost: 0, unpriced: 0, models: {} };
      for (const [day, buckets] of Object.entries(days)) {
        if (day < from) continue;
        for (const [bucket, t] of Object.entries(buckets)) {
          const c = cost(bucket, day, t), n = t.reduce((a, b) => a + b, 0), name = bucket.split("|")[0];
          const m = r.models[name] ??= { tokens: 0, cost: c === null ? null : 0 };
          r.input += t[0] + t[1] + t[2]; r.cached += t[3]; r.output += t[4];
          m.tokens += n;
          if (c === null) r.unpriced += n; else { r.cost += c; m.cost += c; }
        }
      }
      return r;
    };
    agents[agent] = { since: Object.keys(days).sort()[0], today: total(today), month: total(month), all: total("") };
  }
  return { at: Math.floor(Date.now() / 1000), day: today, agents };
}

// The first run reads every log. Saving as it goes lets a stopped run continue where it was.
let saved = Date.now();
function save(now) {
  if (!now && Date.now() - saved < 5000) return;
  write(STATE, state);
  write("tokens.json", report());
  saved = Date.now();
}

try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { }
const before = JSON.stringify(state);
await logs("claude", walk(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects"), /\.jsonl$/), claude);
const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
await logs("codex", ["sessions", "archived_sessions"].flatMap((d) => walk(path.join(codexHome, d), /\.jsonl(\.zst)?$/)), codex);
await logs("grok", walk(path.join(process.env.GROK_HOME || path.join(os.homedir(), ".grok"), "agent-host", "daemon-logs"), /\.log$/), grok);
await logs("pi", walk(path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"), "sessions"), /\.jsonl$/), pi);
await logs("command-code", walk(path.join(os.homedir(), ".commandcode", "projects"), /^(?!.*\.(checkpoints|prompts)\.).*\.jsonl$/), commandCode);
await kilo();
await agy();
if (JSON.stringify(state) !== before) save(true); else write("tokens.json", report());
if (await refresh(daysAgo(0))) write("tokens.json", report());
