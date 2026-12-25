# Usage Meter for Herdr

See how much of your coding agents' limits is left without leaving [Herdr](https://herdr.dev). One sidebar block shows Claude Code, Codex and Antigravity limits, tokens and API cost, next to this machine's CPU and memory.

![Usage Meter in the Herdr sidebar](preview.png)

Tokens and cost sit in a bar at the bottom of the window, for Grok, Pi, Kilo and Command Code too:

![Tokens and cost per agent in the bottom bar](preview-bar.png)

The pictures show example data.

## Features

- **5-hour and weekly limits** for each agent, with the time left until they reset. Hover a row for the exact time.
- **Tokens and dollars** for each agent in a bar at the bottom of the window. A tick marks the agents open in Herdr. Click the total to switch between today and the last 30 days. Hover an agent for input, cached and output tokens, the cost per model and the total so far.
- **CPU and memory**, updated every 3 seconds.
- **Color by level:** green, yellow from 70%, red from 90%. Data older than two hours is dimmed.
- **Foldable:** click an agent's name to fold it to one line. A narrow sidebar shows icons and numbers.
- **In English**, with Indonesian as an option.
- **Your usage stays here:** nothing about it is sent anywhere, and credentials are never read. The only request is a daily download of a public price list, which you can turn off.

## Requirements

- The Herdr desktop app
- [Node.js](https://nodejs.org) 20 or later, available as `node`
- For all token counts, Node.js 22.15 or later: Codex compresses older logs, and Antigravity and Kilo use SQLite, which earlier versions cannot read
- At least one of Claude Code, Codex or Antigravity CLI for limits. Tokens and cost also work for Grok, Pi, Kilo and Command Code

Developed and tested on Windows 11. The code has no Windows-only parts, but macOS and Linux are untested.

## Installation

```sh
git clone https://github.com/daza1234/herdr-usage-meter.git
cd herdr-usage-meter
node install.mjs --claude --agy
```

Then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> in Herdr until the `usage-meter` layout appears.

Herdr replaces its own layouts on every start, so the installer copies `main` to a new layout and adds the sidebar panel and the bottom bar there. Your other layouts are not changed.

| Option | Effect |
|---|---|
| `--claude` | Connects Claude Code's status line |
| `--agy` | Connects Antigravity CLI's status line |
| `--layout <name>` | Adds the block to this layout, created if missing. Default: `usage-meter` |
| `--from <name>` | Layout to copy when creating one. Default: `main` |
| `--lang en` or `--lang id` | Sets the panel language. Default: `en` |

Codex needs no option: its limits are read from its session logs. Tokens need no option for any agent.

If you already have a status line command, it keeps running and its output is still shown. The settings file is backed up beside the original as `settings.json.usage-meter.bak`.

### Adding the block by hand

Copy `mods/usage-meter` to `~/.config/herdr-app/mods/`, then add this to a column in one of your own layouts:

```json
{
  "id": "usage-meter",
  "type": "block",
  "size": { "px": 200 },
  "content": { "mod": "usage-meter", "props": { "lang": "en" } }
}
```

Keep the `id`: the mod uses it to fit the block's height to its content.

For the bottom bar, add this to the column that holds the terminals. Without it, tokens and cost show in the sidebar panel instead. The bar needs the panel, which runs the data collector.

```json
{
  "id": "usage-bar",
  "type": "block",
  "size": { "px": 32 },
  "content": { "mod": "usage-meter", "props": { "part": "bar", "lang": "en" } }
}
```

## How it works

| Source | How it is read | File in `~/.usage-meter/` |
|---|---|---|
| Claude Code | `rate_limits` passed to the status line | `claude.json` |
| Antigravity CLI | `quota` passed to the status line | `agy.json` |
| Codex | Latest limits in `~/.codex/sessions` | `codex.json` |
| CPU and memory | Node's `os` module | `sys.json` |
| Tokens | Claude Code's `projects`, Codex's `sessions` and `archived_sessions`, Antigravity's `conversations`, Grok's `agent-host/daemon-logs`, Pi's `sessions`, Kilo's `kilo.db`, Command Code's `projects` | `tokens.json` |

`main.js` draws the panel and starts `collect.mjs`, which does the reading.

### Tokens and cost

`tokens.mjs` reads the agents' own logs once a minute, continuing where it stopped. The first run reads everything and can take a minute. Requests from before the last three calendar months are not counted. Daily totals are kept in `tokens-state.json`, so they outlive the logs. Only counts, model names, log paths and hashes of request ids are stored, never prompts or replies.

The dollar amount is what the tokens would cost at standard API prices. **It is not your bill**: subscriptions charge a fixed price. Most tokens are usually cached input, which is much cheaper than new input, so a large token count can have a modest cost.

- Prices checked by hand are in `mods/usage-meter/prices.json` and always win. Edit your installed copy to correct or add a model; running the installer again replaces it.
- Models missing there are priced from [models.dev](https://models.dev), downloaded once a day to `~/.usage-meter/prices-auto.json`. New models get a cost by themselves, including for days already counted. When a price in that list changes, earlier days keep the old one. Set the environment variable `USAGE_METER_OFFLINE=1` to turn the download off.
- Long-context prices and Claude's fast mode are included. Codex's fast mode, web searches and other tool fees are not.
- A `+` after the amount means it leaves out models without a public price, such as `codex-auto-review`. Hover the agent to see them.
- Usage counts for the agent that made it, so a Claude model used in Antigravity is under Antigravity. The Codex and Antigravity desktop apps are included.
- Grok, Pi, Kilo and Command Code have tokens and cost only, not their limits. The Command Code reader follows its source code and has not been tried on real sessions yet.
- An agent not used for 30 days leaves the bar until you use it again.
- Grok's log has no times, so calls made while the meter was off count on the day the log was last written.

## Troubleshooting

- **The panel is missing.** Another layout is active. Press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> to go back to yours.
- **An agent is missing.** It appears after its next reply once connected. Claude Code only reports limits for subscription plans.
- **CPU and memory are missing.** Check that `node --version` works in a new terminal, then restart Herdr.
- **Anything else.** Run `herdr-app check ~/.config/herdr-app/mods/usage-meter`.

## Uninstalling

1. Switch to another layout, then delete `layouts/usage-meter.json` and `mods/usage-meter` from `~/.config/herdr-app`.
2. In `~/.claude/settings.json` and `~/.gemini/antigravity-cli/settings.json`, remove `statusLine`, or put back your earlier command (the part after `--then`).
3. Delete `~/.usage-meter`.

## Development

```sh
npm test
```

The tests run in temporary folders and do not touch your settings. Issues and pull requests are welcome.

## Credits

Inspired by [Usage Glance](https://github.com/KentaKasuya/herdr-usage-glance) by KentaKasuya. Parts of the data collector are based on it; see [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES).

This is a community project, not affiliated with Herdr, Anthropic, OpenAI or Google.

## License

[MIT](LICENSE)
