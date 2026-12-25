#!/usr/bin/env node
// Data collector for the "usage-meter" Herdr mod. Writes to ~/.usage-meter/.
//   node collect.mjs claude [--then "<command>"]   statusLine of Claude Code -> claude.json
//   node collect.mjs agy    [--then "<command>"]   statusLine of Antigravity -> agy.json
//   node collect.mjs monitor                        CPU, memory -> sys.json; Codex logs -> codex.json;
//                                                   starts tokens.mjs every minute -> tokens.json
// Reads usage numbers only: no credentials. The only request is prices.mjs's public price list. Parts are based on Usage Glance
// (MIT, see THIRD-PARTY-NOTICES in the repository).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = process.env.USAGE_METER_DIR || path.join(os.homedir(), ".usage-meter");
const [mode, ...rest] = process.argv.slice(2);
const now = () => Math.floor(Date.now() / 1000);

function read(name) {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, name), "utf8")); } catch { return null; }
}

// Write to a temporary file, then rename, so the mod never reads a half-written file.
function write(name, data) {
  const tmp = path.join(DIR, `.${name}.${process.pid}.tmp`);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, path.join(DIR, name));
  } catch { try { fs.unlinkSync(tmp); } catch { } }
}

function seconds(v) {
  if (typeof v === "string") v = v.trim() !== "" && isFinite(Number(v)) ? Number(v) : Date.parse(v);
  if (typeof v !== "number" || !isFinite(v) || v <= 0) return null;
  return Math.floor(v > 1e12 ? v / 1000 : v);
}

// Several sessions take turns writing, and an idle one keeps sending old numbers. Numbers that
// changed since the same session last reported are fresh and always win, also when lower (limits
// can drop before the reset time). Repeated numbers are ignored. For a session seen for the first
// time, the later reset wins, then the higher usage.
function newer(old, cur) {
  if (!old || old.reset == null || cur.reset == null) return cur;
  if (Math.abs(cur.reset - old.reset) > 60) return cur.reset > old.reset ? cur : old;
  return cur.used >= old.used ? cur : old;
}

// Compares with this session's last report: "fresh", "same" or "new" (no earlier report). One file per session, so that sessions
// writing at the same moment do not lose each other's entry.
function compare(session, entries) {
  if (typeof session !== "string" || !/^[\w-]{1,100}$/.test(session)) return "new";
  const name = `session-${mode}-${session}.json`, cur = JSON.stringify(entries), old = read(name);
  if (old?.last === cur) return "same";
  write(name, { last: cur });
  if (old) return "fresh";
  try { // a new session: clear out those without a change for 14 days
    for (const n of fs.readdirSync(DIR)) {
      const p = path.join(DIR, n);
      if (/^session-.*\.json$/.test(n) && Date.now() - fs.statSync(p).mtimeMs > 14 * 864e5) fs.unlinkSync(p);
    }
  } catch { }
  return "new";
}

function record(name, entries, session) {
  entries = entries.filter(([, used]) => typeof used === "number" && used >= 0 && used <= 100);
  if (!entries.length) return;
  const state = compare(session, entries);
  const windows = { ...(read(name)?.windows ?? {}) };
  if (state === "same" && entries.every(([key]) => windows[key])) return;
  for (const [key, used, reset] of entries) {
    if (state === "same" && windows[key]) continue;
    const cur = { used: Math.round(used * 10) / 10, reset: seconds(reset) };
    windows[key] = state === "fresh" ? cur : newer(windows[key], cur);
  }
  write(name, { at: now(), windows });
}

function statusLine() {
  const input = fs.readFileSync(0);
  try {
    const j = JSON.parse(input.toString("utf8"));
    if (mode === "claude") {
      record("claude.json", Object.entries(j.rate_limits ?? {}).map(([k, w]) => [k, w?.used_percentage, w?.resets_at]), j.session_id);
    } else {
      record("agy.json", Object.entries(j.quota ?? {}).map(([k, q]) =>
        [k, typeof q?.remaining_fraction === "number" ? (1 - q.remaining_fraction) * 100 : null, q?.reset_time]), j.session_id);
    }
  } catch { /* never disturb the agent session */ }
  const next = rest[0] === "--then" ? rest[1] : null;
  if (!next) return;
  const r = spawnSync(next, { input, shell: true, timeout: 10000, windowsHide: true });
  if (r.stdout) process.stdout.write(r.stdout);
}

