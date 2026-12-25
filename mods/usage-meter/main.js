// Usage Meter: Claude, Codex and Antigravity limits, tokens and API cost, plus CPU and memory.
// Two blocks: the sidebar panel, and with props.part "bar" a row along the bottom of the window
// for tokens and cost. While the layout has the bar, the panel leaves those out.
// Reads ~/.usage-meter/, which collect.mjs writes. Click an agent's name to fold it.
// Language: the layout block's props.lang ("en", the default, or "id").
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { home, appHome, readTextFile, run, theme, checking, exec, settings, props, agents as running, layout } from "herdr";

const MOD = "usage-meter"; // also the id of the layout block
const AGENTS = [
  { id: "claude", name: "Claude", icon: "icons/claude.svg" },
  { id: "codex", name: "Codex", icon: "icons/codex.svg" },
  { id: "agy", name: "Antigravity", icon: "icons/antigravity.svg" },
  { id: "grok", name: "Grok", icon: "icons/grok.svg", tint: true }, // from here on tokens and cost only, no limits
  { id: "pi", name: "Pi", icon: "icons/pi.svg", tint: true },
  { id: "kilo", name: "Kilo", icon: "icons/agent.svg", tint: true, shared: true }, // Herdr has no Kilo icon
  { id: "command-code", name: "Command Code", icon: "icons/command-code.svg", tint: true },
];
const BAR = "usage-bar"; // id of the bottom block
const STALE = 2 * 3600; // seconds; older data is dimmed
const PAD = 8;
const GB = 1024 ** 3;

const zoom = () => Number(settings()?.zoom) || 1;
const now = () => Math.floor(Date.now() / 1000);

const STRINGS = {
  en: { h5: "5h", d7: "7d", day: "d", hour: "h", min: "m", reset: "reset", resets: "Resets", memory: "RAM",
    today: "Today", month: "30 days", input: "input", cached: "cached", output: "output", noPrice: "no public price",
    total: "Total", open: "Open in Herdr", closed: "Not open in Herdr", unknown: "Token use is not available for this agent",
    period: "Click to switch between today and 30 days", since: "Since", estimate: "At API prices, not your bill", empty: "Shows up once you use an agent", days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] },
  id: { h5: "5j", d7: "7h", day: "h", hour: "j", min: "m", reset: "direset", resets: "Direset", memory: "RAM",
    today: "Hari ini", month: "30 hari", input: "masukan", cached: "cache", output: "keluaran", noPrice: "tanpa harga publik",
    total: "Total", open: "Terbuka di Herdr", closed: "Tidak terbuka di Herdr", unknown: "Data token agen ini tidak tersedia",
    period: "Klik untuk berganti antara hari ini dan 30 hari", since: "Sejak", estimate: "Setara harga API, bukan tagihan", empty: "Muncul setelah agen dipakai", days: ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] },
};

function pickLang() {
  let tag;
  try { tag = props()?.lang; } catch { }
  return STRINGS[String(tag ?? "").slice(0, 2).toLowerCase()] ?? STRINGS.en;
}

// five_hour, gemini-5h -> "5h"; seven_day, gemini-weekly -> "7d"; seven_day_opus -> "opus 7d"
function label(L, key) {
  const win = /5h|five/.test(key) ? L.h5 : /week|seven/.test(key) ? L.d7 : key;
  const extra = win === key ? "" : key.replace(/five_hour|seven_day|weekly|5h|gemini/g, "").replace(/[-_]/g, "");
  return extra ? `${extra === "3p" ? "3P" : extra} ${win}` : win;
}

