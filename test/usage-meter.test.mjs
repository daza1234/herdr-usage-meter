import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { merge, openPrices, rates } from "../mods/usage-meter/prices.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const collect = path.join(root, "mods/usage-meter/collect.mjs");
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-meter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: "", CODEX_HOME: path.join(dir, ".codex"), GROK_HOME: path.join(dir, ".grok"), XDG_DATA_HOME: "", PI_CODING_AGENT_DIR: "",
    HERDR_APP_HOME: path.join(dir, "herdr"), USAGE_METER_DIR: path.join(dir, "data"), USAGE_METER_RUN_MS: "3500", USAGE_METER_OFFLINE: "1" };
  const node = (args, input = "") => spawnSync(process.execPath, args, { env, input, encoding: "utf8" });
  return { dir, node, data: (n) => json(path.join(dir, "data", `${n}.json`)) };
}
const claude = (used, reset) => JSON.stringify({ rate_limits: { five_hour: { used_percentage: used, resets_at: reset } } });

test("an idle session cannot lower the usage of the same window", (t) => {
  const s = sandbox(t);
  s.node([collect, "claude"], claude(40, 2000000000));
  s.node([collect, "claude"], claude(10, 2000000000));
  assert.deepEqual(s.data("claude").windows.five_hour, { used: 40, reset: 2000000000 });
  s.node([collect, "claude"], claude(3, 2000018000));
  assert.equal(s.data("claude").windows.five_hour.used, 3);
});

test("a limit that drops before its reset time is shown, and idle sessions cannot bring the old number back", (t) => {
  const s = sandbox(t);
  const send = (session_id, five, seven) => {
    s.node([collect, "claude"], JSON.stringify({ session_id, rate_limits: {
      five_hour: { used_percentage: five, resets_at: 2000000000 }, seven_day: { used_percentage: seven, resets_at: 2000400000 } } }));
    const w = s.data("claude").windows;
    return [w.five_hour.used, w.seven_day.used];
  };
  assert.deepEqual(send("idle", 5, 83), [5, 83]);
  assert.deepEqual(send("active", 5, 6), [5, 83]); // first report: not yet known to be fresh
  assert.deepEqual(send("active", 6, 6), [6, 6]);
  assert.deepEqual(send("idle", 5, 83), [6, 6]);
  assert.deepEqual(send("active", 7, 7), [7, 7]);
  assert.deepEqual(send("idle", 8, 7), [8, 7]);
  fs.rmSync(path.join(s.dir, "data", "claude.json"));
  assert.deepEqual(send("active", 7, 7), [7, 7]);
});

test("bad input is ignored and the previous status line still runs", (t) => {
  const s = sandbox(t);
  const r = s.node([collect, "claude", "--then", "echo kept"], "not json");
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), "kept");
  assert.equal(fs.existsSync(path.join(s.dir, "data", "claude.json")), false);
});

test("Antigravity's remaining quota becomes usage", (t) => {
  const s = sandbox(t);
  s.node([collect, "agy"], JSON.stringify({ quota: { "gemini-5h": { remaining_fraction: 0.92, reset_time: "2033-05-18T03:33:20Z" } } }));
  assert.deepEqual(s.data("agy").windows["gemini-5h"], { used: 8, reset: 2000000000 });
});

test("the monitor reads Codex logs and samples the machine", (t) => {
  const s = sandbox(t);
  const day = path.join(s.dir, ".codex/sessions/2026/01/02");
  fs.mkdirSync(day, { recursive: true });
  fs.writeFileSync(path.join(day, "rollout-a.jsonl"), JSON.stringify({ timestamp: "2026-01-02T00:00:00Z",
    payload: { rate_limits: { primary: { used_percent: 12, window_minutes: 300, resets_at: 2000000000 } } } }) + "\n");
  assert.equal(s.node([collect, "monitor"]).status, 0);
  assert.deepEqual(s.data("codex").windows.five_hour, { used: 12, reset: 2000000000 });
  assert.ok(s.data("sys").memTotal > 0);
});

