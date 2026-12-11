# Changelog

## 1.1.0 (11 December 2026)

Stricter rules, written down before they were tested, and a test of the check itself. The goal was 60-70% winning trades at a profit. **It was not reached:** on prices set aside for the test, GO at 1:1 won 43-47% of the time and lost money on average. Waiting for a closed candle on stop hunts clearly cut losses. The other new rules stop known mistakes, but they did not make the average trade better.

**New rules**

- **Against the main trend:** CAUTION at best, whatever the score. If the dollar (or the yen, for yen crosses) is against the trade too: NO TRADE. The main trend is the daily one for day trades, and the long-term or daily one for swing trades.
- **Stretched price:** 3 ATR or more from the 15-minute average in the trade's direction is now WAIT, not a warning. Momentum scores nothing above RSI 75 for a buy or below 25 for a sell. A support or resistance level less than 1R away, before the target, means CAUTION at best.
- **Stop hunts:** `check XAUUSD buy --setup sweep --level 3770 --target 3800 --now 3773`, or **After a sweep** in the panel. It stays WAIT until a closed 1-hour candle is back past the level, and is NO TRADE if a candle closes more than 1 ATR beyond it. Once confirmed, the entry is the current price and the stop goes beyond the sweep.
- **News:** after a high-impact release, new entries wait for one full 1-hour candle (before: 15 minutes).
- **No pending orders:** a WAIT says to set a price alert and check again. It no longer suggests leaving an order.
- **Verdicts expire** after 30 minutes, at the next news blackout or at the next change of session, whichever comes first.

**New features**

- **`manage`** for trades that are already open and orders that are waiting: from 60 minutes before high-impact news it says "Close this trade before HH:MM" or "Cancel this order before HH:MM" in your time zone, and warns that a stop can fill at a much worse price. The panel shows the same alert on every tab for the trades in your journal. Nothing is ever closed for you.
- **US30** (Dow Jones), with its own spread, contract size, trading hours and price source, all changeable.
- **The real win rate on every verdict**, next to the average result after costs, from prices set aside for the test.
- **Journal:** stores the score, the verdict, each score part and the result in R, and reports "followed the skill", "ignored the skill" and "not checked" separately.
- **`replay`:** runs the check over two years of prices and follows every trade. Results, with everything that was tried and failed: `references/backtest-results.md` and `backtest/results/`.

**Fixed**

- Yahoo's daily bars for the dollar index were dated a day early in summer when read in winter. Live checks were not affected. In the backtest published with 1.0.0 and 1.0.1, the score tables saw the dollar's close a day before it happened; the rules' own results did not use it. The backtest has been rerun with correct dates, on eight markets.
- `scan` and `analyze` name the rule that would hold a side back, instead of showing a high score alone.

## 1.0.1 (9 December 2026)

- **Claude skill:** amounts in `SKILL.md` are written as "2.12 USD". Claude Code replaces `$1`, `$2` and so on in a skill with the words passed to it, so "$2.12" reached Claude as "with.12" whenever the skill was run with words after its name. A new test keeps dollar-digit pairs out of `SKILL.md` and checks its name and description.
- **Checks:** the target suggested for reaching your minimum reward:risk now counts the spread, commission and swap, as the check itself does, so a plan that follows it passes. It is no longer offered when the stop sits inside the spread, where the stop is what needs changing.
- **Wording:** upcoming high-impact news on a day trade says how long until it ("in 7 h 18 min") instead of "later today", which read wrongly when the event falls after midnight where you are. News lists put the currency first ("USD FOMC Statement (+2 more)") instead of two pairs of brackets.

## 1.0.0 (9 December 2026)

First release.

- **Engine:** the pre-trade gate with GO / CAUTION / WAIT / NO TRADE / STOP verdicts for XAUUSD, XAGUSD, USOIL, EURUSD, GBPUSD, USDJPY, GBPJPY and other currency pairs; lot sizing from risk per trade with a tolerance for the 0.01-lot minimum; spread, commission, swap (triple on Wednesdays, Fridays for oil) and margin at your leverage; pip values converted into the account currency; daily, weekly and monthly loss limits on the 17:00 New York trading day, losing-streak stops, cooldowns and open-risk caps; a 100-point setup score from five timeframes, the dollar index, momentum, VIX, sessions and levels; sessions, rollover, the weekend close, holidays and central-bank decisions through 2027; the weekly ForexFactory calendar. Specifications as of 8 December 2026.
- **Claude skill:** `SKILL.md`, reference notes on market rules, costs, swap and leverage, risk, setups, data, broker integration, evidence and the backtest, and the `tg` command line tool (check, analyze, market, scan, status, size, costs, calendar, journal, config, backtest, selftest).
- **Chrome side panel:** Check, Market, Journal and Settings tabs; market detection from TradingView, Investing.com, Yahoo Finance, Google Finance, FXStreet and MetaTrader web terminals; your plan among the chart's levels; a 24-hour session map in your time zone; a watchlist scan; re-checks every minute while the market is open; light and dark themes.
- **Backtest:** swing and intraday rules on all seven markets, February 2024 to December 2026, after spread, slippage and swap.