function duration(L, sec) {
  const m = Math.max(1, Math.ceil(sec / 60)), h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)}${L.day} ${h % 24}${L.hour}`;
  return h ? `${h}${L.hour} ${m % 60}${L.min}` : `${m}${L.min}`;
}

function clock(L, sec) {
  const d = new Date(sec * 1000), p = (n) => String(n).padStart(2, "0");
  return `${L.days[d.getDay()]} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function count(n) {
  for (const [size, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) {
    if (n >= size * 0.9995) { const v = n / size; return `${v >= 99.95 ? Math.round(v) : v.toFixed(1)}${unit}`; }
  }
  return `${n}`;
}

// "+" marks tokens of models without a public price, which the amount leaves out.
function money(u) {
  if (!u.cost && u.unpriced) return "$?";
  const v = u.cost >= 100 ? String(Math.round(u.cost)).replace(/\B(?=(\d{3})+$)/g, ",") : u.cost.toFixed(2);
  return `$${v}${u.unpriced ? "+" : ""}`;
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const f = find(child, id); if (f) return f; }
  return null;
}

const tokensOf = (u) => u.input + u.cached + u.output;

export default class UsageMeter extends View {
  init(_props, cx) {
    this.data = {};
    this.width = 268;
    this.height = 0;
    try { this.folded = JSON.parse(localStorage.getItem("folded") ?? "{}"); } catch { this.folded = {}; }
    this.bar = _props?.part === "bar" || props()?.part === "bar";
    this.period = localStorage.getItem("period") === "month" ? "month" : "today";
    if (checking()) return;
    if (this.bar) { // the panel runs the collector
      cx.timer.every(15000, (cx) => this.load(cx, ["tokens"]));
      this.load(cx, ["tokens"]);
      return;
    }
    cx.timer.every(15000, (cx) => this.load(cx, [...AGENTS.map((a) => a.id), "tokens"]));
    cx.timer.every(3000, (cx) => this.load(cx, ["sys"]));
    this.load(cx, [...AGENTS.map((a) => a.id), "tokens", "sys"]);
    cx.spawn(async (cx) => {
      for (;;) {
        try { await exec("node", [`${appHome()}/mods/${MOD}/collect.mjs`, "monitor"], { timeout: 600000 }); } catch { }
        await cx.sleep(5000);
      }
    });
  }

  load(cx, names) {
    cx.spawn(async (cx) => {
      for (const n of names) {
        try {
          const text = await readTextFile(`${home()}/.usage-meter/${n}.json`);
          if (text) this.data[n] = JSON.parse(text);
        } catch { /* keep the last numbers */ }
      }
      cx.notify();
    });
  }

