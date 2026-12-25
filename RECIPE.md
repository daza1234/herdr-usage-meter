# Usage Meter

A sidebar block that shows how much of the Claude Code, Codex and Antigravity limits is used, when they reset, and this machine's CPU and memory.

![Usage Meter](preview.png)

## What you see

- One group per agent with data, in the order Claude, Codex, Antigravity: a 14 px program icon and the name in semibold.
- Under it, one row per limit: a label (`5h`, `7d`), a 6 px bar, the percentage and the time left.
- A 32 px bar along the bottom, level with the sidebar footer: per agent a tick box, icon, name, tokens and cost at API prices, then the total. `+` marks models without a public price. Without the bar, the panel shows two rows per agent, today and 30 days.
- Last, CPU and RAM rows in the same shape; RAM also shows used and total GB.
- 12 px text on the theme's `chrome` color. Bars use `ansi2`, `ansi3` from 70% and `ansi1` from 90%.

## How it behaves

- Clicking an agent's name folds its rows and shows the percentages beside the name. Folds survive restarts.
- Hovering a limit shows its exact reset time.
- An agent is ticked while it is open in Herdr. Other open agents appear too, without numbers.
- Clicking the total switches between today and 30 days. Hovering an agent shows input, cached and output tokens, the cost per model and the total so far.
- A limit past its reset time shows 0% and "reset". Data older than two hours is dimmed.
- Below 160 px wide, only icons and numbers show.
- The block resizes itself to fit its content.
- It shows usage, not agent status: working, blocked, done and idle look the same.

## Built from

- A block with id `usage-meter` above `sidebar-footer` in a copy of the `main` layout. `props.lang` is `en` (the default) or `id`.
- A block with id `usage-bar` and `props.part` `bar` in place of the empty `work-bottom` strip.
- `mods/usage-meter/main.js`: both views. Uses `readTextFile`, `exec`, `theme`, `settings`, `props`, `agents`, `layout` and the `layout.resize` command.
- `mods/usage-meter/collect.mjs`: run by Node. `claude` and `agy` are status line commands; `monitor` samples CPU and memory and reads Codex's session logs. All write JSON to `~/.usage-meter/`.
- `mods/usage-meter/tokens.mjs`: started by `monitor` every minute. Reads the agents' logs from where it stopped and prices them with `prices.mjs`: `prices.json` first, then a daily copy of the models.dev list.
- Icons come from Herdr's own `icons/` folder.

## Watch out

- Shipped layouts are replaced on every start, so the block must go in a copy.
- `exec` stops after 10 minutes. The monitor exits after 9 and the mod starts it again.
- Use a heartbeat, not a lock file, to keep one monitor: a lock left by a crash can block it for good.
- Idle sessions keep sending old numbers. Ignore a session's repeated report and trust a changed one, even when lower: limits can drop before the reset time. For a session's first report, keep the later reset, then the higher usage.
- Count each request once: Claude Code logs a reply several times and copies it into resumed sessions, and Codex forks repeat their parent's events under new times.
- Codex compresses older logs to `.jsonl.zst`. Skipping them misses most of the history.
- `on_size_change` reports window pixels; divide by the zoom before `layout.resize`.
- It needs `node` on the PATH and is tested on Windows only.

## Done when

- `herdr-app check` passes for the mod and `npm test` passes.
- After an agent's next reply, its group shows the same numbers as the agent does.
- CPU and RAM change every few seconds.
- An earlier status line command still prints its output.