test("the installer adds one block, keeps the source layout and the old status line", (t) => {
  const s = sandbox(t);
  const layouts = path.join(s.dir, "herdr/layouts");
  fs.mkdirSync(layouts, { recursive: true });
  fs.mkdirSync(path.join(s.dir, ".claude"));
  const main = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [{ id: "agents" }, { id: "sidebar-footer", size: { px: 32 } }] },
    { id: "work", type: "column", children: [{ id: "tabs" }, { id: "work-bottom", type: "row", size: { px: 8 } }] }] };
  fs.writeFileSync(path.join(layouts, "main.json"), JSON.stringify(main));
  const settings = path.join(s.dir, ".claude/settings.json");
  fs.writeFileSync(settings, JSON.stringify({ model: "x", statusLine: { type: "command", command: "mine.sh" } }));
  for (let i = 0; i < 2; i++) assert.equal(s.node([path.join(root, "install.mjs"), "--claude", "--lang", "id"]).status, 0);
  const side = json(path.join(layouts, "usage-meter.json")).children[0].children;
  assert.deepEqual(side.map((c) => c.id), ["agents", "usage-meter", "sidebar-footer"]);
  assert.deepEqual(side[1].content, { mod: "usage-meter", props: { lang: "id" } });
  const bar = json(path.join(layouts, "usage-meter.json")).children[1].children;
  assert.deepEqual(bar.map((c) => c.id), ["tabs", "usage-bar"]);
  assert.deepEqual([bar[1].size, bar[1].content.props], [{ px: 32 }, { part: "bar", lang: "id" }]);
  assert.deepEqual(json(path.join(layouts, "main.json")), main);
  const after = json(settings);
  assert.equal(after.model, "x");
  assert.match(after.statusLine.command, /collect\.mjs" claude --then "mine\.sh"$/);
  assert.equal(s.node([path.join(root, "install.mjs"), "--layout", "main"]).status, 1);
});

const tokens = path.join(root, "mods/usage-meter/tokens.mjs");
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const put = (s, name, lines) => {
  const f = path.join(s.dir, name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l) + "\n")).join(""));
  return f;
};

test("Claude tokens: each reply counts once, copies and partial lines included", (t) => {
  const s = sandbox(t);
  const reply = (id, output, model = "claude-opus-5-6") => ({ type: "assistant", timestamp: new Date().toISOString(), requestId: `r${id}`,
    message: { id, model, usage: { input_tokens: 1000, cache_creation_input_tokens: 3000, cache_creation: { ephemeral_1h_input_tokens: 2000 }, cache_read_input_tokens: 10000, output_tokens: output } } });
  const second = JSON.stringify(reply("b", 100, "some-new-model"));
  const f = put(s, ".claude/projects/p/one.jsonl", [reply("a", 10), reply("a", 500), second.slice(0, 80)]);
  put(s, ".claude/projects/p/copy.jsonl", [reply("a", 500), reply("s", 9, "<synthetic>")]);
  s.node([tokens]);
  let u = s.data("tokens").agents.claude.today;
  assert.deepEqual([u.input, u.cached, u.output, u.unpriced], [4000, 10000, 500, 0]);
  near(u.cost, (1000 * 4 + 1000 * 5 + 2000 * 8 + 10000 * 0.2 + 500 * 20) / 1e6);
  fs.appendFileSync(f, second.slice(80) + "\n");
  for (let i = 0; i < 2; i++) s.node([tokens]);
  u = s.data("tokens").agents.claude.today;
  assert.deepEqual([u.output, u.unpriced], [600, 14100]);
  fs.rmSync(f); // totals outlive the logs
  s.node([tokens]);
  assert.equal(s.data("tokens").agents.claude.all.output, 600);
});

test("Claude tokens: numbers logged only under iterations are used", (t) => {
  const s = sandbox(t);
  const zero = { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 599 } };
  put(s, ".claude/projects/p/a.jsonl", [{ type: "assistant", timestamp: new Date().toISOString(), requestId: "r", message: { id: "m", model: "claude-sonnet-5-5",
    usage: { ...zero, iterations: [{ type: "message", input_tokens: 2, output_tokens: 1153, cache_read_input_tokens: 230562, cache_creation_input_tokens: 599, cache_creation: { ephemeral_1h_input_tokens: 599 } }] } } }]);
  s.node([tokens]);
  const u = s.data("tokens").agents.claude.today;
  assert.deepEqual([u.input, u.cached, u.output], [601, 230562, 1153]);
});

test("Codex tokens: compressed logs, forks and the long-context price", (t) => {
  const s = sandbox(t);
  const turn = { type: "turn_context", payload: { model: "gpt-6.2-sol" } };
  const event = (total, input, cached, output, ms = 0) => ({ timestamp: new Date(Date.now() - ms).toISOString(), payload: { type: "token_count", info: {
    total_token_usage: { input_tokens: total, output_tokens: output, total_tokens: total + output },
    last_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } } });
  const f = put(s, ".codex/sessions/2026/01/02/rollout-a.jsonl", [turn, event(1000, 1000, 400, 50, 5), event(1000, 1000, 400, 50)]);
  put(s, ".codex/sessions/2026/01/02/rollout-fork.jsonl", [turn, event(1000, 1000, 400, 50), event(301000, 300000, 0, 10)]);
  s.node([tokens]);
  const check = () => {
    const u = s.data("tokens").agents.codex.all;
    assert.deepEqual([u.input, u.cached, u.output], [300600, 400, 60]);
    near(u.cost, (600 * 2 + 400 * 0.1 + 50 * 10 + 300000 * 4 + 10 * 15) / 1e6);
  };
  check();
  if (!zlib.zstdCompressSync) return;
  fs.writeFileSync(`${f}.zst`, zlib.zstdCompressSync(fs.readFileSync(f)));
  fs.rmSync(f);
  s.node([tokens]);
  check();
  fs.rmSync(path.join(s.dir, "data"), { recursive: true }); // and from the compressed log alone
  s.node([tokens]);
  check();
});

