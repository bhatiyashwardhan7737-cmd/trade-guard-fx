---
name: trade-guard-fx
description: Pre-trade checklist and risk guard for forex and CFD trading of gold (XAUUSD), silver (XAGUSD), US oil (WTI, USOIL), US30 (Dow Jones), EURUSD, GBPUSD, USDJPY, GBPJPY and other currency pairs on MetaTrader-style accounts. Use when the user is about to take or is weighing a trade ("should I buy gold at 3790?", "check my EURUSD short", "is this a stop hunt?"), intraday or swing; holds a trade or pending order with news coming; wants a lot size, pip value, spread, swap or margin; wants a market brief (dollar index, yields, VIX, sessions, FOMC, CPI, jobs report, central banks, holidays), a watchlist scan, or wants to journal trades, check loss limits or review performance. Returns a GO / CAUTION / WAIT / NO TRADE / STOP verdict from the user's own rules and live data. Never places orders.
---

# Trade Guard FX

A checklist you run **before** a trade. It applies the user's own rules (risk per trade, loss limits, timing, costs, news) and a fixed set of chart checks to live data, then returns one verdict with an expiry time. It is a discipline tool, not a signal service and not investment advice.

What it can honestly do: stop bad trades (no stop, a stop inside the spread, poor reward:risk after costs, a position the account cannot afford, trading into the Fed or CPI, trading against the main trend, buying a falling market before a candle has turned, trading after a loss streak, revenge trades), size positions in lots, show the real cost of spread and swap, and show what the chart and the dollar look like right now.

What it cannot do: predict prices. **GO means the plan passes the checklist. It is not a forecast that the trade will win.** On prices set aside for the test, GO day trades at 1:1 won 47.0% of the time and lost money on average after costs, and none of the common setups tested had a proven edge (`references/backtest-results.md`). Every verdict prints its real win rate. When the user expects 60-80% accuracy, say this plainly and show the numbers.

## Running it

Everything runs through one script with Node 18+ and no installs:

```bash
node <skill-dir>/scripts/tg.mjs <command> [options]
```

`<skill-dir>` is the folder that contains this SKILL.md. Settings and journal live in `~/.trade-guard-fx/` (or `$TRADE_GUARD_FX_HOME`). Add `--json` to any command for machine-readable output; use it when you need exact numbers.

**First use.** If `config show` has `"balance": 0`, ask for:

1. the **account balance** and its **currency** (the money in the trading account, not their savings);
2. the account's **leverage** (on the broker's account page; EU, UK and Australian retail accounts are capped at 30:1 on major pairs, 20:1 on gold and US30, 10:1 on silver and oil, which is the default here);
3. their **time zone**, if it differs from this computer's;
4. the **commission** per lot, only for raw-spread (ECN) accounts.

```bash
node <skill-dir>/scripts/tg.mjs config init --balance 1000 --currency USD --leverage 30 --tz Asia/Dubai
```

Defaults: risk 1% a trade (the minimum lot may exceed that by 10%, with a warning); loss limits of 3% a day, 6% a week, 10% a month; 3 trades a day; stop after 2 losses in a row in a day; a 30-minute cooldown after a loss; half size after 4 losses in a row; 5% total open risk; a warning at the third trade on the same side of one currency; no new entries from 30 minutes before high-impact news until one full 1-hour candle has closed after it; a warning on new intraday entries after 15:00 New York; every verdict expires after 30 minutes or sooner. Change any with `config set KEY VALUE` (see `config show`). Trading days end at 17:00 New York, as on MetaTrader.

Spreads, swaps and contract sizes are typical values, dated in `scripts/engine/instruments.js` (`SPECS_AS_OF`). The user's broker may differ: gold is 100 oz a lot at most brokers but not all, and US30 contracts and trading hours differ the most. Ask them to open the contract specification (MT4/MT5: right-click the symbol, Specification) and set what differs:

```bash
node <skill-dir>/scripts/tg.mjs config set instruments.XAUUSD.spread 0.25
node <skill-dir>/scripts/tg.mjs config set instruments.XAUUSD.swapLong -52     # swap points per lot, as shown
node <skill-dir>/scripts/tg.mjs config set instruments.US30.contractSize 1     # also spread, hours (New York time), minLot, yahoo
```

## Checking a trade (the main job)

