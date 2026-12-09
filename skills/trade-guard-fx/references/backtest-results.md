# Backtest results: what the rules did after costs

Run on 8 December 2026 with `node scripts/backtest.mjs`. The full tables, every
assumption and the list of trades are in the repository under
`backtest/results/` (backtest-2026-12-08.md, .json, trades .json.gz). Use this
page when someone asks whether a setup works, how accurate the tool is, or what
win rate to expect.

## What was tested

- **Markets:** gold, silver and WTI oil (front-month futures, the same proxies the
  live checks use), and EURUSD, GBPUSD, USDJPY and GBPJPY.
- **Data:** Yahoo hourly prices from February 2024 (July 2024 for the futures) to
  7 December 2026, grouped into trading days that end at 17:00 New York, as on
  MetaTrader. Every trade is walked hour by hour. If one hour touches both the
  stop and the target, the stop counts first.
- **Costs:** a standard account's spread once a round trip (EURUSD 1.2 pips,
  GBPUSD 1.5, USDJPY 1.4, GBPJPY 3, gold $0.30, silver $0.03, oil $0.04), half a
  spread of extra slippage on every stop, weekend gaps filled at the open, and
  swap charged at each rollover (triple on Wednesdays, Fridays for oil),
  estimated from policy rates plus a broker markup. Swap credits were not counted.
- **R:** what you lose at the stop with the spread included, which is how Trade
  Guard sizes a trade. +0.10R means you make 10% of your risk per trade on
  average.
- **Rules:** fixed before the run, nothing tuned. Swing: trend pullback, 20-day
  breakout, RSI(2) mean reversion, random entries, and every day in both
  directions, with a 1.5 ATR stop, a 2R target and a 15-day time limit (RSI-2 has
  its own exit). Intraday: London breakout of the Asian range, a with-the-trend
  entry at 08:00 London and a coin flip at 08:00 London, flat by 16:00 New York.
- **Intervals:** 95% bootstrap intervals that resample whole months, because
  trades in the same month, and pairs that share the dollar, move together.

## The short answer

No rule showed a reliable edge after costs. The best swing rules did no better
than random entries, and every intraday rule was within noise of zero or below
it.

| Rule | Trades | Win rate | After costs | 95% interval |
|---|---|---|---|---|
| Swing: trend pullback | 141 | 44.7% | +0.08R | −0.19 to +0.35 |
| Swing: 20-day breakout | 153 | 41.8% | +0.04R | −0.18 to +0.25 |
| Swing: RSI(2) mean reversion | 120 | 65.0% | 0.00R | −0.06 to +0.07 |
| Swing: random entry (baseline) | 167 | 39.5% | +0.05R | −0.10 to +0.22 |
| Swing: every day, both directions | 6,298 | 39.3% | −0.05R | −0.09 to −0.01 |
| Intraday: London breakout | 2,872 | 47.0% | +0.03R | −0.01 to +0.06 |
| Intraday: with the trend at 08:00 London | 1,333 | 36.2% | −0.05R | −0.12 to +0.02 |
| Intraday: coin flip at 08:00 London (baseline) | 4,222 | 35.0% | −0.09R | −0.14 to −0.05 |

How to read it:

- **Costs are the one sure thing.** Taking every possible swing trade lost 0.05R a
  trade; random intraday trades lost about 0.1R, because the spread is a bigger
  share of a small stop. A rule has to beat these costs before it earns anything.
- **Instrument results are mostly the market's trend.** Gold and silver rallied
  through 2025 and 2026, so long-leaning rules looked good there (20-day
  breakouts +0.67R on gold and +0.81R on silver, about 18 trades each) and lost on
  GBPUSD, USDJPY and GBPJPY (−0.30R to −0.56R). Twenty trades in one rally is a
  regime, not an edge. Do not tell a user a rule "works on gold" from this.
- **Halves disagree.** The trend pullback made +0.21R in the first half and lost
  0.09R in the second; the breakout did the reverse. That is what noise looks like.
- **The London breakout is the closest call:** +0.03R overall, +0.06R for longs
  (interval 0.00 to +0.12), shorts slightly negative. It is not enough to trade on
  without your own forward test.

## Win rate is a choice of target, not a skill

Same entries, same stop, only the target moved:

