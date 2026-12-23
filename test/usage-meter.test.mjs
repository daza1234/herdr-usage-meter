import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const collect = path.join(root, "mods/usage-meter/collect.mjs");
const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-meter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, CODEX_HOME: path.join(dir, ".codex"),
    HERDR_APP_HOME: path.join(dir, "herdr"), USAGE_METER_DIR: path.join(dir, "data"), USAGE_METER_RUN_MS: "3500" };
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
  const main = { id: "root", type: "row", children: [{ id: "sidebar", type: "column", children: [{ id: "agents" }, { id: "sidebar-footer" }] }] };
  fs.writeFileSync(path.join(layouts, "main.json"), JSON.stringify(main));
  const settings = path.join(s.dir, ".claude/settings.json");
  fs.writeFileSync(settings, JSON.stringify({ model: "x", statusLine: { type: "command", command: "mine.sh" } }));
  for (let i = 0; i < 2; i++) assert.equal(s.node([path.join(root, "install.mjs"), "--claude", "--lang", "id"]).status, 0);
  const side = json(path.join(layouts, "usage-meter.json")).children[0].children;
  assert.deepEqual(side.map((c) => c.id), ["agents", "usage-meter", "sidebar-footer"]);
  assert.deepEqual(side[1].content, { mod: "usage-meter", props: { lang: "id" } });
  assert.deepEqual(json(path.join(layouts, "main.json")), main);
  const after = json(settings);
  assert.equal(after.model, "x");
  assert.match(after.statusLine.command, /collect\.mjs" claude --then "mine\.sh"$/);
  assert.equal(s.node([path.join(root, "install.mjs"), "--layout", "main"]).status, 1);
});
