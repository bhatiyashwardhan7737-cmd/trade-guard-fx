# What the checks mean, and what the evidence says about common setups

## The five verdicts

The verdict is decided in this order; the first that applies wins.

| Verdict | Means | Triggered by |
|---|---|---|
| **STOP** | No new trades now | Your discipline status is RED: a loss limit, the day's trade count, two losses in a row today, or total open risk at its cap |
| **NO TRADE** | Do not take this trade | Any hard rule: no stop; stop or target on the wrong side; price already through the stop or past the target; reward:risk below 1 after costs; spread 25%+ of the stop; the smallest lot risks too much or the margin is not there; your lots risk more than the budget allows; **the main trend and the dollar (or yen) are both against the trade, whatever the score**; a "stop hunt" whose 1-hour candle closed more than 1 ATR past the level; or a setup score below 45 |
| **WAIT** | Not yet | The cooldown after a loss; from 30 minutes before high-impact news until one full 1-hour candle has closed after it; the rollover hours; the market closed, on its daily break or a holiday; price more than 0.6 ATR from your entry; price stretched 3+ ATR on the 15-minute chart in the trade's direction; a stop hunt that no closed 1-hour candle has confirmed; an extreme day (a move twice the normal daily range) |
| **CAUTION** | Allowed at half size | A score below your GO bar (65); a trade against the main trend, whatever it scores; a support or resistance level less than 1R away, before the target; or more than two warnings |
| **GO** | The checklist passed | Everything else |

GO means the plan passes the user's rules. It does not mean the trade will win: see the evidence below.

**Every verdict expires** after 30 minutes, at the next news blackout or at the next change of session, whichever comes first. After that, run the check again. **A WAIT never means "leave an order".** Set a price alert and run the check again when it triggers: a resting limit order fills exactly when price is falling through the level, with no check at all.

## The setup score (0-100)

| Part | Points | Full points when |
|---|---|---|
| Bigger trend: daily for intraday, long-term (200-day) for swing | 20 | It points your way strongly |
| Trade timeframe trend: 15-minute for intraday, daily for swing | 20 | It points your way strongly |
| Dollar backdrop (the dollar index; USDJPY for GBPJPY; none for oil and US30, which get 7) | 15 | The driver is moving your way |
| Momentum: RSI from your side | 10 | 50-70 (strong but not stretched). Nothing above 75 for a buy or below 25 for a sell |
| Session (intraday) or volatility (swing) | 10 | London-New York overlap (the New York morning for oil and US30); or volatility in its normal range |
| Location | 10 | Intraday: on your side of the day open. Swing: near the 20-day average. And at least 1R of room to the next level |
| Plan quality | 15 | Reward:risk 2.5+ after costs, a stop of 0.5-3 ATR, and a spread under 10% of the stop |

Grades: A 75+, B 60-74, C 45-59, D below 45. `-v` on a check shows every part with its detail. `scan` scores each market both ways for a standard plan (entry now, stop 1 ATR for intraday or 1.5 daily ATR for swing, target 2R), and marks the sides a rule would hold back whatever the score: x NO TRADE, ~ CAUTION at best, w WAIT.

## The warnings

- **Against the trend**: the daily trend (intraday), or the long-term or daily trend (swing), points the other way. CAUTION at best. If the dollar (or yen) is against the trade too, NO TRADE.
- **Chasing**: price is 3+ ATR from its 20-day average in your direction. **RSI 80+ / 20-**: daily momentum is stretched. (3+ ATR from the 21-bar average on the 15-minute chart is a WAIT, not a warning.)
- **A level within 1R**: support or resistance (previous day, pivots, swing points, the Asian range, the 52-week extremes) sits between entry and target. CAUTION at best.
- **Stop under 0.35 ATR**: inside normal noise. **Stop over 3.5 ATR**: probably not where the idea fails, and it forces a tiny size.
- **Spread 10%+ of the stop**, **costs eating much of the reward**, **margin over 50% of the balance**.
- **News**: high-impact news later today (intraday), or while the trade is held (swing). **Late New York**: after 15:00.
- **Correlated positions**: a third open trade on the same side of one currency.

## Stop hunts (sweeps)

