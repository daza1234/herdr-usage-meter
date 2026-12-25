// Prices per model. prices.json is checked by hand and always wins. Models it lacks come from
// models.dev, a public price list fetched once a day into ~/.usage-meter/prices-auto.json.
// The request carries nothing about this machine or its usage. USAGE_METER_OFFLINE=1 turns it off.
import fs from "node:fs";
import path from "node:path";

const URL_ = process.env.USAGE_METER_PRICES_URL || "https://models.dev/api.json";
const FILE = "prices-auto.json", DAY = 86400e3, HOUR = 3600e3;
// The companies that make the models: resellers have their own prices.
const MAKERS = ["anthropic", "openai", "google", "xai", "deepseek", "moonshotai", "zai", "minimax", "alibaba", "mistral", "xiaomi"];
const own = JSON.parse(fs.readFileSync(new URL("./prices.json", import.meta.url), "utf8")).models;

// models.dev -> [input, cache write, 1-hour cache write, cache read, output], or null without a usable price.
export function rates(c) {
  const ok = (n) => Number.isFinite(n) && n >= 0;
  if (!ok(c?.input) || !ok(c.output) || !(c.input + c.output > 0)) return null; // 0 is free or unknown
  const write = c.cache_write > 0 ? c.cache_write : c.input;
  return [c.input, write, write > c.input ? Math.max(write, c.input * 2) : write, ok(c.cache_read) ? c.cache_read : c.input, c.output];
}

// A changed price counts from today on, so earlier days keep what they cost then.
export function merge(old, list, today) {
  const models = { ...old };
  const seen = new Set();
  for (const maker of MAKERS) for (const [id, m] of Object.entries(list?.[maker]?.models ?? {})) {
    const name = id.replace(/^.*\//, ""), now = rates(m?.cost);
    if (!now || seen.has(name) || Object.hasOwn(own, name)) continue;
    seen.add(name);
    const entry = structuredClone(models[name] ?? { rates: now });
    const last = Object.entries(entry.from ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).at(-1)?.[1] ?? entry.rates;
    if (last.join() !== now.join()) (entry.from ??= {})[today] = now;
    const tier = (m.cost.tiers ?? []).filter((t) => t?.tier?.type === "context" && t.tier.size > 0 && rates(t)).sort((a, b) => a.tier.size - b.tier.size)[0];
    if (tier) entry.long = { over: tier.tier.size, rates: rates(tier) }; else delete entry.long;
    models[name] = entry;
  }
  return models;
}

// Model names carry an effort or a variant: claude-opus-5-5-medium, gemini-3.8-flash-n.
const VARIANT = /^(-(minimal|low|medium|high|xhigh|max|control|tiered|preview|latest|n|\d{8}))*$/;
function find(models, name) {
  const key = Object.keys(models).filter((k) => name.startsWith(k) && VARIANT.test(name.slice(k.length)))
    .sort((a, b) => b.length - a.length)[0];
  return key ? models[key] : null;
}

export function openPrices(dir, write) {
  let auto;
  try { auto = JSON.parse(fs.readFileSync(path.join(dir, FILE), "utf8")); } catch { }
  if (!auto?.models) auto = { at: 0, tried: 0, models: {} };
  const known = new Map();
  return {
    price(model) {
      if (!known.has(model)) {
        const name = model.replace(/^.*\//, "");
        known.set(model, find(own, name) ?? find(auto.models, name));
      }
      return known.get(model);
    },
    // True when prices were fetched. Offline, the last list stays and it tries again after an hour.
    async refresh(today, now = Date.now()) {
      if (process.env.USAGE_METER_OFFLINE || now - auto.at < DAY || now - auto.tried < HOUR) return false;
      auto.tried = now;
      let done = false;
      try {
        const r = await fetch(URL_, { headers: auto.etag ? { "If-None-Match": auto.etag } : {}, signal: AbortSignal.timeout(30000) });
        if (r.status !== 304) {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const list = await r.json();
          if (!Object.keys(list?.openai?.models ?? {}).length) throw new Error("unexpected format");
          auto.models = merge(auto.models, list, today);
          auto.etag = r.headers.get("etag");
          known.clear();
          done = true;
        }
        auto.at = now;
      } catch { }
      write(FILE, auto);
      return done;
    },
  };
}
