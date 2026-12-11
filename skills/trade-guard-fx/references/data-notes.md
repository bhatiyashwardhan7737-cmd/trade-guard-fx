# Data: sources, known faults and how the tool handles them

## Sources

| Data | Source | Notes |
|---|---|---|
| Currency pairs | Yahoo Finance chart API: `EURUSD=X`, `GBPUSD=X`, `JPY=X` (USDJPY), `GBPJPY=X` | Spot quotes, close to a broker's mid price |
| Gold, silver, oil, US30 | Yahoo: `GC=F`, `SI=F`, `CL=F`, `YM=F` | COMEX, NYMEX and CBOT front-month futures, not the price a CFD tracks. US30 can use another Yahoo symbol, such as the index itself: `config set instruments.US30.yahoo ^DJI` (it only updates in New York stock hours) |
| Dollar index, US 10-year yield, VIX | Yahoo: `DX-Y.NYB`, `^TNX`, `^VIX` | The backdrop for every check |
| Exchange rates for sizing | Yahoo: `EUR=X`, `GBP=X`, `JPY=X` and so on (units per US dollar) | The last good rate is saved in `~/.trade-guard-fx/rates.json` for offline use |
| Economic calendar | ForexFactory's weekly feed (`nfs.faireconomy.media/ff_calendar_thisweek.json`) | This week only |
| Central-bank dates, holidays | Built into the engine, through the end of 2027 | Dated `CALENDAR_AS_OF` and `HOLIDAYS_COMPLETE_THROUGH` |
| Spreads, contract sizes, swap rates | Built-in typical values | Dated `SPECS_AS_OF` and `RATES_AS_OF`; the user's broker values override them |

Yahoo's endpoint is free and unofficial. It answers with HTTP 429 to bursts and to browser-looking requests that carry no browser cookies, so the tool identifies itself as `trade-guard-fx/1.0`, sends one request at a time at least 0.7 seconds apart, backs off on errors, and caches answers (intraday data for a minute or two while the market is open, history for hours). The Chrome extension cannot set the User-Agent header from `fetch`, so it sets it with a declarativeNetRequest rule that applies only to its own requests.

## Known faults and the fixes

- **Yahoo's daily candles for currency pairs are broken**: the close repeats the open (checked December 2026). The same is true of silver futures. The tool therefore builds daily bars from hourly bars, as days ending at 17:00 New York (`tradingDaysFromBars` in `engine/data.js`), which also matches the daily candles on MetaTrader. All eight markets are built this way, gold and oil included, so they line up day for day. The dollar index, whose Yahoo daily candles are correct, uses them directly.
- **Yahoo gives one clock offset for a whole history.** It is today's, so in winter every summer bar that starts at midnight New York came out dated a day early. Version 1.0.1 read the dollar index that way. Live checks were not affected, because the newest bars are dated correctly and the order never changed, but the backtest's score tables looked up the dollar by date and saw it a day ahead in summer. Since 1.1.0 every bar is dated on the exchange's own clock, and the replay refuses to run on a misdated one.
- **The last bar may still be forming.** A stop hunt counts only a closed 1-hour candle. Futures prices run about ten minutes behind, so for a few minutes after the hour the check says the last candle is still loading. Daily features use the last completed day; the backtest drops the final day.
- **Futures are not spot.** Gold and silver futures sit above spot by the cost of carry, usually a few dollars for gold; Dow futures can sit more than a hundred points from a broker's US30; oil's front month can sit above or below a broker's oil CFD, and the gap changes when the front month rolls each month. Trends, volatility and the setup score carry over; levels do not. That is why the check asks for the platform price (`--now`) and shifts every level by the difference.
- **Thin hours.** Around the 17:00 New York rollover and the daily break on metals, oil and US30, hourly bars can be missing or erratic. The tool avoids entries from 16:55 to 18:15 New York, and the backtest does the same.
- **Weekend scraps.** Some feeds print a bar or two after Friday's close; days with fewer than three hourly bars are dropped, except the day in progress.

## How the replay stands in for a live check

`tg replay` asks the engine for a verdict at every full hour of the past two years, with only what was known at that moment, and follows each trade. Four things differ from a live check:

- **15-minute candles.** Yahoo keeps them for 60 days, so hourly candles stand in for the short-term trend, RSI and the "stretched" rule.
- **News.** ForexFactory keeps no history. The replay knows Fed decisions, CPI, US jobs reports and oil inventories. Other releases are missing, and no extra slippage is assumed when news hits, so trades held through news look better there than they are.
- **VIX** is the previous day's close.
- **Your account.** No open trades, no loss limits reached, and a balance large enough for any position.

The history is split by date: 60% to build on, 20% to choose with, 20% locked. The locked part was opened once, on 11 December 2026. It cannot judge the next idea, so new rules need prices from after that day (`fresh` in the output).

## Calendar coverage

ForexFactory's weekly feed lists every release with its impact, forecast and previous value, and the tool converts the times. Beyond this week, the tool knows only central-bank decisions (built in, with sources below), the usual first-Friday US jobs report, and the weekly EIA oil inventories. For swing trades that run into next week, search the web for next week's releases.

Central-bank schedules used for the built-in dates:

- Fed: [FOMC calendars](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), [press release, 12 Nov 2026](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm)
- ECB: [meeting calendar](https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html), [press release, 30 Jun 2026](https://www.ecb.europa.eu//press/pr/date/2026/html/ecb.pr260630~9f54a0a4fb.en.html)
- Bank of England: [MPC dates for 2027](https://www.bankofengland.co.uk/news/2026/september/monetary-policy-committee-dates-for-2027)
- Bank of Japan: [monetary policy meetings](https://www.boj.or.jp/en/mopo/mpmsche_minu/index.htm), [2027 schedule](https://www.boj.or.jp/en/mopo/mpmsche_minu/m_ref/mref260731a.pdf)

## Keeping it current

When a central bank changes its rate, update `POLICY_RATES` in `engine/instruments.js` (swap estimates use it). When a new year's holiday list or central-bank calendar is published, extend `MARKET_HOLIDAYS` in `engine/clock.js` and `CENTRAL_BANKS` in `engine/calendar.js`, then run `npm run sync` and `npm test`. The check warns when it runs past the dates it has.