// The latest limits in the Codex session logs, searching back over up to 14 days with logs.
function codexLatest() {
  const root = path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "sessions");
  const dirs = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory())
        .map((e) => path.join(d, e.name)).sort().reverse();
    } catch { return []; }
  };
  let day = 0, best = null, extra = 1;
  for (const y of dirs(root)) for (const m of dirs(y)) for (const d of dirs(m)) {
    // Once found, check one more day: an older session can run past midnight.
    if (++day > 14 || (best && extra-- === 0)) return best;
    let files = [];
    try {
      files = fs.readdirSync(d).filter((n) => n.endsWith(".jsonl"))
        .map((n) => ({ f: path.join(d, n), t: fs.statSync(path.join(d, n)).mtimeMs }));
    } catch { }
    for (const { f } of files.sort((a, b) => b.t - a.t).slice(0, 6)) {
      const r = lastLimits(f);
      if (r && (!best || r.ms > best.ms)) best = r;
    }
  }
  return best;
}

function lastLimits(file) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, len = Math.min(size, 1 << 20), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    for (const line of buf.toString("utf8").split("\n").reverse()) {
      if (!line.includes('"rate_limits"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const rl = e?.payload?.rate_limits ?? e?.rate_limits;
      if (!rl || (rl.limit_id && rl.limit_id !== "codex") || (!rl.primary && !rl.secondary)) continue;
      return { ms: Date.parse(e.timestamp) || fs.fstatSync(fd).mtimeMs, rl };
    }
  } catch { } finally { if (fd != null) fs.closeSync(fd); }
  return null;
}

function codex() {
  const best = codexLatest();
  if (!best) return;
  const at = Math.floor(best.ms / 1000), windows = {};
  for (const w of [best.rl.primary, best.rl.secondary]) {
    if (typeof w?.used_percent !== "number") continue;
    const key = w.window_minutes === 300 ? "five_hour" : w.window_minutes === 10080 ? "seven_day" : `${w.window_minutes}m`;
    windows[key] = { used: w.used_percent, reset: seconds(w.resets_at) ?? (w.resets_in_seconds ? at + w.resets_in_seconds : null) };
  }
  write("codex.json", { at, windows });
}

// Runs for 9 minutes and exits (Herdr caps exec at 10 minutes); the mod starts it again.
// A heartbeat in sys.json keeps it to one monitor. A lock file left behind by a crash could
// stop the monitor from ever starting again.
function monitor() {
  const other = () => { const s = read("sys.json"); return s && s.pid !== process.pid && now() - s.at < 8; };
  if (other()) return;
  const cpu = () => os.cpus().reduce((a, { times: t }) => {
    a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a;
  }, { idle: 0, all: 0 });
  let prev = cpu();
  const end = Date.now() + (Number(process.env.USAGE_METER_RUN_MS) || 9 * 60 * 1000);
  const timer = setInterval(() => {
    if (Date.now() >= end || other()) { clearInterval(timer); clearInterval(slow); clearInterval(count); return; }
    const cur = cpu(), d = cur.all - prev.all;
    const pct = d > 0 ? (1 - (cur.idle - prev.idle) / d) * 100 : 0;
    prev = cur;
    write("sys.json", { at: now(), pid: process.pid, cpu: Math.round(pct), memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem() });
  }, 3000);
  const slow = setInterval(codex, 30000);
  codex();
  // In its own process: the first count takes a while and must not hold up CPU and memory.
  let counting = false;
  const tokens = () => {
    if (counting) return;
    counting = true;
    spawn(process.execPath, [fileURLToPath(new URL("./tokens.mjs", import.meta.url))], { stdio: "ignore", windowsHide: true })
      .on("error", () => { counting = false; }).on("exit", () => { counting = false; });
  };
  const count = setInterval(tokens, 60000);
  tokens();
}

if (mode === "monitor") monitor();
else if (mode === "claude" || mode === "agy") statusLine();
else { console.error("usage: collect.mjs claude|agy|monitor"); process.exitCode = 2; }
