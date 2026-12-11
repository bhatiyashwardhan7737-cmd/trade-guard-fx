# Costs, swap, margin and leverage

Every number below is a typical value as of `SPECS_AS_OF` in `scripts/engine/instruments.js`. Brokers differ. The contract specification in MT4/MT5 (right-click the symbol, Specification) is the authority; put what differs in the config, for example `config set instruments.XAUUSD.contractSize 100`.

## Lots and what a move is worth

| Market | 1.00 lot | Distance unit the tool shows | Value of a move, 1.00 lot | At 0.01 lot |
|---|---|---|---|---|
| EURUSD, GBPUSD | 100,000 EUR or GBP | pips (0.0001) | $10 a pip | $0.10 a pip |
| USDJPY, GBPJPY | 100,000 USD or GBP | pips (0.01) | 1,000 yen a pip (about $6.20 at 160) | about $0.06 a pip |
| XAUUSD (gold) | 100 oz | dollars | $100 per $1.00 | $1 per $1.00 |
| XAGUSD (silver) | 5,000 oz | dollars | $500 per $0.10 | $5 per $0.10 |
| USOIL (WTI) | 1,000 barrels | dollars | $100 per $0.10 | $1 per $0.10 |
| US30 (Dow Jones) | 1 x the index | points | $1 a point | not available: the smallest trade is 0.1 lot, $0.10 a point |

The minimum position is 0.01 lot and the step is 0.01 at most brokers (`minLot`, `lotStep`); for US30 the default is 0.1. Index contracts differ from broker to broker more than the others do. The default here is $1 a point for one lot, so compare yours first and set what differs (`config set instruments.US30.contractSize 1`). For yen pairs the P&L is in yen and is converted to the account currency at the current USDJPY rate, so the pip value moves with the yen. `tg costs SYMBOL --lots N` prints all of this for a given size.

## Spread

The spread is paid on every trade. The defaults: gold $0.30, silver $0.03, oil $0.04, EURUSD 1.2 pips, GBPUSD 1.5, USDJPY 1.4, GBPJPY 3.0, US30 2.5 points. The US30 figure is an estimate for a standard account (IC Markets [shows 1.4 points on average](https://ic.com/global/en/trading-pricing/spreads)). Set your own with `config set instruments.US30.spread 2.5`. Spreads widen at the rollover (17:00 New York), around big news, on holidays and in the Asian session for non-Asian pairs.

What matters is the spread compared with the stop. The check warns when the spread is 10% of the stop distance or more and blocks at 25% (`spreadWarnPctOfStop`, `spreadBlockPctOfStop`): a stop that close sits inside the noise of the spread. Example: a 4-pip stop on GBPJPY with a 3-pip spread is blocked.

## Commission

Standard accounts usually charge no commission and build the cost into the spread. Raw-spread (ECN) accounts charge a commission, often about $6-7 per lot round turn. Set it once: `config init --commission 7`.

## Swap (overnight financing)

A position open at 17:00 New York pays or earns swap. Brokers quote it in the contract specification as points per lot per night, or as a percentage a year. When the user has entered their broker's figures (`instruments.X.swapLong`, `swapShort`), the tool uses them. Otherwise it estimates:

- annual rate for a buy = base currency rate - quote currency rate - broker markup;
- annual rate for a sell = quote currency rate - base currency rate - broker markup;
- per night = contract size x lots x price x annual rate / 365, converted to the account currency.

The policy rates (`POLICY_RATES`, dated `RATES_AS_OF`) are USD 4.0%, EUR 2.0%, GBP 3.75%, JPY 1.0%, gold and silver 0.5%, oil 0%, with a markup of 1.5% a year (`swapMarkupPct`). Update them when a central bank moves.

Triple swap is charged on Wednesday for currencies and metals and on Friday for oil and US30 (see `fx-market-rules.md`). Examples from the estimate in December 2026:

| Position | Swap a night |
|---|---|
| 0.01 lot gold, buy | about -$0.52 |
| 0.01 lot gold, sell | about +$0.21 |
| 0.1 lot USDJPY, sell | about -$1.23 |

The tool counts swap charges as a cost and ignores swap credits as income, because brokers change them and they are small. In the backtest, swap cost the average swing trade about 0.1R on EURUSD buys and USDJPY sells held about eight nights. Swap-free (Islamic) accounts charge an admin fee instead; enter it as swap points if the broker states it that way.

## Margin and leverage

Margin is the deposit a position ties up: notional value / leverage. Notional = contract size x lots x price, in the account currency. Examples:

- 0.01 lot of gold at $3,797 is $3,797 of gold; at 20:1 it needs about $190 of margin.
- 0.01 lot of EURUSD is 1,000 euros, about $1,087; at 30:1 it needs about $36.

Retail leverage caps where the user's broker is regulated:

| Regulator | Major currency pairs | Other pairs, gold, major indices such as US30 | Silver, oil, other commodities |
|---|---|---|---|
| EU (ESMA), UK (FCA), Australia (ASIC) | 30:1 | 20:1 | 10:1 |
| United States (CFTC, NFA) | 50:1 | 20:1 (other pairs) | CFDs are not offered to US retail clients |

The EU, UK and Australian rules also close positions when equity falls to half the margin required, and protect retail clients from a negative balance. Brokers regulated elsewhere often offer 1:500 or more.

Leverage does not change the risk of a trade sized by its stop: the loss at the stop is the same at 30:1 or 500:1. What it changes is how large a position the account allows, which makes it easy to oversize and turns a normal move into a margin call. The check sizes by the stop, warns when margin would use more than 50% of the balance (`maxMarginUsePct`), and blocks a trade whose margin is more than the balance. Set the account's real leverage with `config init --leverage 30`, or per market with JSON: `config set leverage '{"gold": 20, "fxMajor": 30}'`.

## Costs in R

The check reports reward:risk before and after costs, the share of the reward that costs eat, and the win rate a plan needs to break even: 1 / (1 + reward:risk after costs). A 2R plan whose costs bring it to 1.83R needs to win 35% of the time to break even; a 1R plan needs 50%. Short stops make costs larger in R, which is one reason intraday trading lost more than swing trading in the backtest.