test("Antigravity tokens come from its conversation databases", async (t) => {
  let sqlite;
  try { sqlite = await import("node:sqlite"); } catch { return t.skip("needs node:sqlite"); }
  const s = sandbox(t);
  const varint = (n) => { const o = []; while (n > 127) { o.push((n % 128) | 128); n = Math.floor(n / 128); } return Buffer.from([...o, n]); };
  const pb = (...fields) => Buffer.concat(fields.flatMap(([k, v]) => (typeof v === "number" ? [varint(k * 8), varint(v)]
    : [varint(k * 8 + 2), varint(Buffer.from(v).length), Buffer.from(v)])));
  const usage = pb([2, 1000], [3, 200], [5, 5000], [7, "reply-1"]);
  const f = path.join(s.dir, ".gemini/antigravity-cli/conversations/c.db");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new sqlite.DatabaseSync(f);
  db.exec("CREATE TABLE steps (idx integer, metadata blob); CREATE TABLE gen_metadata (idx integer, data blob)");
  db.prepare("INSERT INTO steps VALUES (0, ?)").run(pb([1, pb([1, Math.floor(Date.now() / 1000)])], [9, usage]));
  db.prepare("INSERT INTO gen_metadata VALUES (0, ?)").run(pb([1, pb([4, usage], [19, "gemini-flash-worker-agy"], [21, "Gemini Neon (High)"])]));
  db.close();
  for (let i = 0; i < 2; i++) s.node([tokens]);
  const u = s.data("tokens").agents.agy.today;
  assert.deepEqual([u.input, u.cached, u.output, Object.keys(u.models)], [1000, 5000, 200, ["gemini-4-neon"]]);
  near(u.cost, (1000 * 3 + 5000 * 0.15 + 200 * 15) / 1e6);
});

test("Grok tokens come from every call in its daemon log, counted once", (t) => {
  const s = sandbox(t);
  const call = (input, cached, output) => `debug @anysphere/agent: Setting token details for client token ring ${JSON.stringify({ modelName: "grok-4.7", usedTokens: input + output, inputTokens: input, outputTokens: output, cacheReadTokens: cached, cacheWriteTokens: 0 })}\n`;
  const f = path.join(s.dir, ".grok/agent-host/daemon-logs/daemon-1-a.log");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, "@anysphere/agent: Running step {}\n" + call(1000, 400, 50));
  s.node([tokens]);
  fs.appendFileSync(f, call(300000, 200000, 10));
  s.node([tokens]); s.node([tokens]);
  const u = s.data("tokens").agents.grok.today;
  assert.deepEqual([u.input, u.cached, u.output, u.unpriced], [100600, 200400, 60, 0]);
  near(u.cost, (600 * 2 + 400 * 0.5 + 50 * 6 + 100000 * 4 + 200000 * 1 + 10 * 12) / 1e6);
});

