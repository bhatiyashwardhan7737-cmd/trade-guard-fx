# Trade Guard FX

A pre-trade checklist and risk guard for gold (XAUUSD), silver (XAGUSD), US oil (WTI, USOIL), EURUSD, GBPUSD, USDJPY, GBPJPY and other currency pairs, for MetaTrader-style CFD accounts. Before you place an order, it applies **your own rules** (risk per trade, loss limits, timing, costs, news) and a fixed set of chart checks to live market data, and answers with one verdict:

| Verdict | Meaning |
|---|---|
| **GO** | Every check passed and the setup scores at or above your bar. |
| **CAUTION** | Allowed at half size: a weaker setup or several warnings. |
| **WAIT** | Not yet: rollover, high-impact news, a cooldown after a loss, the weekend, or price away from your entry. |
| **NO TRADE** | Breaks one of your rules (no stop, a stop inside the spread, poor reward:risk after costs, a position your account cannot carry), or the setup scores too low. |
| **STOP** | Your loss or trade limits are hit. No new trades until they reset. |

It comes in two forms that share one engine:

- **A Claude skill** for Claude Code and claude.ai. Ask "should I sell gold at 3790, stop 3800, target 3770?" and Claude runs the check, sizes the trade in lots and tells you what the spread, swap and margin cost.
- **A Chrome side panel** that sits next to TradingView or your broker's web terminal, reads the market from the chart you have open, and re-checks your plan every minute while the market is open.

Trade Guard FX **never places orders**, never connects to a broker's trading API, and never asks for broker passwords, PINs, one-time codes or API secrets. You decide, and you place the order yourself.

## What to expect

Read this before you rely on it.

**No checklist, indicator or AI predicts these markets with 60-80% accuracy in a way that makes money.** Win rate alone means little: a 70% win rate loses money when the losses are bigger than the wins. What matters is the average result per trade after costs. We tested common rules on all seven markets with hourly prices from February 2024 (July 2024 for gold, silver and oil) to December 2026, with every rule fixed before the run and a standard account's spread, slippage and swap included:

| Rule | Trades | Win rate | Average per trade, after costs | 95% interval |
|---|---|---|---|---|
| Swing: trend pullback | 141 | 44.7% | +0.08R | −0.19 to +0.35 |
| Swing: 20-day breakout | 153 | 41.8% | +0.04R | −0.18 to +0.25 |
| Swing: RSI(2) mean reversion | 120 | **65.0%** | **0.00R** | −0.06 to +0.07 |
| Swing: random entries (baseline) | 167 | 39.5% | +0.05R | −0.10 to +0.22 |
| Swing: every day, both directions | 6,298 | 39.3% | −0.05R | −0.09 to −0.01 |
| Intraday: London breakout of the Asian range | 2,872 | 47.0% | +0.03R | −0.01 to +0.06 |
| Intraday: coin flip at 08:00 London (baseline) | 4,222 | 35.0% | −0.09R | −0.14 to −0.05 |

R is the amount at risk at the stop. No rule beat random entries by more than noise. Win rate turned out to be a choice of where the target sits: on the same entries, a target a quarter of the risk away won 79.7% of the time and still lost money (−0.02R a trade), while a 2R target won 39.3%. The setup score helps a little on swing trades (the lowest grade lost 0.18R a trade), but it does not turn a losing rule into a winning one. Full tables: [`backtest-results.md`](skills/trade-guard-fx/references/backtest-results.md).

Regulators see the same thing: reviewing brokers' data in 2018, the EU's securities regulator ESMA found that **74-89% of retail CFD accounts lose money**, and EU and UK brokers must still publish their own figure ([evidence and sources](skills/trade-guard-fx/references/evidence.md)).

Small accounts have a hard limit too. At 1% risk, the smallest position (0.01 lot) needs roughly $1,200-1,700 for a sensible swing stop on the currency pairs, about $5,000 on oil, about $15,000 on gold and $20,000 on silver. Below that, Trade Guard FX tells you the trade is too big for the account and what stop would fit.

