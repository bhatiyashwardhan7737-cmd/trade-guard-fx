# Test results: what the check and the common setups did after costs

Run on 11 December 2026 on eight markets: gold, silver, WTI oil and US30 (futures
prices, as in the live checks), EURUSD, GBPUSD, USDJPY and GBPJPY. Use this page
when someone asks how accurate the tool is, what win rate to expect, or whether a
setup works. Every table, assumption and version that was tried is in the
repository under `backtest/results/`: `replay-2026-12-11.md` for part 1 and
`backtest-2026-12-11.md` for part 2.

- **R** is what you lose at the stop with the spread included, which is how Trade
  Guard sizes a trade. +0.10R means making 10% of that risk on an average trade.
- **95% range** is where the true average plausibly lies. A range that includes
  zero is no proof of an edge.

## The short answer

**Does a GO win 60-70% of the time and make money? No.** This is what GO did at
1:1 on prices set aside for the test, 19 June to 10 December 2026:

| Entries | Trades | Won | Average after costs | 95% range | Random entries |
|---|---|---|---|---|---|
| 14:00-17:00 UTC (7:30-10:30 PM in India) | 431 | 43.4% | −0.14R | −0.26 to −0.03 | 46.3%, −0.08R |
| 08:00 London to 13:00 New York | 968 | 47.0% | −0.08R | −0.14 to 0.00 | 45.6%, −0.10R |

The pass marks were written down before that part was opened:

| Pass mark | GO, 14:00-17:00 UTC | Met |
|---|---|---|
| 60% won or more, at 1:1 or better | 43.4% | No |
| Average above zero after costs, the whole 95% range too | −0.14R, −0.26 to −0.03 | No |
| 100 trades or more | 431 | Yes |
| A better average than random entries | −0.14R against −0.08R | No |

Say it like this: "GO means your plan passes your rules. On prices kept aside for
the test, GO trades won 43-47% of the time at 1:1 and lost money on average. The
check helps you avoid the worst trades and keep your limits. It does not pick
winners." None of the common setups in part 2 has a proven edge either.

This is no reason to put real money on a GO. Suggest 100 paper trades first,
logged in the journal, and judge them by the average result in R.

## 1. The check's own verdicts

Run with `node scripts/replay.mjs`. The whole check ran on every hour of two
years, both ways, on all eight markets, with the same code that runs live and
only what was known at that moment.

- **Three parts, split by date:** build (22 July 2024 to 26 December 2025), choose
  (to 18 June 2026) and set aside (19 June to 10 December 2026). The rules and the
  pass marks were fixed first. The last part was then opened once.
- **Trades:** entry at the next hour's open, a stop of one hourly ATR, out by 16:00
  New York, one trade at a time per market. Full spread, half a spread of extra
  slippage on stops, gaps filled at the open. If one hour touches both the stop
  and the target, it counts as a loss.
- **Targets** are 1, 1.5 and 2 times the risk after the spread. A plain 1:1 is
  always NO TRADE live, because the spread takes it below 1. It was tested as
  well: GO won 45.0% and lost 0.14R at 14:00-17:00 UTC, 49.3% and 0.08R over the
  longer hours.

### On the prices set aside, entries 14:00-17:00 UTC

