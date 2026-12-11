# The Chrome side panel

The side panel runs the same checks as the Claude skill, next to TradingView or your broker's web terminal. It has four tabs:

- **Check:** enter a plan (market, buy or sell, intraday or swing, entry, stop-loss, target) and get the verdict, until when it holds and how often such verdicts really won, the suggested lots, the loss if stopped, reward:risk after costs, every check, the setup score, your entry, stop and target placed among the chart's levels, the spread, swap and margin, and the news due before the trading day ends. While the market is open it re-checks the plan every minute and tells you when the verdict changes. For a stop hunt, choose **After a sweep**: type the level, and the check waits for a finished 1-hour candle to close back inside it.
- **Market:** a 24-hour map of the Sydney, Tokyo, London and New York sessions in your time zone, with the rollover hour and high-impact news; what matters now; the dollar index, the US 10-year yield and VIX; the eight markets with their trends and daily ranges; this week's news; central-bank decisions; holidays; and a scan of your watchlist that marks the sides a rule would hold back.
- **Journal:** whether you can trade right now (loss limits, losses in a row, cooldown), open and closed trades, and a review of your results, with the trades that followed the check, the ones that ignored it and the ones that were never checked counted separately. Export and import use the same format as the skill's `tg journal`.
- **Settings:** account balance, currency, leverage and time zone, risk limits, checklist thresholds, timing and news, your watchlist, and your broker's spreads, swaps and contract sizes, with trading hours and price source for US30.

**Open trades and news.** From 60 minutes before high-impact news, a red line at the top of every tab says "Close this trade before HH:MM" for each open trade in your journal. After the release, the trade's line in Journal says when the first full 1-hour candle has closed. This works only while the panel is open, it cannot see trades you have not logged, and it never closes anything for you.

**Verdicts expire.** Each one holds for 30 minutes, or until the next news blackout or change of session if that comes first. Past that it is crossed out until the check runs again.

## Install

1. Get the extension: unzip `trade-guard-fx-extension.zip` from the latest release, or use the `extension/` folder of a clone of this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Pin Trade Guard FX from the puzzle-piece menu. Clicking its icon opens the side panel.
5. In **Settings**, enter your account balance (the money in the trading account), its currency, your leverage as the broker shows it (such as 1:30 or 1:500) and your time zone, then save.

To update, replace the folder's contents with the new version and click the reload arrow on Trade Guard FX's card in `chrome://extensions`. Your settings and journal are kept. To remove it, click **Remove** on the same card; that also deletes its settings and journal, so export your journal first.

## Gold, silver, oil and US30: give your platform's price

The panel's prices for gold, silver, oil and US30 are COMEX, NYMEX and CBOT futures, which sit a few dollars away from your broker's CFD price (US30: sometimes more than a hundred points). When you check one of them, a **Price on your platform now** field appears. Type the price your platform shows and the panel moves the chart's levels into your platform's prices, so your entry, stop and target are compared with the right levels. A sweep on one of these markets cannot be confirmed without it. On TradingView it can read that price from the tab title for you. Currency pairs need nothing extra.

## Permissions, and why

| Permission | Why |
|---|---|
| Side panel | To show the panel beside the page you are on. |
| Storage | To keep your settings, plan, journal and saved price history in this browser profile. |
| Active tab | To read the address and title of the tab you are on when you click **From this tab**, so the market can be filled in. |
| Tabs (optional, asked only if you turn it on) | To suggest the market of the chart you switch to, without a click. Turn it on in Settings under **This panel**; turn it off there to give the permission back. |
| Declarative net request, and access to `query1.finance.yahoo.com`, `query2.finance.yahoo.com`, `nfs.faireconomy.media` | To fetch prices and the news calendar, and to label those requests `trade-guard-fx/1.0` (see below). |

Trade Guard FX reads tab addresses and titles on your computer only; it never reads page contents, never sends tab addresses anywhere, and has no access to your broker account.

### Why the extension changes one request header

Yahoo Finance's chart endpoint refuses requests that look like a browser but carry no Yahoo cookies (HTTP 429), and answers plainly named clients. Extensions cannot set the `User-Agent` header from code, so Trade Guard FX installs one declarativeNetRequest rule that sets it to `trade-guard-fx/1.0`. The rule only matches requests that Trade Guard FX itself makes to the three hosts above (`initiatorDomains` is the extension's own ID), so your own browsing is unchanged. You can see the rule in `background.js`.

## Market detection

**From this tab** recognises the market on TradingView (chart and symbol pages, and the price in the tab title), Investing.com, Yahoo Finance, Google Finance, FXStreet, and MetaTrader web terminals whose window title shows the symbol (such as "XAUUSD, H1"). Broker names like GOLD, XAUUSD.r, XAUUSDm, US OIL or DJ30 map to the same instruments. When it follows your tabs, it offers the market and waits for you to accept it; it never changes your plan on its own.

## Troubleshooting

- **"HTTP 429 (rate limited by data provider)".** Reload the extension in `chrome://extensions` so the header rule is reinstalled, then wait a minute. Scanning a long watchlist sends many requests; the panel spaces them out, but Yahoo can still pause you briefly.
- **"Data request timed out" or "Calendar request timed out".** Yahoo or the calendar did not answer in time. Try again; if the calendar fails, the checks say so and fall back to the built-in central-bank and release schedule.
- **The price looks old.** The panel shows the time of the last price next to it. Yahoo's data can lag during busy periods; always confirm the price on your platform.
- **From this tab says Chrome has not shared the tab's address.** Click **Allow it** next to the message. Chrome asks once whether Trade Guard FX may read your tabs' addresses; you can take that back in Settings.
- **Times look an hour off.** Set your time zone in Settings, such as Asia/Dubai or Europe/London. The trading day always rolls at 17:00 New York, which moves by an hour in your time when the US changes its clocks.
- **The panel is blank.** Open `chrome://extensions`, click **Errors** on Trade Guard FX's card, and report what it shows in an issue.

## Your data

Settings, your plan and the journal stay in `chrome.storage.local` in this browser profile. Nothing is uploaded and there is no analytics. **Export journal** saves a JSON file you can import into the Claude skill with `tg journal import FILE`, and **Export settings** saves a file the skill accepts as `~/.trade-guard-fx/config.json`.