So the honest value of Trade Guard FX is **avoiding the trades that do the most damage**: oversized positions, trades without a stop, stops inside the spread, poor reward:risk once costs are counted, trading into the Fed or a jobs report, revenge trades after a loss, and the wide spreads at rollover. It helps you keep your own rules. It is not a signal service and not investment advice.

## Install

You need [Node.js](https://nodejs.org) 18 or newer for the skill's scripts. Nothing else to install: the code has no dependencies.

### Claude Code

Add this repository as a plugin marketplace and install the plugin:

```
/plugin marketplace add bhatiyashwardhan7737-cmd/trade-guard-fx
/plugin install trade-guard-fx@trade-guard-fx
```

Or copy the skill folder by hand:

```bash
git clone https://github.com/bhatiyashwardhan7737-cmd/trade-guard-fx.git
cp -R trade-guard-fx/skills/trade-guard-fx ~/.claude/skills/trade-guard-fx
```

### claude.ai

1. Download `trade-guard-fx-skill.zip` from the [latest release](https://github.com/bhatiyashwardhan7737-cmd/trade-guard-fx/releases/latest), or build it with `npm run package`.
2. In claude.ai, open **Settings > Capabilities**, make sure code execution is on, and upload the zip under **Skills**.
3. The skill fetches prices and the news calendar, so code execution needs network access to `query1.finance.yahoo.com`, `query2.finance.yahoo.com` and `nfs.faireconomy.media`. If your plan or organisation blocks network access from code execution, use Claude Code instead.

### Chrome side panel

The panel is not on the Chrome Web Store. Load it yourself:

1. Download `trade-guard-fx-extension.zip` from the [latest release](https://github.com/bhatiyashwardhan7737-cmd/trade-guard-fx/releases/latest) and unzip it, or use the `extension/` folder of a clone.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
4. Pin **Trade Guard FX** from the puzzle-piece menu and click it to open the side panel.
5. Open **Settings** in the panel and enter your account balance, account currency, leverage and time zone.

Details, permissions and troubleshooting: [`docs/chrome-extension.md`](docs/chrome-extension.md). Needs Chrome 116 or later.

## Using the skill

Talk to Claude normally:

- "Check my trade: sell XAUUSD at 3790, stop 3800, target 3770, intraday."
- "Is now a good time to buy EURUSD? Entry 1.0860, stop 1.0840, target 1.0900."
- "How many lots can I trade on GBPJPY with a 40-pip stop?"
- "What does the market look like this morning? Anything big this week?"
- "Can I still trade today?" (checks your loss limits, losing streak and cooldown)
- "I closed the gold short at 3782. Log it." / "Review my last 30 days."

On first use Claude asks for your account balance, account currency, leverage and time zone. Your settings and journal live in `~/.trade-guard-fx/` (or `$TRADE_GUARD_FX_HOME`) and never leave your computer.

The same engine runs from the command line:

```bash
node skills/trade-guard-fx/scripts/tg.mjs config init --balance 2000 --currency USD --tz Asia/Dubai
node skills/trade-guard-fx/scripts/tg.mjs check XAUUSD sell 3790 3800 3770 --now 3788.40
node skills/trade-guard-fx/scripts/tg.mjs market
node skills/trade-guard-fx/scripts/tg.mjs status
node skills/trade-guard-fx/scripts/tg.mjs help
```

Default rules, all changeable: 1% of the balance at risk per trade; daily, weekly and monthly loss limits of 3%, 6% and 10%; 3 trades a day; stop for the day after 2 losses in a row; a 30-minute cooldown after any loss; half size after 4 losses in a row; at most 5% at risk across open trades; no entries from 30 minutes before high-impact news until 15 minutes after; a minimum reward:risk of 1.5 after costs; leverage at the EU, UK and Australian retail caps (30:1 on major pairs, 20:1 on gold, 10:1 on silver and oil) unless you enter your broker's.

## What it checks

- **Your plan:** a stop on the right side of entry and outside the spread's noise, reward:risk after spread, commission and swap, the break-even win rate, and a lot size from your risk rule, floored to your broker's lot step. It says plainly when even 0.01 lot is too big for the account.
- **Your account:** margin at your leverage, the share of the balance it ties up, and the value of a pip (or of a $1 move on gold) in your account currency, converted for yen pairs and non-dollar accounts.
- **Your limits:** daily, weekly and monthly losses, trades today, losses in a row, cooldown after a loss, open risk, and how many open trades bet on the same currency. The trading day rolls at 17:00 New York, as on MetaTrader.
- **Timing:** the Sydney, Tokyo, London and New York sessions, the rollover hour when spreads widen, the weekend close, gold's daily break, market holidays, and high-impact releases (the Fed, ECB, Bank of England and Bank of Japan decisions, CPI, the jobs report, GDP and more), shown in your time zone.
- **The chart:** long-term, daily, 1-hour, 15-minute and 5-minute trends, the dollar index (or USDJPY for yen crosses), momentum, VIX, and where your entry, stop and target sit among pivots, the previous day, swing points, today's range and the Asian range, scored out of 100.

Instrument specifications, sessions and holidays were checked on 8 December 2026; holidays and central-bank dates are filled in through 2027 ([market rules](skills/trade-guard-fx/references/fx-market-rules.md), [costs, swap and leverage](skills/trade-guard-fx/references/costs-swap-leverage.md)). Brokers differ: enter your own broker's spreads and swaps in the settings for exact costs.

## Data sources

- **Prices:** Yahoo Finance's public chart endpoint. Currency pairs are spot rates. Gold, silver and oil are front-month COMEX and NYMEX futures, which sit a few dollars away from your broker's CFD price, so the checks ask for your platform's price to place your levels correctly. The endpoint is unofficial, can be delayed, and may change or rate-limit without notice. Use it for personal, non-commercial purposes, and confirm prices on your platform before acting.
- **News:** the weekly economic calendar that ForexFactory publishes as a JSON file at `nfs.faireconomy.media`, plus built-in schedules for the four central banks and the usual release days.

No account, API key or sign-in is needed, and nothing about you is sent anywhere. Requests identify themselves as `trade-guard-fx/1.0`.

## Development

```bash
npm test            # the unit tests, plus a check that the engine copies are in sync
npm run sync        # copy engine/ into the skill and the extension after editing it
npm run dev         # preview the side panel at http://localhost:5179/panel.html (add ?now=2026-12-09T08:30 to simulate a New York time)
npm run package     # build dist/trade-guard-fx-skill.zip and dist/trade-guard-fx-extension.zip
npm run backtest    # rerun the backtest (downloads about three years of hourly data; takes a while)
```

| Path | What it is |
|---|---|
| `engine/` | The rules, indicators, costs, sessions, calendar and data client. The only place to edit engine code. |
| `skills/trade-guard-fx/` | The Claude skill: `SKILL.md`, reference notes, and the `tg` command line tool. |
| `extension/` | The Chrome side panel (Manifest V3, no build step). |
| `tests/` | Unit tests (`node --test`). |
| `tools/` | Engine sync, dev server, packager, icon generator. |
| `backtest/results/` | The backtest's full output. |

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Credits

- [tradermonty/claude-trading-skills](https://github.com/tradermonty/claude-trading-skills): the circuit-breaker approach to daily, weekly and monthly loss limits and cooldowns.
- [ForexFactory](https://www.forexfactory.com/calendar): the weekly economic calendar the news checks read.

## Licence

MIT. See [LICENSE](LICENSE). Read the [DISCLAIMER](DISCLAIMER.md): this is software, not investment advice, and the authors are not licensed or registered investment advisers anywhere.
