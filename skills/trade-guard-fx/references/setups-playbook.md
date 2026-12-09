# What the checks mean, and what the evidence says about common setups

## The five verdicts

The verdict is decided in this order; the first that applies wins.

| Verdict | Means | Triggered by |
|---|---|---|
| **STOP** | No new trades now | Your discipline status is RED: a loss limit, the day's trade count, two losses in a row today, or total open risk at its cap |
| **NO TRADE** | Do not take this trade | Any hard rule: no stop; stop or target on the wrong side; price already through the stop or past the target; reward:risk below 1 after costs; spread 25%+ of the stop; the smallest lot risks too much or the margin is not there; your lots risk more than the budget allows; or a setup score below 45 |
| **WAIT** | Not yet | Timing: the cooldown after a loss; within 30 minutes before or 15 after high-impact news; the rollover hours; the market closed, on its daily break or a holiday; price more than 0.6 ATR from your entry; an extreme day (a move twice the normal daily range) |
| **CAUTION** | Allowed at half size | A score below your GO bar (65), or more than two warnings |
| **GO** | The checklist passed | Everything else |

GO means the plan passes the user's rules. It does not mean the trade will win: see the evidence below.

## The setup score (0-100)

| Part | Points | Full points when |
|---|---|---|
| Bigger trend: daily for intraday, long-term (200-day) for swing | 20 | It points your way strongly |
| Trade timeframe trend: 15-minute for intraday, daily for swing | 20 | It points your way strongly |
| Dollar backdrop (the dollar index; USDJPY for GBPJPY; none for oil) | 15 | The driver is moving your way |
| Momentum: RSI from your side | 10 | 50-70 (strong but not stretched) |
| Session (intraday) or volatility (swing) | 10 | London-New York overlap; or volatility in its normal range |
| Location | 10 | Intraday: on your side of the day open. Swing: near the 20-day average. And at least 1R of room to the next level |
| Plan quality | 15 | Reward:risk 2.5+ after costs, a stop of 0.5-3 ATR, and a spread under 10% of the stop |

Grades: A 75+, B 60-74, C 45-59, D below 45. `-v` on a check shows every part with its detail. `scan` scores each market both ways for a standard plan (entry now, stop 1 ATR for intraday or 1.5 daily ATR for swing, target 2R).

## The warnings

- **Against the trend**: the daily trend (intraday) or long-term trend (swing) points the other way.
- **Chasing**: price is 3+ ATR from its 20-day average in your direction. **Stretched**: 3+ ATR from the 21-bar average on the 15-minute chart. **RSI 80+ / 20-**: daily momentum is stretched.
- **A level within 1R**: support or resistance (previous day, pivots, swing points, the Asian range, the 52-week extremes) sits between entry and a distant target.
- **Stop under 0.35 ATR**: inside normal noise. **Stop over 3.5 ATR**: probably not where the idea fails, and it forces a tiny size.
- **Spread 10%+ of the stop**, **costs eating much of the reward**, **margin over 50% of the balance**.
- **News**: high-impact news later today (intraday), or while the trade is held (swing). **Late New York**: after 15:00.
- **Correlated positions**: a third open trade on the same side of one currency.

## Common setups, as tested

The backtest ran each rule on gold, silver, oil, EURUSD, GBPUSD, USDJPY and GBPJPY with hourly data from 2024 to December 2026, after spread, slippage on stops and swap. Full tables are in `backtest-results.md`; the 95% interval is the range the true average plausibly lies in.

| Setup | How it was tested | Result after costs |
|---|---|---|
| Trend pullback (swing) | Uptrend on the daily and long-term charts, RSI back to 40-60, a dip to the 20-day average (sells mirror it); stop 1.5 ATR, target 2R | +0.08R a trade, interval -0.19 to +0.35 (141 trades). Buys did better than sells; the first year better than the second |
| 20-day breakout (swing) | Close beyond the prior 20-day high or low | +0.04R, interval -0.18 to +0.25 (153). Metals did well on about 19 trades each; yen pairs did badly |
| RSI(2) mean reversion (swing) | Buy a 2-day RSI under 10 above the 200-day average (sell the mirror); exit on a close back across the 5-day average | Won 65% of trades and averaged 0.00R: a high win rate with no edge |
| Random entry (swing) | 10% chance a day, random direction, same stop and target | +0.05R, interval -0.10 to +0.22: about the same as the rules |
| London breakout of the Asian range (intraday) | First break of the Asian high or low after 08:00 London; stop 1 ATR, target 2R, out by 15:00 New York | +0.03R, interval -0.01 to +0.06 (2,872 trades). The closest to an edge, but it does not clear zero |
| With the trend at 08:00 London (intraday) | Daily and hourly trends agree, price on the same side of the day open | -0.05R, interval -0.12 to +0.02 |
| Coin flip at 08:00 London (intraday) | Random direction every day | -0.09R, interval -0.14 to -0.05: this is what costs do to random trading |

What the score added: among swing signals, grade D setups lost clearly (-0.18R, interval -0.32 to -0.05, 45 trades) while grade A did best (+0.14R, not significant). The intraday score did not separate winners from losers. So the score is most useful for keeping out the worst setups, which is how the checklist uses it.

## Placing stops and targets

- Put the stop beyond a level that proves the idea wrong: the other side of the Asian range, the previous day's high or low, a swing point. Charts on MetaTrader show the bid price, and a sell's stop triggers on the ask (bid plus spread), so put a sell's stop the spread further away.
- `analyze SYMBOL` lists those levels and volatility-based reference distances (1 and 1.5 ATR). Present them as options, never as the user's plan.
- Aim the target at, or just before, the next level in the way. The check warns when a level sits within 1R.
- Once the trade is on, never move the stop further away. Moving it to break-even or trailing it is a plan choice; log it.

## What the checks are designed to catch

Stops inside the spread; entries in the minutes around a data release; entries at the rollover; chasing after a big day; a fourth trade after three losers; positions the account cannot carry; and four positions that are one dollar bet. These are the mistakes that turn a small negative expectancy into a large one.
