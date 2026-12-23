#!/usr/bin/env node
// Installs the usage-meter mod into Herdr's home folder. See README.md for the options.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({ options: {
  layout: { type: "string", default: "usage-meter" }, from: { type: "string", default: "main" },
  lang: { type: "string" }, claude: { type: "boolean" }, agy: { type: "boolean" }, help: { type: "boolean", short: "h" },
} });
if (opt.help) {
  console.log(`node install.mjs [options]
  --layout <name>  layout that shows the meter (default: usage-meter)
  --from <name>    layout to copy when that one doesn't exist yet (default: main)
  --lang en|id     panel language (default: en)
  --claude         connect Claude Code's status line
  --agy            connect Antigravity CLI's status line`);
  process.exit(0);
}

const home = os.homedir();
const app = process.env.HERDR_APP_HOME || path.join(home, ".config", "herdr-app");
const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "mods", "usage-meter");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const writeJson = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2) + "\n");
const fail = (m) => { console.error(m); process.exit(1); };

if (!fs.existsSync(app)) fail(`Herdr's folder was not found: ${app}`);
if (["main", "terminals", "win98"].includes(opt.layout)) fail(`"${opt.layout}" is one of Herdr's own layouts. Pick another --layout name.`);

// Layout: add one block above the sidebar footer. Everything else stays as it was.
const file = (n) => path.join(app, "layouts", `${n}.json`);
const isNew = !fs.existsSync(file(opt.layout));
if (isNew && !fs.existsSync(file(opt.from))) fail(`Layout not found: ${opt.from}`);
const layout = readJson(file(isNew ? opt.from : opt.layout));
const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
if (!find(layout, "usage-meter")) {
  const side = find(layout, "sidebar");
  if (!side?.children) fail(`Layout "${opt.layout}" has no sidebar column. Add the block by hand (see README.md).`);
  const foot = side.children.findIndex((c) => c.id === "sidebar-footer");
  side.children.splice(foot < 0 ? side.children.length : foot, 0, {
    id: "usage-meter", type: "block", size: { px: 200 }, border: { width: 1, color: "border" }, content: { mod: "usage-meter" },
  });
}
// The bar takes the place of the empty strip under the terminals, level with the sidebar footer.
if (!find(layout, "usage-bar")) {
  const work = find(layout, "work"), strip = work?.children?.findIndex((c) => c.id === "work-bottom" && !c.children?.length && !c.content) ?? -1;
  if (strip < 0) console.log("No free strip at the bottom of this layout: tokens and cost stay in the sidebar panel.");
  else work.children[strip] = { id: "usage-bar", type: "block", size: { px: find(layout, "sidebar-footer")?.size?.px ?? 32 }, content: { mod: "usage-meter", props: { part: "bar" } } };
}
if (opt.lang) for (const id of ["usage-meter", "usage-bar"]) {
  const block = find(layout, id);
  if (block) block.content.props = { ...block.content.props, lang: opt.lang };
}

const dest = path.join(app, "mods", "usage-meter");
fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
console.log(`Mod installed: ${dest}`);
if (!isNew) fs.copyFileSync(file(opt.layout), `${file(opt.layout)}.bak`);
writeJson(file(opt.layout), layout);
console.log(`Layout ready: ${opt.layout}`);

// Status lines: an existing command keeps running, through --then.
function connect(name, mode, settings) {
  const cmd = `node "${path.join(dest, "collect.mjs").replaceAll("\\", "/")}" ${mode}`;
  let data = {};
  if (fs.existsSync(settings)) {
    try { data = readJson(settings); } catch { return console.error(`${name}: ${settings} is not plain JSON, left unchanged.`); }
  }
  const old = data.statusLine?.command;
  if (old?.includes("usage-meter/collect.mjs")) return console.log(`${name}: already connected`);
  if (old?.includes('"')) {
    return console.error(`${name}: your status line contains quotes, so it was left unchanged. Put it in a script, then set:\n  ${cmd} --then "<script>"`);
  }
  if (fs.existsSync(settings)) fs.copyFileSync(settings, `${settings}.usage-meter.bak`);
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  data.statusLine = { ...data.statusLine, type: "command", command: old ? `${cmd} --then "${old}"` : cmd };
  writeJson(settings, data);
  console.log(`${name}: connected`);
}
if (opt.claude) connect("Claude Code", "claude", path.join(home, ".claude", "settings.json"));
if (opt.agy) connect("Antigravity CLI", "agy", path.join(home, ".gemini", "antigravity-cli", "settings.json"));
console.log(`Show it from Herdr with Ctrl+Shift+L until "${opt.layout}" appears.`);