| Entries | Target 0.25R | 0.5R | 1R | 2R | 3R |
|---|---|---|---|---|---|
| Swing, every day, both directions: win rate | 79.7% | 66.0% | 49.5% | 39.3% | 38.4% |
| after costs | −0.02R | −0.03R | −0.04R | −0.05R | −0.05R |
| Swing, trend pullback: win rate | 83.5% | 71.3% | 52.1% | 44.7% | 45.6% |
| after costs | +0.03R | +0.05R | +0.01R | +0.08R | +0.10R |
| Intraday, 08:00 London, both directions: win rate | 70.9% | 62.7% | 49.1% | 34.9% | 30.0% |
| after costs | −0.20R | −0.16R | −0.12R | −0.10R | −0.08R |

A 70-80% win rate is easy: put the target close. It does not make money, because
the losses are bigger than the wins and costs come off every trade. When a user
asks for "60-70% accuracy", show them this table and steer them to expectancy
after costs (win rate times average win, minus loss rate times average loss).

## What the setup score adds

- **Swing:** higher scores did somewhat better. Across every possible daily
  entry, scores 60-74 made +0.11R and 75+ made +0.02R, while 45-59 lost 0.16R and
  under 45 lost 0.15R. Trades scoring 65 or more made +0.03R against −0.10R
  below 65. The intervals overlap, so this is weak evidence, not proof. On the
  signal trades, the lowest grade (D, under 45) lost clearly: −0.18R, interval
  −0.32 to −0.05, on 45 trades.
- **Intraday:** the score did not separate winners from losers at all (coin flips
  scored A lost 0.13R; scored D lost 0.08R). This test used hourly bars where the
  live check uses 15-minute bars, so it is an approximation, but there is no
  evidence that a high intraday score predicts a better trade.

So a **GO means the plan passes the checklist**: the size fits your risk, costs
and reward:risk make sense, no news is due, the timing and your loss limits are
fine, and the chart lines up. It is not a forecast that the trade will win. Say
so whenever a user treats GO as a prediction.

## What a small account can take

At 1% risk a trade (up to 10% over, as Trade Guard allows), the smallest
position, 0.01 lot, has to fit the budget. Share of signals that fit:

| Signals | 0.01 lot risks (median) | $200 | $1,000 | $5,000 | $10,000 |
|---|---|---|---|---|---|
| Gold, swing | $153 | 0% | 0% | 0% | 22% |
| Silver, swing | $204 | 0% | 0% | 0% | 23% |
| Oil, swing | $50 | 0% | 0% | 53% | 82% |
| EURUSD, swing | $12.72 | 0% | 33% | 100% | 100% |
| GBPUSD, swing | $13.90 | 0% | 13% | 100% | 100% |
| USDJPY, swing | $13.09 | 0% | 23% | 100% | 100% |
| GBPJPY, swing | $16.63 | 0% | 8% | 100% | 100% |
| Gold, intraday | $24.79 | 0% | 11% | 80% | 97% |
| Silver, intraday | $30.00 | 0% | 12% | 70% | 89% |
| Oil, intraday | $8.00 | 0% | 67% | 99% | 100% |
| EURUSD, intraday | $2.37 | 44% | 99% | 100% | 100% |
| GBPUSD, intraday | $2.84 | 33% | 99% | 100% | 100% |
| USDJPY, intraday | $3.11 | 37% | 98% | 100% | 100% |
| GBPJPY, intraday | $4.14 | 22% | 94% | 100% | 100% |

- With **$200**, no swing trade on any of these markets fits 1% risk, and no gold,
  silver or oil trade fits at all. Only some currency day trades with tight stops
  do. A single 0.01-lot gold day trade typically risks about $25, which is 12% of
  $200.
- Gold also ties up about $190-210 of margin per 0.01 lot at ESMA's 20:1. Higher
  leverage cuts the margin but not the risk.
- Rough account size for 1% risk at 0.01 lot on typical swing stops: currencies
  about $1,200-1,700, oil about $5,000, gold about $15,000, silver about $20,000.

## Limits of this test

- About two years of trades: one interest-rate cycle and a long metals rally.
- Futures stand in for spot gold, silver and oil; contract rolls show up as small
  price jumps.
- Swap uses today's policy rates for the whole period.
- The spread is the normal one all the time; real spreads widen around news, at
  the rollover and on holidays, so real costs are somewhat higher.
- Hourly fills, not tick data.

Past results do not predict future results. This is research, not investment
advice.
