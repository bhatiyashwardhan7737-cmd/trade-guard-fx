# Plan for the locked test

Written on 11 December 2026, before opening it. The locked part is 19 June to 10 December 2026. It is opened once.

## What goes to the final test

1. **The skill, version 1.1, all fixes.** GO verdicts, all eight markets, entries 14:00-17:00 UTC, target 1:1 after the spread. Build: 1,078 trades, 46.4% won, -0.101R on average. Choose: 420 trades, 48.6%, -0.045R.
2. **The best rule the search found.** Sell gold while the daily trend is up and the 15-minute RSI is 30 to 50, entries from 08:00 London to 13:00 New York, target 1:1 after the spread. Build: 405 trades, 55.8%, +0.155R (range -0.00 to +0.30). Choose: 83 trades, 62.7%, +0.273R (range +0.07 to +0.44). It is the best of 128,304 filters, so part of that is luck, and it goes against Fix 1.

## Pass marks

60% won or more at 1:1 or better; average R after costs above zero, low end of the 95% range included; 100 trades or more; a better average than random entries.

## What every verdict will show

The locked result of the skill's own verdicts, win rate next to average R, whatever it turns out to be. It uses entries from 08:00 London to 13:00 New York, because that window has the most trades, and the target (1:1, 1:1.5 or 1:2) nearest to the plan being checked.

## Tried on build and choose, and dropped

- **Seven other score weightings**, two of them fitted on build. None ranked the score bands in both parts at every target, and none made money in both parts. The weights stay as they were.
- **128,304 filter combinations.** 22,970 had 100 or more trades on build. Five of those won 60% or more at a profit; one still did on choose, with 38 trades. The 52 that looked clearly profitable on build averaged +0.162R there and +0.026R on choose.
- **A learned model** (boosted trees). Its best 1% of picks at 1:1 won 62.1% on build (+0.261R) and 43.6% on choose (-0.105R).
- **US30 with the dollar as a driver.** The average moved by under 0.1R, not always up. Left off.

## Command

    node skills/trade-guard-fx/scripts/replay.mjs --locked --out backtest/results

## After the test

Added later on 11 December 2026. Everything above is unchanged. The locked part was opened once, and both candidates failed.

1. **The skill, version 1.1, all fixes.** 431 trades, 43.4% won, -0.14R on average (range -0.26 to -0.03). Random entries: 46.3%, -0.08R. It meets only the pass mark for the number of trades.
2. **The gold rule from the search.** 35 trades, 54.3% won, +0.08R (range -0.22 to +0.31). Not enough trades, and under 60%.

Three things were done after the run. None of them changes a rule.

- A "CAUTION only" line was added to the report, worked out from the trades of the same run, because a CAUTION verdict shows its own win rate.
- Rounding in the reports no longer favours the skill: an exact half goes down.
- The hourly prices the test used were compared with real 5-minute prices from its last two months. See `references/backtest-results.md` in the skill.