test("the public price list fills in missing models and never replaces a checked price", async (t) => {
  assert.deepEqual(rates({ input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 }), [2, 2.5, 4, 0.2, 10]);
  assert.deepEqual(rates({ input: 1, output: 3 }), [1, 1, 1, 1, 3]);
  for (const c of [undefined, { input: 0, output: 0 }, { input: "1", output: 2 }, { input: -1, output: 2 }]) assert.equal(rates(c), null);

  const list = (input) => ({ openai: { models: { "new-model": { cost: { input, output: 10, tiers: [{ input: 8, output: 20, tier: { type: "context", size: 1000 } }] } }, "gpt-6-luna": { cost: { input: 99, output: 99 } } } } });
  let m = merge({}, list(2), "2026-01-01");
  assert.deepEqual(m, { "new-model": { rates: [2, 2, 2, 2, 10], long: { over: 1000, rates: [8, 8, 8, 8, 20] } } });
  assert.deepEqual(merge(m, list(2), "2026-01-02"), m);
  m = merge(m, list(3), "2026-01-03");
  assert.deepEqual([m["new-model"].rates[0], m["new-model"].from], [2, { "2026-01-03": [3, 3, 3, 3, 10] }]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-meter-"));
  const real = globalThis.fetch, off = process.env.USAGE_METER_OFFLINE;
  t.after(() => { globalThis.fetch = real; if (off !== undefined) process.env.USAGE_METER_OFFLINE = off; fs.rmSync(dir, { recursive: true, force: true }); });
  delete process.env.USAGE_METER_OFFLINE;
  const write = (n, d) => fs.writeFileSync(path.join(dir, n), JSON.stringify(d));
  let calls = 0, answer = () => new Response(JSON.stringify(list(2)), { headers: { etag: "x" } });
  globalThis.fetch = async () => { calls++; return answer(); };
  const p = openPrices(dir, write), day = 86400e3, start = Date.now();
  assert.equal(p.price("new-model-high"), null);
  assert.equal(await p.refresh("2026-01-01", start), true);
  assert.equal(p.price("new-model-high").rates[0], 2);
  assert.equal(p.price("gpt-6-luna").rates[0], 0.1);
  assert.equal(await p.refresh("2026-01-01", start + 60000), false);
  answer = () => { throw new Error("offline"); };
  assert.equal(await p.refresh("2026-01-02", start + day), false);
  await p.refresh("2026-01-02", start + day + 60000);
  assert.equal(calls, 2); // once a day, and an hour between failed tries
  assert.equal(openPrices(dir, write).price("new-model").rates[0], 2);
});

test("Pi and Command Code tokens come from their session files, forks counted once", (t) => {
  const s = sandbox(t), timestamp = new Date().toISOString();
  const pi = { type: "message", id: "a1", timestamp, message: { role: "assistant", model: "gpt-6.2-sol", usage: { input: 600, output: 50, cacheRead: 400, cacheWrite: 0, totalTokens: 1050 } } };
  put(s, ".pi/agent/sessions/p/one.jsonl", [{ type: "session" }, pi]);
  put(s, ".pi/agent/sessions/p/fork.jsonl", [{ type: "session" }, pi]);
  const cc = { type: "message", id: "b1", timestamp, model: "anthropic/claude-sonnet-5-6", message: { role: "assistant" }, usage: { inputTokens: 1000, outputTokens: 50, cacheReadTokens: 300, cacheWriteTokens: 200, cacheWriteTokens1h: 50 } };
  put(s, ".commandcode/projects/p/one.jsonl", [{ type: "session" }, cc]);
  put(s, ".commandcode/projects/p/one.checkpoints.jsonl", [{ ...cc, id: "b2" }]);
  s.node([tokens]);
  const a = s.data("tokens").agents, nums = (u) => [u.input, u.cached, u.output];
  assert.deepEqual(nums(a.pi.today), [600, 400, 50]);
  near(a.pi.today.cost, (600 * 2 + 400 * 0.1 + 50 * 10) / 1e6);
  assert.deepEqual(nums(a["command-code"].today), [700, 300, 50]);
  near(a["command-code"].today.cost, (500 * 2 + 150 * 2.5 + 50 * 4 + 300 * 0.1 + 50 * 10) / 1e6);
});

test("Kilo tokens come from its database once a reply is finished", async (t) => {
  let sqlite;
  try { sqlite = await import("node:sqlite"); } catch { return t.skip("needs node:sqlite"); }
  const s = sandbox(t), f = path.join(s.dir, ".local/share/kilo/kilo.db"), now = Date.now();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new sqlite.DatabaseSync(f);
  db.exec("CREATE TABLE message (id text, time_updated integer, data text)");
  const reply = (created, completed, input) => JSON.stringify({ role: "assistant", modelID: "gpt-6.2-sol", time: { created, completed }, tokens: { input, output: 40, reasoning: 10, cache: { read: 400, write: 0 } } });
  const put = db.prepare("INSERT INTO message VALUES (?, ?, ?)");
  put.run("m1", now, reply(now - 9, now - 1, 600)); put.run("fork", now, reply(now - 9, now - 1, 600)); put.run("m2", now, reply(now, undefined, 0));
  s.node([tokens]);
  assert.deepEqual([600, 400, 50], ((u) => [u.input, u.cached, u.output])(s.data("tokens").agents.kilo.today));
  db.prepare("UPDATE message SET time_updated = ?, data = ? WHERE id = 'm2'").run(now + 5, reply(now, now + 5, 100));
  db.close();
  s.node([tokens]);
  assert.deepEqual([700, 800, 100], ((u) => [u.input, u.cached, u.output])(s.data("tokens").agents.kilo.all));
});
