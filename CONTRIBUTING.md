# Contributing

Thanks for helping. Trade Guard FX is meant to stay small, dependency-free and honest, so a few ground rules.

## Ground rules

- **Never add order placement.** No code that places, modifies or cancels orders, and no broker trading APIs. Read-only data only.
- **Never ask for secrets.** No broker passwords, PINs, one-time codes or API secrets, in code, docs or prompts.
- **No new runtime dependencies.** The engine, skill and extension run on plain Node 18+ and Chrome with nothing to install. Dev tools must also stay dependency-free.
- **Evidence before claims.** A new check or a change to the score needs a reason: a source, or a backtest that was fixed before it was run. Report results after costs, with the number of trades and an interval. Do not tune a rule on the same data you report it on. The replay's locked part (19 June to 10 December 2026) was read on 11 December 2026, so it can no longer judge a new rule: use prices from after that day.
- **Plain wording.** Verdicts and messages say what was checked and what to do, in sentence case, without hype. They describe the user's own rules, never advice.

## Working on the code

```bash
npm test          # unit tests, and a check that the engine copies are in sync
npm run sync      # after editing engine/, copy it into the skill and the extension
npm run dev       # preview the side panel at http://localhost:5179/panel.html (?now=YYYY-MM-DDTHH:MM simulates a New York time, ?tab=market opens a tab)
npm run backtest  # common setups over about two years (a few minutes)
npm run replay    # the check's own verdicts over about two years (about 20 minutes)
npm run icons     # redraw the extension icons
npm run package   # build the release zips in dist/
```

Edit the engine only in `engine/`. The copies in `skills/trade-guard-fx/scripts/engine/` and `extension/engine/` are generated, and `npm test` fails if they are stale.

In `skills/trade-guard-fx/SKILL.md`, write amounts as "2.12 USD", never a dollar sign followed by a digit: Claude Code replaces `$0`, `$1`, `$2`... in a skill with the words passed to it. `npm test` checks this.

The side panel has no build step: it is plain ES modules. Keep it working at 360-420 px wide, in light and dark themes, with the keyboard, and with reduced motion. The dev server forwards only the two data paths the panel needs; keep it that way.

Every verdict shows what the check's own verdicts did on prices set aside for the test. Those numbers live in `engine/track-record.js`, and `tests/track-record.test.mjs` compares them with the newest files in `backtest/results/`. Replace a whole block at a time, from one result file, and never round a number up.

## Facts that change

| What | Where | Checked through |
|---|---|---|
| Instrument specifications, default spreads, leverage caps, policy rates | `engine/instruments.js` | `SPECS_AS_OF` |
| Market holidays and early closes | `engine/clock.js` | `HOLIDAYS_COMPLETE_THROUGH` |
| Central-bank decision dates | `engine/calendar.js` | `CENTRAL_BANKS_THROUGH` |

When you update them:

1. Link the exchange notice, central-bank calendar or broker page in the pull request.
2. Update the date constant and the matching reference note in `skills/trade-guard-fx/references/`.
3. Add or adjust a test with a hand-checked example.

Each autumn, add the next year's holidays and central-bank meeting dates once they are published. Policy rates feed only the swap estimate; update them after a rate decision that moves them by a quarter point or more.

## Pull requests

Keep each pull request to one change, describe what you checked by hand, and include the output of `npm test`. Be kind in reviews.
