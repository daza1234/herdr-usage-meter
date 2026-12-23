# Usage Meter

A sidebar block that shows how much of the Claude Code, Codex and Antigravity limits is used, when they reset, and this machine's CPU and memory.

![Usage Meter](preview.png)

## What you see

- One group per agent with data, in the order Claude, Codex, Antigravity: a 14 px program icon and the name in semibold.
- Under it, one row per limit: a label (`5h`, `7d`), a 6 px bar, the percentage and the time left.
- Last, CPU and RAM rows in the same shape; RAM also shows used and total GB.
- 12 px text on the theme's `chrome` color. Bars use `ansi2`, `ansi3` from 70% and `ansi1` from 90%.

## How it behaves

- Clicking an agent's name folds its rows and shows the percentages beside the name. Folds survive restarts.
- Hovering a limit shows its exact reset time.
- A limit past its reset time shows 0% and "reset". Data older than two hours is dimmed.
- Below 160 px wide, only icons and numbers show.
- The block resizes itself to fit its content.
- It shows usage, not agent status: working, blocked, done and idle look the same.

## Built from

- A block with id `usage-meter` above `sidebar-footer` in a copy of the `main` layout. `props.lang` is `en` (the default) or `id`.
- `mods/usage-meter/main.js`: the view. Uses `readTextFile`, `exec`, `theme`, `settings`, `props` and the `layout.resize` command.
- `mods/usage-meter/collect.mjs`: run by Node. `claude` and `agy` are status line commands; `monitor` samples CPU and memory and reads Codex's session logs. All write JSON to `~/.usage-meter/`.
- Icons come from Herdr's own `icons/` folder.

## Watch out

- Shipped layouts are replaced on every start, so the block must go in a copy.
- `exec` stops after 10 minutes. The monitor exits after 9 and the mod starts it again.
- Use a heartbeat, not a lock file, to keep one monitor: a lock left by a crash can block it for good.
- Idle sessions keep sending old numbers. Keep the later reset, then the higher usage.
- `on_size_change` reports window pixels; divide by the zoom before `layout.resize`.
- It needs `node` on the PATH and is tested on Windows only.

## Done when

- `herdr-app check` passes for the mod and `npm test` passes.
- After an agent's next reply, its group shows the same numbers as the agent does.
- CPU and RAM change every few seconds.
- An earlier status line command still prints its output.