  rows(L, id) {
    const t = now();
    return Object.entries(this.data[id]?.windows ?? {})
      .filter(([k, w]) => !(k.startsWith("3p") && !w.used)) // untouched third-party quotas
      .map(([k, w]) => {
        const passed = w.reset != null && w.reset <= t;
        return { key: k, name: label(L, k), used: passed ? 0 : w.used,
          note: w.reset == null ? "" : passed ? L.reset : duration(L, w.reset - t),
          tip: w.reset == null || passed ? "" : `${L.resets} ${clock(L, w.reset)}` };
      })
      .sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name));
  }

  usage(L, id) {
    const a = this.data.tokens?.agents?.[id];
    if (!a || !tokensOf(a.month)) return []; // not used for 30 days
    return [["today", L.today], ["month", L.month]].map(([key, name]) => {
      const u = a[key], all = a.all;
      const models = Object.entries(u.models).sort((x, y) => (y[1].cost ?? 0) - (x[1].cost ?? 0) || y[1].tokens - x[1].tokens).slice(0, 6)
        .map(([m, v]) => `${m}: ${count(v.tokens)}, ${v.cost === null ? L.noPrice : money({ cost: v.cost })}`);
      return { key, name, raw: u, tokens: count(tokensOf(u)), cost: money(u),
        tip: [`${count(u.input)} ${L.input}, ${count(u.cached)} ${L.cached}, ${count(u.output)} ${L.output}`, ...models,
          `${L.since} ${a.since}: ${count(tokensOf(all))}, ${money(all)}`, L.estimate].join("\n") };
    });
  }

  // One entry per agent, ticked while it is open in Herdr. Agents without token data show only then.
  renderBar(t, L) {
    const open = new Map();
    for (const a of running()) {
      const p = a.program, known = AGENTS.find((k) => (!k.shared && p?.icon === k.icon) || p?.key === k.id || p?.name === k.name);
      const id = known?.id ?? p?.key;
      if (id && !open.has(id)) open.set(id, { id, name: known?.name ?? p.name, icon: known?.icon ?? p.icon, tint: known ? known.tint : p.tint });
    }
    const list = AGENTS.map((a) => ({ ...a, use: this.usage(L, a.id).find((u) => u.key === this.period) }))
      .filter((a) => a.use || open.has(a.id));
    for (const a of open.values()) if (!list.some((k) => k.id === a.id)) list.push(a);

    const wide = this.width >= 230 + list.length * 185, names = this.width >= 200 + list.length * 130;
    const item = (a) => {
      const on = open.has(a.id);
      const box = h_flex().flex_none().size(13).rounded(3).border_1().items_center().justify_center().border_color(on ? t.ansi2 : t.dim)
        .when(on, (e) => e.bg(t.ansi2).child(div().text_size(10).font_semibold().text_color(t.chrome).child("✓")));
      const icon = !a.icon ? null : a.tint ? svg(a.icon).size(13).flex_none().text_color(t.muted) : image(a.icon).size(13).flex_none();
      return h_flex().id(`${BAR}-${a.id}`).flex_none().gap(6).items_center().tooltip(`${on ? L.open : L.closed}\n${a.use?.tip ?? L.unknown}`)
        .child(box).children(icon ? [icon] : [])
        .when(names, (e) => e.child(div().text_color(on ? t.foreground : t.muted).child(a.name)))
        .when(wide && Boolean(a.use), (e) => e.child(div().text_color(t.dim).child(a.use.tokens)))
        .child(div().font_semibold().text_color(on ? t.foreground : t.muted).child(a.use?.cost ?? "–"));
    };
    const used = list.filter((a) => a.use).map((a) => a.use.raw);
    const sum = { cost: used.reduce((n, u) => n + u.cost, 0), unpriced: used.reduce((n, u) => n + u.unpriced, 0) };
    return h_flex().id(BAR).size_full().min_w(0).overflow_hidden().px(12).gap(18).items_center().bg(t.chrome).text_color(t.foreground).text_size(12)
      .on_size_change((size, cx) => { this.width = size.width / zoom(); cx.notify(); })
      .children(list.map(item))
      .when(!list.length, (e) => e.child(div().text_color(t.dim).child(L.empty)))
      .child(div().flex_1().min_w(0))
      .child(h_flex().id(`${BAR}-period`).flex_none().px(6).py(2).gap(6).items_center().rounded(4).cursor_pointer().hover((h) => h.bg(t.hover)).tooltip(L.period)
        .on_click((_e, cx) => {
          this.period = this.period === "today" ? "month" : "today";
          try { localStorage.setItem("period", this.period); } catch { }
          cx.notify();
        })
        .child(div().text_color(t.muted).child(`${L.total} · ${L[this.period]}`))
        .child(div().font_semibold().child(money(sum))));
  }

  render() {
    const t = theme();
    const L = pickLang();
    if (this.bar) return this.renderBar(t, L);
    const barShown = Boolean(find(layout(), BAR));
    const tone = (p) => (p >= 90 ? t.ansi1 : p >= 70 ? t.ansi3 : t.ansi2);
    const s = this.data.sys;
    const sys = s && now() - s.at < 20 ? [
      { key: "cpu", name: "CPU", used: s.cpu, note: "" },
      { key: "ram", name: L.memory, used: (s.memUsed / s.memTotal) * 100, note: `${Math.round(s.memUsed / GB)}/${Math.round(s.memTotal / GB)} GB` },
    ] : [];
    const agents = AGENTS.map((a) => ({ ...a, rows: this.rows(L, a.id), usage: barShown ? [] : this.usage(L, a.id), stale: now() - (this.data[a.id]?.at ?? 0) > STALE }))
      .filter((a) => a.rows.length || a.usage.length);

    const body = v_flex().id(`${MOD}-body`).w_full().flex_none().gap(8).text_size(12)
      .on_size_change((size) => {
        const px = Math.ceil(size.height / zoom()) + 2 * (PAD + 1);
        if (Math.abs(px - this.height) < 1) return;
        this.height = px;
        if (!checking()) run("layout.resize", { id: MOD, px });
      });
    const root = v_flex().id(MOD).size_full().min_h(0).overflow_y_scroll().bg(t.chrome).text_color(t.foreground).px(12).py(PAD)
      .on_size_change((size, cx) => { this.width = size.width / zoom(); cx.notify(); });

    const logo = (a) => (a.tint ? svg(a.icon).text_color(t.foreground) : image(a.icon)).size(14).flex_none();
    if (this.width < 160) { // folded sidebar: icons and numbers only
      const num = (r) => div().font_semibold().text_color(tone(r.used)).child(`${Math.round(r.used)}`);
      return root.px(2).child(body.items_center()
        .children(agents.map((a) => v_flex().items_center().gap(2).when(a.stale, (e) => e.opacity(0.55))
          .child(logo(a)).children(this.folded[a.id] ? [] : a.rows.map(num))))
        .children(sys.map(num)));
    }

    // Per-model limits ("opus 7d") need a wider label column.
    const labelW = agents.some((a) => a.rows.some((r) => r.name.length > 3)) ? 58 : 28;
    const meter = (id, r) => {
      const el = h_flex().id(id).w_full().gap(7).items_center()
        .child(div().flex_none().w(labelW).truncate().text_color(t.muted).child(r.name))
        .child(div().flex_1().min_w(0).h(6).rounded(3).bg(t.border)
          .child(div().h_full().rounded(3).bg(tone(r.used)).w(`${Math.max(0, Math.min(100, r.used))}%`)))
        .child(div().flex_none().w(34).font_semibold().text_color(tone(r.used)).child(`${Math.round(r.used)}%`))
        .child(div().flex_none().w(58).truncate().text_color(t.dim).child(r.note));
      return r.tip ? el.tooltip(r.tip) : el;
    };
    const spent = (id, u) => h_flex().id(id).w_full().gap(7).items_center().tooltip(u.tip)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(u.name))
      .child(div().flex_none().text_color(t.muted).child(u.tokens))
      .child(div().flex_none().w(58).text_right().font_semibold().child(u.cost));
    // Only limits go stale: tokens are read from the logs every minute.
    const items = agents.map((a) => v_flex().id(`${MOD}-${a.id}`).w_full().gap(4)
      .child(h_flex().id(`${MOD}-${a.id}-head`).w_full().gap(6).items_center().cursor_pointer().rounded(4).hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => {
          this.folded[a.id] = !this.folded[a.id];
          try { localStorage.setItem("folded", JSON.stringify(this.folded)); } catch { }
          cx.notify();
        })
        .child(logo(a))
        .child(div().flex_1().font_semibold().child(a.name))
        .child(div().flex_none().text_color(t.dim).child(this.folded[a.id] ? [...a.rows.map((r) => `${Math.round(r.used)}%`), ...a.usage.slice(0, 1).map((u) => u.cost)].join(" · ") : "")))
      .children(this.folded[a.id] ? [] : [
        ...a.rows.map((r) => meter(`${MOD}-${a.id}-${r.key}`, r).when(a.stale, (e) => e.opacity(0.55))),
        ...a.usage.map((u) => spent(`${MOD}-${a.id}-${u.key}`, u)),
      ]));
    if (!items.length) items.push(div().text_color(t.dim).child(L.empty));
    if (sys.length) items.push(v_flex().w_full().gap(4).children(sys.map((r) => meter(`${MOD}-${r.key}`, r))));
    return root.child(body.children(items));
  }
}