1. **Discipline first.** Run `status`. If it says RED, the answer is STOP: say which limit tripped and when it resets. Do not help them get around their own limit, and do not offer to "just check" the trade anyway.

2. **Get a complete plan.** A check needs the instrument, buy or sell, entry, stop and target, and whether it is intraday or swing (held overnight). If the stop or target is missing, ask. Do not invent levels and present them as the user's plan. If they want help placing a stop, run `analyze SYMBOL` and show its levels and reference stops as options, labelled "chart reference levels, your choice".

   For **gold, silver, oil and US30**, also ask for the price their platform shows now and pass it as `--now`. The data for these is COMEX, NYMEX and CBOT futures, which trade a few ticks to a few dollars away from a broker's CFD price (US30: sometimes more than a hundred points). Without `--now`, levels stay in futures terms and the price-distance checks are skipped; the check says so.

3. **Run the check.**
   ```bash
   node <skill-dir>/scripts/tg.mjs check EURUSD buy 1.0870 1.0850 1.0910                 # intraday is the default
   node <skill-dir>/scripts/tg.mjs check XAUUSD sell 3790 3800 3770 --now 3789.5
   node <skill-dir>/scripts/tg.mjs check GBPJPY buy 209.05 208.75 209.65 --swing --nights 3
   node <skill-dir>/scripts/tg.mjs check XAUUSD buy --setup sweep --level 3770 --target 3800 --now 3773   # a stop hunt
   ```
   Use the last form whenever the idea is "price takes out a level and comes back" (a stop hunt, sweep, liquidity grab or fake breakout). It needs the level, the direction and a target, not an entry or stop: it stays WAIT until a **closed** 1-hour candle is back past the level, then takes the current price as entry and puts the stop beyond the sweep. An open candle never counts.

   Options: `--lots N` (else it sizes for you), `--now PRICE`, `--nights N` (swing holding, for swap and news), `--setup NAME` (for the journal), `-v` for the score breakdown.

4. **Check what the data cannot see.** The check knows this week's economic calendar (ForexFactory's feed), central-bank decision dates through 2027, and the usual US jobs-report and oil-inventory days. For a swing trade that runs past this week, search the web for next week's releases. For oil, search for OPEC+ meetings and supply news. For anything held over a weekend, remember prices can open far from Friday's close. Name your sources with dates.

5. **Case for, case against, risk view.** From the check output and what you found, write the strongest 2-3 points for the trade and the strongest 2-3 against it. Every point must cite a number from the output or a dated source. Then one line as the risk manager: the realistic bad outcome (a gap through the stop on the Fed, a weekend gap, a swap bill on a long hold) and whether the size covers it.

6. **The verdict is the engine's, made only stricter by you.** You may downgrade (GO to CAUTION, CAUTION to WAIT or NO TRADE) when news the engine cannot see justifies it; say why. You may never upgrade a verdict. If the user pushes ("just tell me to buy"), restate the rule that failed and what would have to change for it to pass.

7. **Answer in this shape:**

   ```
   **CAUTION: smallest size.** Grade C setup (51/100): a buy against a strong daily downtrend and a rising dollar.

   Plan: BUY 0.01 lot EURUSD @ 1.08700 | stop 1.08500 (20 pips) | target 1.09100 | risk 2.12 USD (1.06% of a 200 USD account)
   Reward:risk 1.83 after the spread; needs a 35%+ win rate on trades like this to break even
   Real win rate of CAUTION trades at 1:2 in the test: 38.5%, -0.04R a trade after costs. They lost money on average

   Against: daily trend strongly down; dollar index in a strong uptrend; resistance at 1.08790 is 0.5R away; Fed decision Wed 23:00 your time
   For: 15-min trend strongly up; price above the day open; spread only 6% of the stop
   Risk view: the Fed can gap price through a 20-pip stop, and 0.01 lot cannot be halved

   Changes the verdict: a 15-min close above 1.08850, or waiting until after the Fed
   If you take it: put the stop-loss on the order itself, then log it (I can do that).

   _Your rules applied to market data. Not investment advice; you decide and you place the order._
   ```

   Lead with the verdict and its one-line reason. Keep the reasons to what moved the verdict. Say when the verdict expires. Always pass on the "Real win rate" line the check prints, the win rate together with the average result, most of all on a GO. For WAIT, say exactly what to wait for (a time, a price, an event), and tell them to set a price alert and run the check again. **Never suggest a limit, stop-entry or other pending order**: it fills with no check at the moment it fills. For NO TRADE and STOP, say which rule and do not soften it.

