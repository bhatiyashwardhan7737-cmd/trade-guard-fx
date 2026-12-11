# Brokers and platforms: read-only, never orders

## Why Trade Guard FX never places orders

- **You stay in control.** The checklist's job is to slow you down at the moment of decision. An order button inside the same tool removes that pause.
- **Safety.** An assistant that can trade can be talked into trading, including by text it reads on a web page or in a document. A tool that cannot place orders cannot be misused that way.
- **It is your money and your account.** Claude will not trade for anyone, even with their permission, and will not log in to a trading account.

The skill tells Claude never to place, modify or close orders; never to suggest expert advisors, copy-trading, signal bots or a broker API with trading rights; never to ask for MT4/MT5 passwords (master or investor), PINs, two-factor codes or API keys; and never to open accounts for the user.

## MetaTrader 4 and 5

What to read from the platform, and where:

- **Contract specification** (right-click the symbol in Market Watch, Specification): contract size, digits, minimum lot and step, swap long and short (in points), the triple-swap day, trading hours. Enter what differs from the defaults with `config set instruments.SYMBOL.KEY VALUE` (`contractSize`, `spread`, `swapLong`, `swapShort`, `digits`, `minLot`, `lotStep`, `tripleSwapDay`; for US30 also `hours` in New York time and `yahoo` for another price source).
- **Account leverage and currency**: the account page on the broker's website, or the trade tab's header.
- **The price for `--now`**: the bid in Market Watch, or the price line on the chart.
- **Net P&L for the journal**: the History tab, which includes commission and swap. Pass it with `--pnl`.
- **History export**: the History tab can save a report. The user can share that file with Claude to log past trades with `journal log`; Claude reads the file, never the account.

Broker symbol names vary: `XAUUSD`, `GOLD`, `XAUUSD.m`, `EURUSDm`, `USOIL`, `WTI`, `XTIUSD`, `USOUSD`, `US30`, `DJ30`, `WS30`, `DJI30`. The tool understands these and TradingView prefixes such as `OANDA:XAUUSD` or `FX:EURUSD`.

## TradingView

- The side panel reads the symbol and the price from the TradingView tab's title. It reads nothing else from the page and needs no TradingView login.
- TradingView's Paper Trading is a simulated account inside TradingView with no real money. It is a good place to practise a plan for 30+ trades and log them in the journal. Claude does not place trades there either: the user practises, the tool checks.
- A TradingView account linked to a live broker places real orders. Treat it like the broker's own platform.

## Demo accounts

A broker demo account is the right place to start, and the right place to return to after a monthly loss limit. Claude does not open demo or live accounts for the user: sign-up pages ask for personal details and passwords, which the user enters themselves.

## Read-only tracking

Services that track a MetaTrader account (they connect with the read-only investor password) are a choice between the user and that service. Never paste any password into a chat or a tool, and never give an assistant the investor password either: the journal works from the numbers the user types or exports.

## Better market data

Trade Guard FX uses Yahoo Finance's public chart endpoint and ForexFactory's weekly calendar because they need no account. A broker's own data feed is closer to the prices the user actually trades. The engine's data layer (`engine/data.js`) is the one place to change to plug one in. Keep it read-only.