| What was traded | Target | Trades | Won | Average | 95% range |
|---|---|---|---|---|---|
| Random: every hour, both ways | 1:1 | 7,856 | 46.3% | −0.08R | −0.09 to −0.08 |
| Random: every hour, both ways | 1:1.5 | 7,856 | 43.2% | −0.08R | −0.10 to −0.06 |
| Random: every hour, both ways | 1:2 | 7,856 | 42.0% | −0.08R | −0.10 to −0.05 |
| Skill 1.0.1, GO | 1:1 | 829 | 45.0% | −0.11R | −0.21 to −0.02 |
| Skill 1.0.1, GO | 1:1.5 | 1,192 | 42.2% | −0.09R | −0.18 to +0.01 |
| Skill 1.0.1, GO | 1:2 | 1,242 | 39.3% | −0.10R | −0.20 to 0.00 |
| **Skill 1.1, GO** | 1:1 | 431 | 43.4% | −0.14R | −0.26 to −0.03 |
| **Skill 1.1, GO** | 1:1.5 | 533 | 42.0% | −0.11R | −0.24 to 0.00 |
| **Skill 1.1, GO** | 1:2 | 580 | 39.8% | −0.13R | −0.26 to 0.00 |
| Skill 1.1, CAUTION | 1:1 | 1,666 | 48.4% | −0.06R | −0.12 to 0.00 |
| Skill 1.1, CAUTION | 1:1.5 | 1,466 | 43.3% | −0.06R | −0.14 to +0.02 |
| Skill 1.1, CAUTION | 1:2 | 1,381 | 43.0% | −0.04R | −0.13 to +0.04 |
| Stop hunt, entered without waiting | 1:1 | 795 | 40.5% | −0.24R | −0.31 to −0.16 |
| Stop hunt, entered without waiting | 1:1.5 | 791 | 37.9% | −0.17R | −0.26 to −0.08 |
| Stop hunt, entered without waiting | 1:2 | 785 | 35.3% | −0.17R | −0.28 to −0.05 |
| Stop hunt, after a closed 1-hour candle | 1:1 | 575 | 45.6% | −0.09R | −0.16 to −0.02 |
| Stop hunt, after a closed 1-hour candle | 1:1.5 | 572 | 43.4% | −0.05R | −0.12 to +0.03 |
| Stop hunt, after a closed 1-hour candle | 1:2 | 565 | 42.1% | −0.04R | −0.11 to +0.04 |

### On the prices set aside, entries from 08:00 London to 13:00 New York

This window has the most trades, so its GO and CAUTION rows are the numbers shown
on every verdict.

| What was traded | Target | Trades | Won | Average | 95% range |
|---|---|---|---|---|---|
| Random: every hour, both ways | 1:1 | 21,504 | 45.6% | −0.10R | −0.11 to −0.10 |
| Random: every hour, both ways | 1:1.5 | 21,504 | 39.8% | −0.10R | −0.11 to −0.08 |
| Random: every hour, both ways | 1:2 | 21,504 | 36.9% | −0.09R | −0.12 to −0.07 |
| Skill 1.0.1, GO | 1:1 | 1,639 | 45.8% | −0.10R | −0.16 to −0.03 |
| Skill 1.0.1, GO | 1:1.5 | 2,322 | 40.5% | −0.07R | −0.14 to 0.00 |
| Skill 1.0.1, GO | 1:2 | 2,296 | 36.7% | −0.07R | −0.14 to +0.01 |
| **Skill 1.1, GO** | 1:1 | 968 | 47.0% | −0.08R | −0.14 to 0.00 |
| **Skill 1.1, GO** | 1:1.5 | 1,179 | 41.6% | −0.06R | −0.13 to +0.01 |
| **Skill 1.1, GO** | 1:2 | 1,229 | 39.0% | −0.05R | −0.13 to +0.03 |
| Skill 1.1, CAUTION | 1:1 | 3,817 | 47.9% | −0.06R | −0.10 to −0.03 |
| Skill 1.1, CAUTION | 1:1.5 | 3,111 | 41.2% | −0.06R | −0.11 to −0.02 |
| Skill 1.1, CAUTION | 1:2 | 2,741 | 38.5% | −0.04R | −0.10 to +0.01 |
| Stop hunt, entered without waiting | 1:1 | 1,778 | 38.4% | −0.28R | −0.33 to −0.24 |
| Stop hunt, entered without waiting | 1:1.5 | 1,761 | 35.1% | −0.22R | −0.27 to −0.16 |
| Stop hunt, entered without waiting | 1:2 | 1,741 | 32.2% | −0.20R | −0.27 to −0.13 |
| Stop hunt, after a closed 1-hour candle | 1:1 | 1,243 | 43.4% | −0.14R | −0.18 to −0.10 |
| Stop hunt, after a closed 1-hour candle | 1:1.5 | 1,228 | 39.6% | −0.11R | −0.16 to −0.04 |
| Stop hunt, after a closed 1-hour candle | 1:2 | 1,209 | 38.0% | −0.08R | −0.15 to 0.00 |

### What each new rule did

- **Waiting for a closed candle is the one rule that clearly helped.** Entering a
  stop hunt the moment price broke the level lost 0.17 to 0.28R a trade. Waiting
  for a 1-hour candle to close back inside cut the loss to half of that or less.
  It was still a loss.
- **Against the trend, stretched price, and waiting a full candle after news** each
  moved the average GO by 0.03R or less, not always up. They stay because each one
  stops a known way of breaking a plan, and the news rule's worth is understated
  here: the test fills stops at news as if spreads were normal.