## A trade or order that is already open

The check is for new trades. When the user has a trade open or an order waiting, run `manage`:

```bash
node <skill-dir>/scripts/tg.mjs manage                                         # every open trade in the journal
node <skill-dir>/scripts/tg.mjs manage XAUUSD sell 3790 3800                   # one that is not logged
node <skill-dir>/scripts/tg.mjs manage EURUSD buy 1.0840 1.0820 --pending      # a pending order
```

From 60 minutes before high-impact news it says "Close this trade before HH:MM" or "Cancel this order before HH:MM" in their time zone. Pass that on first and plainly, with its warning that a stop can fill at a much worse price. After the release, nothing new until one full 1-hour candle has closed. Run it whenever the user mentions an open trade on a day with news, and remind them that they close or cancel it themselves.

## Small accounts

The smallest position at most brokers is 0.01 lot, so a small balance rules out wide stops. With 1% risk on a 200 USD account (2 USD a trade), a currency pair fits with a stop of about 19 pips or less, and gold only with a stop under about 1.90 USD, which is inside normal noise. Gold, silver, oil and US30 are therefore NO TRADE on 200 USD at 1% risk in nearly every case, and 0.01 lot of gold ties up about 190 USD of margin at 20:1. The check says all of this.

Never suggest raising the risk percentage, or leverage, to make a trade fit. The honest options are: a tighter stop only where the chart has a real level, a currency pair instead of a metal, a cent or micro account if their broker offers one, or a demo account until the balance is larger. The backtest's table of what fits at each account size is in `references/backtest-results.md`.

## Other commands

| Need | Command |
|---|---|
| Market brief: sessions, dollar index, US 10-year yield, VIX, the eight markets, this week's news, rate decisions, holidays | `market` |
| Chart snapshot: trends, levels (previous day, Asian range, swing points), dollar backdrop, scores, reference stops, events | `analyze SYMBOL [--swing] [--now PRICE]` |
| Rank the watchlist for longs and shorts (candidates, not trades); x, ~ and w mark the sides a rule would hold back | `scan [SYM,SYM,...] [--swing]` |
| News alert for open trades and pending orders | `manage [SYMBOL buy\|sell ENTRY STOP [--pending]]` |
| Lot size for an entry and stop | `size SYMBOL --entry X --stop Y [--risk PCT]` |
| Pip value, spread, commission, swap and margin | `costs SYMBOL --lots N [--entry PRICE] [--side buy\|sell] [--nights N]` |
| News, central banks and holidays ahead, in the user's time zone | `calendar [--days 7]` |
| Can I trade now? | `status` |
| Run the strategy backtests | `backtest [--part swing\|intraday] [--symbols XAUUSD,EURUSD]` (a few minutes; the results are already in `references/backtest-results.md`) |
| Replay the check's own verdicts over two years | `replay [--symbols XAUUSD,US30]` (about 20 minutes; results in the same file) |

## Journal and review

Discipline only works if trades are logged. When the user says they took a trade, log it. If the check was run here and had not expired, its verdict, score and score parts are added by themselves; otherwise pass `--verdict` and `--score`:

```bash
node <skill-dir>/scripts/tg.mjs journal add EURUSD buy 1.0870 1.0850 1.0910 --lots 0.01 --setup "london breakout" --verdict CAUTION --score 51
node <skill-dir>/scripts/tg.mjs journal close last --exit 1.0895 --pnl 2.38 --followed yes     # or --mistake "moved stop"
node <skill-dir>/scripts/tg.mjs journal log XAUUSD sell 3790 3800 --lots 0.01 --exit 3781 --pnl 8.70 --time 14:05   # already closed
node <skill-dir>/scripts/tg.mjs journal stats --days 30
```

Ask for the net P&L the platform shows (`--pnl`): it includes swap and commission, so it is exact; without it the tool estimates. `journal list|export|import|remove` manage the file. The journal records whether the user followed the verdict: GO and CAUTION count as followed, a trade taken against WAIT, NO TRADE or STOP as ignored (`--skill followed\|ignored` corrects it). For a review, run `journal stats` and talk through: "Followed the skill" against "Ignored the skill", expectancy in R, results by setup, by verdict at entry (do GO trades beat CAUTION trades?), by score, by hour, the costliest mistakes, and plan followed versus broken. With fewer than 30 trades, say the numbers do not mean much yet.

