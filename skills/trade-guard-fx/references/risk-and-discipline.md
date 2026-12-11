# Risk and discipline

The checklist can only refuse trades. What keeps an account alive is the size of each loss and the limits on a bad day, week and month. All the numbers below are defaults; each is a config setting.

## Size from the stop, in lots

1. Decide where the idea is wrong: that is the stop, beyond a real level on the chart.
2. Decide the most you accept losing if it is hit: the risk budget, 1% of the balance by default (`riskPerTradePct`).
3. Loss per lot at the stop = (distance to the stop + spread) x contract size x the rate into the account currency, + commission.
4. Lots = budget / loss per lot, rounded **down** to the 0.01 step.

Example: $1,000 account, EURUSD buy at 1.08700 with a stop at 1.08500. Loss per lot = (20 + 1.2 pips) x $10 = $212. The budget is $10, so 10 / 212 = 0.047, rounded down to 0.04 lot, which risks $8.48.

The minimum lot is a hard floor. When 0.01 lot already risks more than the budget, the check allows it only if it is within 10% of the budget (`riskTolerancePct`), with a warning; beyond that the answer is NO TRADE, with the widest stop that would fit. The fix is never a bigger risk percentage: see "Small accounts" in SKILL.md.

`tg size SYMBOL --entry X --stop Y` does the arithmetic. The check also sizes for you when `--lots` is not given, and halves the size on CAUTION.

## R multiples and expectancy

R is the amount risked on a trade. A trade that loses its full stop is -1R; one that makes twice its risk is +2R. Measuring in R makes trades of different sizes comparable.

- Expectancy = (win rate x average win in R) - (loss rate x average loss in R). It is the average result of a trade, and the only number that says whether a method makes money.
- Break-even win rate = 1 / (1 + reward:risk). 1:1 needs 50%; 2:1 needs 33%; 3:1 needs 25%, before costs.
- A high win rate with small wins and big losses loses money. A 35% win rate with 2.5R wins makes money. Judge a method by expectancy after costs over at least 30-50 trades, never by its last few.

## Loss limits and the circuit breaker

| Limit | Default | When hit |
|---|---|---|
| Daily loss | 3% of balance | RED until the next trading day (17:00 New York) |
| Weekly loss | 6% | RED until next week |
| Monthly loss | 10% | RED for the rest of the month: demo-trade and review the journal |
| Trades a day | 3 | RED until the next trading day |
| Losses in a row in one day | 2 | RED until the next trading day |
| Cooldown after a loss | 30 minutes | WAIT: the revenge-trade window |
| Losses in a row overall | 4 | AMBER: risk halved until a win |
| Total open risk | 5% of balance | RED until open risk falls |
| Half of any loss limit used | | AMBER: a warning |

`tg status` shows the state: GREEN (go ahead), AMBER (allowed, with a warning or smaller size), WAIT (cooldown) or RED (stop). Every check runs it first, and a RED makes the verdict STOP. The allowed risk for the next trade also shrinks so that no single loss can breach a limit.

Why these exist: losses cluster. Ten losses in a row happen to any method with a 40% win rate: the chance is about 1 in 165 for any given run of ten trades, and over a few hundred trades it becomes likely. At 1% a trade, ten losses cost about 10% of the account; at 5% a trade, about 40%, which needs a 67% gain to recover. The limits make a bad day survivable and stop the second-worst habit after oversizing: trading harder to win it back.

## Correlated positions

Many trades are one bet in disguise. Buying EURUSD, buying GBPUSD, buying gold and selling USDJPY are four bets that the dollar falls. The check counts open journal trades that are on the same side of a currency and warns at the third (`maxSameDirectionTrades`): treat them as one large position. Their combined risk also counts toward the 5% open-risk limit.

## Journaling

The journal is what turns the checklist into feedback. Log every trade, including the ones that broke the rules:

- `journal add` when the trade is placed: instrument, side, entry, stop, target, lots and setup name. The verdict, the score and each score part come from your last check of that trade, if it had not expired. The journal also records whether you followed the skill: a trade taken on GO or CAUTION follows it, and one taken against WAIT, NO TRADE or STOP ignores it (`--skill followed|ignored` overrides that).
- `manage` while it is open: from 60 minutes before high-impact news it tells you to close the trade or cancel the order, and by when.
- `journal close` when it ends: exit price, the platform's net P&L (`--pnl`, which includes swap and commission), whether the plan was followed, and any mistake ("moved stop", "no stop", "entered early", "news"). The result is stored in R.
- `journal stats` for the review: expectancy in R, profit factor, drawdown, worst streak, results by instrument, setup, verdict and score at entry, hour and weekday, and the cost of each mistake. "Followed the skill", "Ignored the skill" and "Not checked" are counted separately.

Questions worth asking in a review: did the trades that followed the skill do better than the ones that ignored it? Do GO trades beat CAUTION trades? Which setup pays and which does not? What did broken plans cost? Are losses bigger than planned (stops moved, gaps)? With fewer than 30 closed trades, the numbers are noise; say so.