- **Together they halve the number of GO trades** (41-55% fewer). The total loss
  in R fell by 34-63%, mostly because there were fewer trades, not because each one
  was better.
- **No pending orders:** an order left at a level lost 0.07 to 0.27R a trade.
  Checking again at an alert gave too few trades to compare (25 at most).

### On real 5-minute prices, the last two months

Live, the check also reads 5-minute prices. Yahoo keeps those for 60 days only, so
the two-year test used hourly ones in their place. From 28 September 2026 (10
October for metals, oil and US30) both exist, and they were compared:

- The verdict was the same 82% of the time, but only about half of the GOs on
  5-minute prices were also GO on hourly ones. So the test shows what GO is worth on
  average, not what one particular GO would have done.
- The results were alike, and slightly better with 5-minute prices. GO at 1:1:

| Entries | Prices | Trades | Won | Average | 95% range | Random entries |
|---|---|---|---|---|---|---|
| 14:00-17:00 UTC | 5-minute | 165 | 52.1% | −0.02R | −0.12 to +0.06 | 46.0%, −0.09R |
| 14:00-17:00 UTC | hourly | 153 | 49.0% | −0.05R | −0.21 to +0.11 | 46.0%, −0.09R |
| 08:00 London to 13:00 New York | 5-minute | 373 | 53.1% | +0.03R | −0.02 to +0.08 | 45.5%, −0.10R |
| 08:00 London to 13:00 New York | hourly | 348 | 52.6% | +0.03R | −0.08 to +0.15 | 45.5%, −0.10R |

Better than random in these two months, still well under 60%, and no proof of a
profit.

### Neither GO nor a higher score picks winners

CAUTION trades did as well as GO trades, or a little better (tables above), and
higher scores did not win more.

Every hour, both ways, on the prices set aside (won, average):

| Entries | Target | 75 or more | 65-74 | 45-64 | Under 45 |
|---|---|---|---|---|---|
| 14:00-17:00 UTC | 1:1 | 45.0%, −0.12R | 46.6%, −0.09R | 47.2%, −0.06R | 45.6%, −0.10R |
| 14:00-17:00 UTC | 1:2 | 41.1%, −0.10R | 42.9%, −0.05R | 42.7%, −0.07R | 41.3%, −0.09R |
| 08:00 London to 13:00 New York | 1:1 | 47.0%, −0.08R | 46.5%, −0.09R | 46.4%, −0.09R | 44.0%, −0.13R |
| 08:00 London to 13:00 New York | 1:2 | 38.3%, −0.06R | 38.1%, −0.07R | 36.7%, −0.10R | 35.5%, −0.12R |

Every band lost money. Over the longer hours the lowest scores lost the most,
which is what NO TRADE keeps out, but that was not so in the build part. Seven
other weightings were tried on the build and choose parts. None ranked the bands
at every target, so the weights stay. Never tell a user that 80 is safer than 66.

### Closest calls, none proven

- **Gold stop hunts that the check let through** (GO or CAUTION, 14:00-17:00 UTC,
  1:2): 38 trades, 60.5% won, +0.33R (+0.03 to +0.61) on the prices set aside.
  Not enough data. It was noticed afterwards among hundreds of results. Over the
  whole two years it is 122 trades, 56.6% and +0.12R (−0.05 to +0.29), and over the
  longer hours it lost money (62 trades, 41.9%, −0.06R). It is the sensible idea to
  follow on paper, nothing more.
- **Gold scoring 75 or more** (every such hour, 14:00-17:00 UTC, 1:1): 120 entries,
  60.8% won, +0.13R (−0.14 to +0.32) on the prices set aside. The range includes
  zero, and on the build part, the longest one, the same scores won 46.8% and lost
  0.10R (222 entries). It is one of 144 score groups. Gold's GO trades won 45.6%
  (57 trades, −0.05R).
- **Selling gold in a daily uptrend with the 15-minute RSI at 30-50**, the best of
  128,304 filters on the earlier parts: 55.8% and 62.7% there, then 35 trades,
  54.3% and +0.08R (−0.22 to +0.31); at 14:00-17:00 UTC, 18 trades and 61.1%. Not
  enough data, and it trades against the main trend, so the check will never call it
  GO.
- **A learned model** won 62.1% on the build part and 43.6% on the next one. That
  is what fitting noise looks like.