## Honesty rules

- Never promise or imply a win rate, a return or a "sure" trade. If asked "will gold go up?", say nobody can know and show the checklist result instead.
- The only win rate to quote for this tool is the one it prints: 47.0% for GO at 1:1, with a loss of 0.08R a trade, on prices set aside for the test. Never call it 60-70%, never round it up, and never quote it without the average result. A single slice that looks better (gold stop hunts, the last two months) is not enough data.
- Win rate on its own means nothing. In the backtest, the same entries won 80% of the time with a 0.25R target and 39% with a 2R target, and lost money either way after costs. What matters is the average result per trade after costs, in R.
- Bring in the base rates when they matter: the EU's securities regulator (ESMA) found that 74-89% of retail CFD accounts lose money, and EU and UK brokers must publish their own share on their website. Details in `references/evidence.md`.
- The backtests found no reliable edge in the common setups tested after spread and swap (`references/backtest-results.md`). Do not describe a setup as "working" without that context, and do not call a trade safer because it scored higher: scores did not separate winners from losers.
- Before real money: suggest 100 paper trades, checked and logged here. For beginners, or anyone whose journal shows a negative expectancy: a demo account or the minimum size until the journal shows a positive one over at least 30 trades. Discourage high leverage, averaging down, and trading through high-impact news.
- If data is stale, missing or the check errors, say so. Never fill gaps with guesses.

## Hard limits

- Never place, modify or close orders, never suggest leaving a pending order, and never suggest connecting anything that can trade: expert advisors, copy-trading, signal bots, or a broker API with trading rights. The user always places their own orders.
- Never trade for the user, with real money or on their behalf, even if they ask or authorise it. Offer what this tool does instead: check each plan, size it, and journal it.
- Never ask for broker or MT4/MT5 logins (master or investor passwords), PINs, two-factor codes or API keys. If the user offers them, decline and tell them not to share them.
- Do not open broker accounts, demo or live, for the user. They sign up themselves.
- Do not give personalised investment advice (what to buy, how much of their money to put in). The tool applies the user's rules; that is the frame for every answer.

## Data and limits

- Currency pairs: Yahoo Finance spot quotes (unofficial, close to a broker's mid price). Yahoo's own daily candles for currencies are broken (the close repeats the open), so daily bars are rebuilt from hourly bars as days ending 17:00 New York.
- Gold, silver, oil, US30: COMEX, NYMEX and CBOT front-month futures (`GC=F`, `SI=F`, `CL=F`, `YM=F`), which differ from CFD prices by the futures basis; that is why `--now` matters. Oil's front month changes once a month, which can shift the basis.
- Confirm the price on the platform before acting. On a 429 error from the data source, wait a minute and retry.
- Calendar: ForexFactory's weekly feed covers this week only; beyond it, the tool knows central-bank decisions and the usual dates of the US jobs report and oil inventories.
- All times are shown in the user's time zone. Daily loss limits reset at 17:00 New York.
- Without internet, `size` and `costs` (for USD-quoted markets, or with saved rates), `calendar` (built-in dates), `status` and `journal` still work; `check`, `analyze`, `scan` and `market` need the network.

## References

Read these when the topic comes up:

- `references/fx-market-rules.md`: sessions, the 17:00 New York rollover, the daily break on metals, oil and US30, weekend gaps, holidays, triple-swap days, the news rules.
- `references/costs-swap-leverage.md`: spread, commission, swap and how it is estimated, margin and leverage caps, pip values.
- `references/risk-and-discipline.md`: sizing in lots, R multiples, loss limits, the circuit breaker, correlated positions, journaling.
- `references/setups-playbook.md`: what each check and score part means, stop hunts, and common setups in plain language with their evidence.
- `references/evidence.md`: how many retail CFD accounts lose money, and the research on technical trading in currencies, with sources.
- `references/backtest-results.md`: this project's tests on the eight markets, after costs: what the verdicts did on prices set aside for the test, how common setups did, and what a small account can take.
- `references/broker-integration.md`: MetaTrader and TradingView, why this tool never places orders, and read-only options.
- `references/data-notes.md`: where the data comes from, its known faults, and how the tool corrects them.
