# Changelog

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