Nothing else in the report reached 60% on the prices set aside with more than 14
trades.

### Limits of this test

- The part set aside is not perfectly unseen: this project's earlier backtest of
  common setups covered the same months. No result of the check itself on them was
  computed before the one run.
- The test had hourly prices only (see the section above).
- Only Fed, CPI, jobs-report and oil-stock dates were replayed, and VIX is the
  previous day's close. Your own limits, cooldowns and account size were not part
  of it.

## 2. Common setups, over the whole period

Run with `node scripts/backtest.mjs`. Swing trades and day trades, entries from
May 2024 (swing: 31 December 2024) to 10 December 2026.

- **Rules:** fixed before the first run on 8 December, nothing tuned since. Swing:
  trend pullback, 20-day breakout, RSI(2) mean reversion, random entries, and
  every day in both directions, with a 1.5 ATR stop, a 2R target and a 15-day
  time limit (RSI-2 has its own exit). Intraday: London breakout of the Asian
  range, a with-the-trend entry at 08:00 London and a coin flip at 08:00 London,
  flat by 16:00 New York.
- **Costs:** a standard account's spread once a round trip (EURUSD 1.2 pips,
  GBPUSD 1.5, USDJPY 1.4, GBPJPY 3, gold $0.30, silver $0.03, oil $0.04, US30 2.5
  points), half a spread of extra slippage on every stop, weekend gaps filled at
  the open, and swap charged at each rollover (triple on Wednesdays, Fridays for
  oil and US30), estimated from policy rates plus a broker markup. Swap credits
  were not counted.

| Rule | Trades | Win rate | After costs | 95% interval |
|---|---|---|---|---|
| Swing: trend pullback | 162 | 43.8% | +0.06R | −0.19 to +0.31 |
| Swing: 20-day breakout | 174 | 42.0% | +0.01R | −0.21 to +0.23 |
| Swing: RSI(2) mean reversion | 145 | 66.2% | +0.03R | −0.04 to +0.09 |
| Swing: random entry (baseline) | 184 | 41.9% | +0.05R | −0.10 to +0.21 |
| Swing: every day, both directions | 7,071 | 39.0% | −0.07R | −0.11 to −0.03 |
| Intraday: London breakout | 3,252 | 46.6% | +0.03R | 0.00 to +0.07 |
| Intraday: with the trend at 08:00 London | 1,473 | 35.7% | −0.06R | −0.13 to +0.01 |
| Intraday: coin flip at 08:00 London (baseline) | 4,763 | 35.0% | −0.08R | −0.11 to −0.05 |

How to read it:

- **No swing rule clearly beat random entries.** Their ranges all include zero.
- **The London breakout is the closest call, and not an edge to rely on.** Its
  range starts at +0.001R, and only with US30 in it, whose spread is an estimate.
  On the other seven markets it made +0.03R with a range of −0.002 to +0.063. It
  wins less than half its trades. With eight rules in the test, one landing just
  above zero can easily be luck.
- **Costs are the one sure thing.** Taking every possible swing trade lost 0.07R
  a trade; random day trades lost 0.08R, because the spread is a bigger share of
  a small stop. A rule has to beat these costs before it earns anything.
- **Results by market are mostly the market's trend.** Gold and silver rallied
  through 2025 and 2026, so long-leaning rules looked good there (20-day
  breakouts +0.67R on gold and +0.80R on silver, about 18 trades each) and lost
  on GBPUSD, USDJPY, GBPJPY and US30 (−0.29R to −0.52R). Twenty trades in one
  rally is a regime, not an edge. Do not tell a user a rule "works on gold" from
  this.
- **Halves disagree.** The trend pullback made +0.26R in the first half and lost
  0.19R in the second; the breakout did the reverse. That is what noise looks
  like.

### Win rate is a choice of target, not a skill

Same entries, same stop, only the target moved:

| Entries | Target 0.25R | 0.5R | 1R | 2R | 3R |
|---|---|---|---|---|---|
| Swing, every day, both directions: win rate | 79.8% | 66.2% | 49.5% | 39.0% | 37.9% |
| after costs | −0.02R | −0.03R | −0.04R | −0.07R | −0.07R |
| Swing, trend pullback: win rate | 83.0% | 71.6% | 52.4% | 43.8% | 44.6% |
| after costs | +0.02R | +0.05R | +0.01R | +0.06R | +0.07R |
| Intraday, 08:00 London, both directions: win rate | 71.6% | 63.1% | 49.1% | 34.7% | 29.5% |
| after costs | −0.19R | −0.14R | −0.12R | −0.09R | −0.07R |