Price trades through a level where stops rest, then comes back. Buying the moment it trades through is how a small idea becomes a large loss: on the prices set aside for the test, entries made without waiting lost 0.17 to 0.28R a trade, and waiting for a closed candle cut that to 0.04 to 0.14R. Waiting makes the loss smaller. It does not make stop hunts a winning setup (`backtest-results.md`). So the check has a mode for it:

```bash
node scripts/tg.mjs check XAUUSD buy --setup sweep --level 3770 --target 3800 --now 3773
```

| Stage | Verdict |
|---|---|
| Price has not traded through the level in the last 24 hours | WAIT |
| It has, and no 1-hour candle has closed back yet | WAIT, with the time of the next close |
| A 1-hour candle closed more than 1 ATR past the level | NO TRADE: a real break |
| A 1-hour candle closed back on the right side | Confirmed. Entry is the current price, the stop goes beyond the sweep's low or high, reward:risk is worked out again, and every other check still decides |
| Confirmed more than 3 hours ago, or price has gone past the sweep's low or high again | WAIT for a new one |

An open candle never counts. Gold, silver, oil and US30 need `--now`, because the candles are futures prices.

## Common setups, as tested

The backtest ran each rule on all eight markets with hourly data from 2024 to December 2026, after spread, slippage on stops and swap. Full tables are in `backtest-results.md`; the 95% interval is the range the true average plausibly lies in.

| Setup | How it was tested | Result after costs |
|---|---|---|
| Trend pullback (swing) | Uptrend on the daily and long-term charts, RSI back to 40-60, a dip to the 20-day average (sells mirror it); stop 1.5 ATR, target 2R | +0.06R a trade, interval -0.19 to +0.31 (162 trades). Buys did better than sells; the first year better than the second |
| 20-day breakout (swing) | Close beyond the prior 20-day high or low | +0.01R, interval -0.21 to +0.23 (174). Metals did well on about 19 trades each; yen pairs, GBPUSD and US30 did badly |
| RSI(2) mean reversion (swing) | Buy a 2-day RSI under 10 above the 200-day average (sell the mirror); exit on a close back across the 5-day average | Won 66% of trades and averaged +0.03R, interval -0.04 to +0.09 (145): a high win rate with no proven edge |
| Random entry (swing) | 10% chance a day, random direction, same stop and target | +0.05R, interval -0.10 to +0.21: about the same as the rules |
| London breakout of the Asian range (intraday) | The first hourly close beyond the Asian range; stop on the far side of the range, target 2R, out by 16:00 New York | +0.03R, interval 0.00 to +0.07 (3,252 trades, 46.6% won). The closest to an edge, but it clears zero only with US30 in it, whose spread is an estimate. Without US30: +0.03R, interval just below zero to +0.06 |
| With the trend at 08:00 London (intraday) | Daily and hourly trends agree, price on the same side of the day open | -0.06R, interval -0.13 to +0.01 |
| Coin flip at 08:00 London (intraday) | Random direction every day | -0.08R, interval -0.11 to -0.05: this is what costs do to random trading |

What the score added: on swing signals, grade D setups lost (-0.13R, interval -0.25 to 0.00, 47 trades) and grade A did best (+0.10R, interval -0.15 to +0.36, 202 trades, not proven). For day trades a higher score did not mean a better trade, neither here nor when the check's own verdicts were replayed on prices set aside for it. So the score is there to keep out the worst setups. Do not read 80 as safer than 66.

## Placing stops and targets

- Put the stop beyond a level that proves the idea wrong: the other side of the Asian range, the previous day's high or low, a swing point. Charts on MetaTrader show the bid price, and a sell's stop triggers on the ask (bid plus spread), so put a sell's stop the spread further away.
- `analyze SYMBOL` lists those levels and volatility-based reference distances (1 and 1.5 ATR). Present them as options, never as the user's plan.
- Aim the target at, or just before, the next level in the way. The check warns when a level sits within 1R.
- Once the trade is on, never move the stop further away. Moving it to break-even or trailing it is a plan choice; log it.

## What the checks are designed to catch

Stops inside the spread; entries in the minutes around a data release; entries at the rollover; chasing after a big day; a fourth trade after three losers; positions the account cannot carry; and four positions that are one dollar bet. So are day trades held through CPI, limit orders filled while price falls through a level, and counter-trend trades with a good-looking score. These are the mistakes that turn a small negative expectancy into a large one.
