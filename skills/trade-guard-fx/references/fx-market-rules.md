# How the FX, metals and oil markets keep time

Everything here is anchored to New York time, because the currency market's day ends at 17:00 New York all year. The tool converts every time it shows into the user's time zone.

## The week and the day

- **The week** opens on Sunday at about 17:00 New York, when Sydney and Wellington start, and closes on Friday at 17:00 New York. Nothing trades in between, so Monday's first price can sit well away from Friday's close: a stop does not protect against that gap.
- **The trading day** ends at 17:00 New York (the "New York close"). MetaTrader brokers set their server clock so that this is midnight (GMT+2 in winter, GMT+3 in summer), which gives five daily candles a week. The tool builds its daily bars the same way, and its daily loss limits reset at the same moment.
- In other time zones the close moves with daylight saving: in Dubai (no daylight saving) it is 02:00 in the northern winter and 01:00 in the US summer; in London it is usually 22:00, except for a few weeks in March and October-November when the US and UK change clocks on different dates.

## Sessions

| Session | Local hours (the tool's definition) | What to expect |
|---|---|---|
| Sydney | 07:00-16:00 Sydney | Quiet; AUD and NZD move most |
| Tokyo | 09:00-18:00 Tokyo | JPY pairs active; others drift |
| London | 08:00-17:00 London | The largest session; ranges often set here |
| New York | 08:00-17:00 New York | US data at 08:30; oil most active |
| London-New York overlap | about 08:00-12:00 New York | Deepest liquidity, tightest spreads |

The setup score's session part rewards the overlap and London for currencies and metals, the New York morning for oil, and Tokyo for yen pairs. After 15:00 New York ("late New York") liquidity fades, and the tool warns on new intraday entries.

## Rollover, swap and triple-swap days

- At 17:00 New York every open position "rolls" to the next day and pays or earns **swap** (financing). Spreads widen for a while around it: the tool treats 16:55 to 18:15 New York as the rollover hours and holds new entries until it passes.
- **Triple swap**: once a week the rollover charges three nights, to cover the weekend. For currencies and metals this is usually Wednesday (spot trades settle two days later, so Wednesday's position settles on Friday-to-Monday). For oil CFDs many brokers use Friday. The tool assumes Wednesday for currencies and metals and Friday for oil; the broker's contract specification is the authority.
- Swap is covered in `costs-swap-leverage.md`.

## The daily break on metals and oil

Gold, silver and oil futures trade on CME Globex nearly 24 hours, with a one-hour halt from 17:00 to 18:00 New York. Broker CFDs on these usually close for the same hour. The tool reports "daily break" then, and its data has no bars for it.

## Times that move prices

| When (New York) | What |
|---|---|
| 08:30 | Most US data: the jobs report (usually the first Friday of the month), CPI, retail sales, GDP |
| 10:00 | More US data (ISM surveys, consumer sentiment) |
| 10:30 Wednesday | US oil inventories (EIA); Thursday 11:00 after a Monday holiday |
| 13:30 / 14:30 | COMEX gold settlement window / NYMEX oil settlement window |
| 14:00 | Fed decisions (eight a year), with the press conference at 14:30 |
| 16:00 London | The WM/Reuters currency fix: heavy flows at month-end |
| 10:30 and 15:00 London | The LBMA gold price auctions |
| 14:15 Frankfurt | ECB decisions, press conference at 14:45 |
| 12:00 London | Bank of England decisions |
| around midday Tokyo | Bank of Japan decisions (no fixed time) |

The check holds entries from 30 minutes before to 15 minutes after a high-impact release (change with `newsBlackoutBeforeMin` and `newsBlackoutAfterMin`). For swing trades it warns about every high-impact event while the trade is open. Central-bank dates through 2027 are built in (`scripts/engine/calendar.js`); the live feed adds this week's data releases.

## Holidays

Currencies trade on most holidays, but liquidity thins and spreads widen. Most brokers close on 25 December and 1 January and close early on 24 and 31 December. On US holidays, metals and oil close early or do not settle. The built-in list (`MARKET_HOLIDAYS` in `scripts/engine/clock.js`) covers to the end of 2027 with types:

- `closed`: no trading at most brokers;
- `early`: an early close;
- `us`: a US holiday (thin; metals and oil affected);
- `thin`: a UK or other holiday with lower liquidity.

Add a broker's own closures with `config set extraHolidays '{"2027-04-02": {"name": "Broker closed", "type": "closed"}}'`.

## Gaps and slippage

A stop order becomes a market order when price touches it. In a fast market (a data release, a central bank surprise, the weekend open) it fills at the next available price, which can be far beyond the stop. Guaranteed stops, where a broker offers them, cost extra. This is why the check holds entries around high-impact news and warns about holding through it.
