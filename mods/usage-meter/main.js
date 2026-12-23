// Usage Meter: Claude, Codex and Antigravity usage limits plus CPU and memory, in the sidebar.
// Reads ~/.usage-meter/, which collect.mjs writes. Click an agent's name to fold it.
// Language: the layout block's props.lang ("en" or "id"), else the system's.
import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { home, appHome, readTextFile, run, theme, checking, exec, settings, props } from "herdr";

const MOD = "usage-meter"; // also the id of the layout block
const AGENTS = [
  { id: "claude", name: "Claude", icon: "icons/claude.svg" },
  { id: "codex", name: "Codex", icon: "icons/codex.svg" },
  { id: "agy", name: "Antigravity", icon: "icons/antigravity.svg" },
];
const STALE = 2 * 3600; // seconds; older data is dimmed
const PAD = 8;
const GB = 1024 ** 3;

const zoom = () => Number(settings()?.zoom) || 1;
const now = () => Math.floor(Date.now() / 1000);

const STRINGS = {
  en: { h5: "5h", d7: "7d", day: "d", hour: "h", min: "m", reset: "reset", resets: "Resets", memory: "RAM",
    empty: "Shows up once you use an agent", days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] },
  id: { h5: "5j", d7: "7h", day: "h", hour: "j", min: "m", reset: "direset", resets: "Direset", memory: "RAM",
    empty: "Muncul setelah agen dipakai", days: ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"] },
};

function pickLang() {
  let tag;
  try { tag = props()?.lang; } catch { }
  try { tag ??= Intl.DateTimeFormat().resolvedOptions().locale; } catch { }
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

export default class UsageMeter extends View {
  init(_props, cx) {
    this.data = {};
    this.width = 268;
    this.height = 0;
    try { this.folded = JSON.parse(localStorage.getItem("folded") ?? "{}"); } catch { this.folded = {}; }
    if (checking()) return;
    cx.timer.every(15000, (cx) => this.load(cx, AGENTS.map((a) => a.id)));
    cx.timer.every(3000, (cx) => this.load(cx, ["sys"]));
    this.load(cx, [...AGENTS.map((a) => a.id), "sys"]);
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

  render() {
    const t = theme();
    const L = pickLang();
    const tone = (p) => (p >= 90 ? t.ansi1 : p >= 70 ? t.ansi3 : t.ansi2);
    const s = this.data.sys;
    const sys = s && now() - s.at < 20 ? [
      { key: "cpu", name: "CPU", used: s.cpu, note: "" },
      { key: "ram", name: L.memory, used: (s.memUsed / s.memTotal) * 100, note: `${Math.round(s.memUsed / GB)}/${Math.round(s.memTotal / GB)} GB` },
    ] : [];
    const agents = AGENTS.map((a) => ({ ...a, rows: this.rows(L, a.id), stale: now() - (this.data[a.id]?.at ?? 0) > STALE }))
      .filter((a) => a.rows.length);

    const body = v_flex().id(`${MOD}-body`).w_full().flex_none().gap(8).text_size(12)
      .on_size_change((size) => {
        const px = Math.ceil(size.height / zoom()) + 2 * (PAD + 1);
        if (Math.abs(px - this.height) < 1) return;
        this.height = px;
        if (!checking()) run("layout.resize", { id: MOD, px });
      });
    const root = v_flex().id(MOD).size_full().min_h(0).overflow_hidden().bg(t.chrome).text_color(t.foreground).px(12).py(PAD)
      .on_size_change((size, cx) => { this.width = size.width / zoom(); cx.notify(); });

    if (this.width < 160) { // folded sidebar: icons and numbers only
      const num = (r) => div().font_semibold().text_color(tone(r.used)).child(`${Math.round(r.used)}`);
      return root.px(2).child(body.items_center()
        .children(agents.map((a) => v_flex().items_center().gap(2).when(a.stale, (e) => e.opacity(0.55))
          .child(image(a.icon).size(14)).children(this.folded[a.id] ? [] : a.rows.map(num))))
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
    const items = agents.map((a) => v_flex().id(`${MOD}-${a.id}`).w_full().gap(4).when(a.stale, (e) => e.opacity(0.55))
      .child(h_flex().id(`${MOD}-${a.id}-head`).w_full().gap(6).items_center().cursor_pointer().rounded(4).hover((h) => h.bg(t.hover))
        .on_click((_e, cx) => {
          this.folded[a.id] = !this.folded[a.id];
          try { localStorage.setItem("folded", JSON.stringify(this.folded)); } catch { }
          cx.notify();
        })
        .child(image(a.icon).size(14).flex_none())
        .child(div().flex_1().font_semibold().child(a.name))
        .child(div().flex_none().text_color(t.dim).child(this.folded[a.id] ? a.rows.map((r) => `${Math.round(r.used)}%`).join(" · ") : "")))
      .children(this.folded[a.id] ? [] : a.rows.map((r) => meter(`${MOD}-${a.id}-${r.key}`, r))));
    if (!items.length) items.push(div().text_color(t.dim).child(L.empty));
    if (sys.length) items.push(v_flex().w_full().gap(4).children(sys.map((r) => meter(`${MOD}-${r.key}`, r))));
    return root.child(body.children(items));
  }
}