A 70-80% win rate is easy: put the target close. It does not make money, because
the losses are bigger than the wins and costs come off every trade. When a user
asks for "60-70% accuracy", show them this table and steer them to expectancy
after costs (win rate times average win, minus loss rate times average loss).

### What the setup score adds on swing trades

- Across every possible daily entry, scores of 65 or more made 0.00R a trade
  (42.2% won, −0.15 to +0.16) and scores below 65 lost 0.11R (37.1% won, −0.21 to
  −0.01). So the score helps to avoid bad trades; it does not find good ones. 75+
  (−0.02R) did no better than 65-74 (+0.03R).
- On the signal trades, scores under 45 lost 0.13R (47 trades, −0.25 to 0.00) and
  75+ made +0.10R (202 trades, −0.15 to +0.36): not proven.
- **The one line that looks like 60-70% at a profit:** RSI(2) trades scoring 65 or
  more won 68.9% and made +0.11R (+0.02 to +0.21). It is 45 trades in two years,
  one of dozens of slices of the same data, and its average win is only a quarter
  of the risk. Not enough data; do not present it as an edge.

The version of this page shipped with 1.0.0 and 1.0.1 had better-looking score
numbers for swing trades. They were wrong: in summer the dollar's daily close was
dated a day early, so the score saw it a day before it happened. See
`data-notes.md`.

### What a small account can take

At 1% risk a trade (up to 10% over, as Trade Guard allows), the smallest
position, 0.01 lot (0.1 on US30), has to fit the budget. Share of signals that
fit:

| Signals | Smallest position risks (median) | $200 | $1,000 | $5,000 | $10,000 |
|---|---|---|---|---|---|
| Gold, swing | $154 | 0% | 0% | 0% | 21% |
| Silver, swing | $207 | 0% | 0% | 0% | 23% |
| Oil, swing | $50 | 0% | 0% | 53% | 82% |
| US30, swing | $106 | 0% | 0% | 0% | 52% |
| EURUSD, swing | $12.72 | 0% | 33% | 100% | 100% |
| GBPUSD, swing | $13.90 | 0% | 13% | 100% | 100% |
| USDJPY, swing | $12.86 | 0% | 24% | 100% | 100% |
| GBPJPY, swing | $16.56 | 0% | 8% | 100% | 100% |
| Gold, intraday | $24.81 | 0% | 10% | 80% | 97% |
| Silver, intraday | $30.00 | 0% | 12% | 70% | 89% |
| Oil, intraday | $8.00 | 0% | 67% | 99% | 100% |
| US30, intraday | $14.56 | 0% | 34% | 98% | 100% |
| EURUSD, intraday | $2.37 | 44% | 99% | 100% | 100% |
| GBPUSD, intraday | $2.85 | 33% | 99% | 100% | 100% |
| USDJPY, intraday | $3.13 | 37% | 98% | 100% | 100% |
| GBPJPY, intraday | $4.17 | 22% | 94% | 100% | 100% |

- With **$200**, no swing trade on any of these markets fits 1% risk, and almost
  no gold, silver, oil or US30 day trade does. Only some currency day trades with
  tight stops fit. A single 0.01-lot gold day trade typically risks about $25,
  which is 12% of $200.
- Gold also ties up about $190-210 of margin per 0.01 lot at ESMA's 20:1, and US30
  about $235-245 per 0.1 lot. Higher leverage cuts the margin but not the risk.
- Rough account size for 1% risk at the smallest position on typical swing stops:
  currencies about $1,200-1,700, oil about $5,000, US30 about $10,000, gold about
  $15,000, silver about $20,000.

## Limits of both tests

- About two years of trades: one interest-rate cycle and a long metals rally.
- Futures stand in for spot gold, silver, oil and US30; contract rolls show up as
  small price jumps.
- The US30 spread is an estimate.
- Swap (swing trades only) uses today's policy rates for the whole period.
- The spread is the normal one all the time; real spreads widen around news, at
  the rollover and on holidays, so real costs are somewhat higher.
- Hourly fills, not tick data.

Past results do not predict future results. This is research, not investment
advice.
