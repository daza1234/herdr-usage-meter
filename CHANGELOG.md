# Changelog

## v1.5.2 (2026-12-25): New preview pictures

- The README shows the current sidebar panel
- A second picture shows the bottom bar with tokens and cost per agent
- Both pictures use example data; the mod itself has not changed

## v1.5.1 (2026-12-25): Limits that drop early no longer stick at the old number

- A limit that goes down before its reset time now shows the new number instead of the old, higher one
- Idle sessions that keep repeating old numbers are ignored
- A new session's first report still keeps the higher number until that session reports a change

## v1.5.0 (2026-12-25): Tokens and cost for Pi, Kilo and Command Code

- Pi, Kilo and Command Code join the bar with tokens and cost
- Kilo's database is opened read-only, and forked sessions count once
- Command Code support follows its source code and has not been tried on real sessions yet
- Agents not used for 30 days leave the bar until you use them again

## v1.4.0 (2026-12-25): Automatic prices for new models

- Models without a checked price now get one from the public models.dev list, downloaded once a day
- Prices checked by hand always win, and a changed price only counts from that day on
- Gemini 4 Argon now has a price, including its increase on December 1
- Nothing about your usage is sent; USAGE_METER_OFFLINE=1 turns the download off

## v1.3.0 (2026-12-25): Token and API cost for Grok

- The bottom bar and the total now include Grok's tokens and what they would cost at API prices
- Prices for grok-4.7 and grok-4.6, with the long-context rate above 200K prompt tokens
- Grok shows tokens and cost only, not its limits

## v1.2.0 (2026-12-23): Tokens and API cost for each agent

- A bar at the bottom shows the tokens each agent used and what they would cost at API prices
- A tick marks the agents open in Herdr
- Click the total to switch between today and the last 30 days; hover an agent for the cost per model
- Totals are kept even after the agents delete their old logs

## v1.1.0 (2026-12-23): English by default

- The panel is in English unless you choose Indonesian with --lang id.

## 1.0.0 - 2026-12-23

First release.

- Claude Code, Codex and Antigravity limits with time left until reset
- CPU and memory
- Foldable groups and a compact view for narrow sidebars
- English and Indonesian
- Installer that keeps existing layouts and status line commands
