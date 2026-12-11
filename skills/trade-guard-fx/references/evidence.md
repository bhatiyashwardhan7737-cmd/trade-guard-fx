# Evidence: how retail FX and CFD trading turns out

Use these when the user expects high accuracy, quick profits, or wants to raise risk. Quote the finding and the source; do not stretch it.

## Most retail CFD accounts lose money

- **ESMA (the EU's securities regulator), 2018.** Reviewing national regulators' data before restricting CFDs for retail clients, ESMA found that 74-89% of retail accounts typically lose money on CFDs. Its measures capped leverage (30:1 on major currency pairs down to 2:1 on crypto), required brokers to close positions when equity falls to half the margin required, banned negative balances and bonuses, and required every EU broker to show the share of its own retail accounts that lose money. Sources: [ESMA press release, March 2018](https://www.esma.europa.eu/node/84933); [ESMA adopts final measures](https://www.esma.europa.eu/es/press-news/esma-news/esma-adopts-final-product-intervention-measures-cfds-and-binary-options); [renewal](https://www.esma.europa.eu/node/86076); [Decision (EU) 2018/796 on EUR-Lex](https://eur-lex.europa.eu/eli/dec/2018/796/oj/eng).
- **The broker's own number.** EU and UK brokers print a line such as "X% of retail investor accounts lose money when trading CFDs with this provider" on their website and in their app. Ask the user to look up their broker's figure; it is the most relevant base rate they can get.
- The UK's FCA made the same restrictions permanent in 2019, and Australia's ASIC applied similar ones from March 2021. In the US, retail forex leverage has been capped at 50:1 on major pairs and 20:1 on others since 2010, and CFDs are not offered to retail clients.

## Leverage limits helped the traders they applied to

- Heimer and Simsek, "Should retail investors' leverage be limited?", *Journal of Financial Economics* (2019), studied the 2010 US leverage cap on retail forex traders against traders it did not cover. They found the cap cut trading and improved the capped traders' returns, mostly by reducing losses. The lesson for sizing: more leverage did not help these traders; it made their losses bigger.

## Very few short-term traders profit over time

- Barber, Lee, Liu and Odean, "The cross-section of speculator skill: Evidence from day trading", *Journal of Financial Markets* (2014): in Taiwan's market-wide data, fewer than 1% of day traders were able to earn predictable profits after fees.
- Chague, De-Losso and Giovannetti, "Day Trading for a Living?" (working paper, 2019): of Brazilian individuals who day-traded mini index futures for more than 300 days, 97% lost money and about 1.1% earned more than the minimum wage.

## Technical rules in currencies: the profits faded

- Olson, "Have trading rule profits in the currency markets declined over time?", *Journal of Banking and Finance* (2004): moving-average rules across many currencies earned less over time, to roughly nothing by the 1990s.
- Neely, Weller and Ulrich, "The adaptive markets hypothesis: Evidence from the foreign exchange market", *Journal of Financial and Quantitative Analysis* (2009): the excess returns of simple technical rules in major currencies largely disappeared after they became widely known.
- Menkhoff and Taylor, "The obstinate passion of foreign exchange professionals: technical analysis", *Journal of Economic Literature* (2007): professionals use technical analysis widely, mostly for short horizons and alongside other information; the evidence on its profitability is mixed and depends heavily on period and costs.

## This project's own test

`backtest-results.md` has two tests on these eight markets, after spread and slippage, and both agree with the research above.

- **The check's own verdicts**, on prices set aside for the test (June to December 2026): GO at 1:1 won 43.4% of 431 trades at 14:00-17:00 UTC and 47.0% of 968 over the whole London and New York day. Both lost money on average. The goal was 60% or more at a profit, and it was not reached.
- **Common setups**, 2024 to 2026: none had a proven edge. Random entries did as well as the rules on swing trades, and random day trading lost 0.08R a trade, which is roughly what it costs to trade.

## How to use this with the user

- "Will this get me 60-70% accuracy?" No. GO verdicts won 43-47% at 1:1 in the test and lost money. A higher win rate is easy to get by moving the target closer, and it still loses money: the average result after costs is what counts. The checklist's job is to make each loss small and each trade deliberate.
- "Can I risk more to grow a small account faster?" Larger risk raises the chance of ruin faster than it raises the expected gain, and the leverage evidence points the same way.
- "Should I trade for a living?" The day-trading studies above are the honest answer.
