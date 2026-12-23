# Usage Meter for Herdr

See how much of your coding agents' limits is left without leaving [Herdr](https://herdr.dev). One sidebar block shows Claude Code, Codex and Antigravity usage, next to this machine's CPU and memory.

![Usage Meter in the Herdr sidebar](preview.png)

## Features

- **5-hour and weekly limits** for each agent, with the time left until they reset. Hover a row for the exact time.
- **CPU and memory**, updated every 3 seconds.
- **Color by level:** green, yellow from 70%, red from 90%. Data older than two hours is dimmed.
- **Foldable:** click an agent's name to fold it to one line. A narrow sidebar shows icons and numbers.
- **English and Indonesian**, chosen from the system language or set by hand.
- **Local only:** no network requests and no access to credentials.

## Requirements

- The Herdr desktop app
- [Node.js](https://nodejs.org) 20 or later, available as `node`
- At least one of Claude Code, Codex or Antigravity CLI

Developed and tested on Windows 11. The code has no Windows-only parts, but macOS and Linux are untested.

## Installation

```sh
git clone https://github.com/daza1234/herdr-usage-meter.git
cd herdr-usage-meter
node install.mjs --claude --agy
```

Then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> in Herdr until the `usage-meter` layout appears.

Herdr replaces its own layouts on every start, so the installer copies `main` to a new layout and adds the block there. Your other layouts are not changed.

| Option | Effect |
|---|---|
| `--claude` | Connects Claude Code's status line |
| `--agy` | Connects Antigravity CLI's status line |
| `--layout <name>` | Adds the block to this layout, created if missing. Default: `usage-meter` |
| `--from <name>` | Layout to copy when creating one. Default: `main` |
| `--lang en` or `--lang id` | Sets the panel language |

Codex needs no option: its limits are read from its session logs.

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

## How it works

| Source | How it is read | File in `~/.usage-meter/` |
|---|---|---|
| Claude Code | `rate_limits` passed to the status line | `claude.json` |
| Antigravity CLI | `quota` passed to the status line | `agy.json` |
| Codex | Latest limits in `~/.codex/sessions` | `codex.json` |
| CPU and memory | Node's `os` module | `sys.json` |

`main.js` draws the panel and starts `collect.mjs`, which does the reading.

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
