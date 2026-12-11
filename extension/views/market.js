// Market tab: is now a time to trade at all? The sessions on one strip in
// your time, the dollar, yields and VIX, each market's trend and range, the
// week's news and rate decisions, and a scan of your watchlist.

import { esc, num, pct, tidy, day, isNum, ordinal, dealerPrice, cap, MINUS } from '../lib/format.js';
import { sessionStrip } from '../lib/sessions.js';

const DATA_NAMES = { 'DX-Y.NYB': 'the dollar index', '^TNX': 'the US 10-year yield', '^VIX': 'the VIX', 'JPY=X': 'USDJPY' };
const HOLIDAY_TYPES = {
  closed: 'market closed at most brokers',
  early: 'thin trading; US metals and oil close early',
  us: 'US holiday: metals and oil halt early, New York hours thin',
  thin: 'UK holiday: London hours thin',
};

const listJoin = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const pctStyle = (x) => `${Math.max(0, Math.min(100, x)).toFixed(2)}%`;

function volWord(p) {
  if (!isNum(p)) return '';
  if (p >= 90) return 'very volatile';
  if (p >= 75) return 'volatile';
  if (p <= 20) return 'quiet';
  return 'normal range';
}

export function initMarket(app) {
  const { E } = app;
  const root = document.getElementById('view-market');
  let brief = null;
  let loadedAt = 0;
  let loading = false;
  let failed = '';
  let scanRows = null;
  let scanning = false;
  let scanError = '';
  let horizon = 'intraday';
  let scannedHorizon = 'intraday';
  let allNews = false;

  const tz = () => app.tz();
  const time = (ms) => E.zoned(ms, tz()).time;

  function setStatus(text, tone = '') {
    const s = root.querySelector('#mk-status');
    if (!s) return;
    s.textContent = text;
    if (tone) s.dataset.tone = tone;
    else delete s.dataset.tone;
  }

  /** The shared data client, reporting each download. */
  function reporting(client) {
    const name = (s) => (typeof s === 'string' ? DATA_NAMES[s] || s : s.code);
    const step = (what) => setStatus(`Loading ${what}`, 'busy');
    return {
      candles: (s, o) => { step(name(s)); return client.candles(s, o); },
      dailyBars: (s) => { step(`${name(s)} history`); return client.dailyBars(s); },
      calendar: () => { step('the economic calendar'); return client.calendar(); },
    };
  }

  async function load(force = false) {
    if (loading) return;
    if (!force && brief && Date.now() - loadedAt < 60000) { render(); return; }
    loading = true;
    failed = '';
    render();
    setStatus(brief ? 'Refreshing' : 'Loading prices. The first load takes about 15 seconds; later ones are quicker.', 'busy');
    try {
      brief = await E.marketBrief(reporting(app.client), { config: app.state.config, nowMs: app.now() });
      loadedAt = Date.now();
    } catch (e) {
      failed = e.message;
    } finally {
      loading = false;
      render();
    }
  }

  // ---- Session strip ---------------------------------------------------------

  function mapHtml() {
    const nowMs = app.now();
    const zone = tz();
    const events = brief ? brief.events.filter((e) => e.impact === 'high') : [];
    const s = sessionStrip(nowMs, zone, { events });
    const ms = app.session();
    const n = s.rows.length;
    const cells = [];
    s.rows.forEach((r, i) => {
      const segs = r.segs.map((g) => {
        const on = nowMs >= g.from && nowMs < g.to;
        return `<span class="sm-seg${on ? ' on' : ''}" style="left:${pctStyle(g.left)};width:${pctStyle(g.width)}" title="${esc(r.name)} ${time(g.from)} to ${time(g.to)}"></span>`;
      }).join('');
      cells.push(`<span class="sm-name${r.open ? ' on' : ''}" style="grid-row:${i + 1}">${esc(r.name)}</span><span class="sm-track" style="grid-row:${i + 1}">${segs}</span>`);
    });
    const ticks = s.marks.map((m) => `<span class="sm-tick" style="left:${pctStyle(m.left)}" title="${esc(`${time(m.at)} ${m.currency} ${m.title}`)}"></span>`).join('');
    cells.push(`<span class="sm-name sm-quiet" style="grid-row:${n + 1}">News</span><span class="sm-track sm-news" style="grid-row:${n + 1}">${ticks}</span>`);
    const axis = [0, 6, 12, 18, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${String(h % 24).padStart(2, '0')}:00</span>`).join('');
    cells.push(`<span class="sm-axis" style="grid-row:${n + 2}">${axis}</span>`);
    const roll = s.roll.map((g) => `<span class="sm-roll" style="left:${pctStyle(g.left)};width:${pctStyle(g.width)}"></span>`).join('');
    cells.push(`<span class="sm-over" style="grid-row:1 / ${n + 2}">${roll}<span class="sm-now" style="left:${pctStyle(s.now)}"></span></span>`);

    // The same picture in words.
    const open = s.rows.filter((r) => r.open).map((r) => r.name);
    let say;
    if (!ms.open) say = `${ms.label}.${ms.reopensAt ? ` Reopens ${E.localStamp(ms.reopensAt, zone, nowMs)}.` : ''}`;
    else {
      say = open.length ? `${listJoin(open)} ${open.length === 1 ? 'is' : 'are'} open.` : 'No major session is open.';
      const next = E.nextSessionOpens(nowMs).filter((x) => x.at && !open.includes(x.name)).sort((a, b) => a.at - b.at)[0];
      if (next) say += ` ${next.name} opens ${E.localStamp(next.at, zone, nowMs)}.`;
      const r = s.roll.find((g) => g.to > nowMs);
      if (r) say += r.from <= nowMs ? ` Rollover until ${time(r.to)}: spreads are wide.` : ` Rollover ${time(r.from)} to ${time(r.to)}: spreads widen.`;
    }
    const nextNews = s.marks.find((m) => m.at > nowMs);
    if (nextNews) say += ` Next high-impact news: ${nextNews.currency} ${nextNews.title} at ${time(nextNews.at)}.`;

    return `<section class="block sessmap">
      <h3>Sessions today <span class="aside">your time, ${esc(E.zoneLabel(zone, nowMs))}</span></h3>
      <div class="sm" aria-hidden="true">${cells.join('')}</div>
      <p class="sm-say">${esc(say)}</p>
      <p class="sm-key" aria-hidden="true"><span class="k"><i class="k-hours"></i>Trading hours</span><span class="k"><i class="k-open"></i>Open now</span><span class="k"><i class="k-roll"></i>Rollover</span><span class="k"><i class="k-news"></i>High-impact news</span></p>
    </section>`;
  }

  // ---- Brief -----------------------------------------------------------------

  function backdropHtml() {
    const rows = [];
    const d = brief.dollar;
    const y = brief.yields;
    const v = brief.vix;
    if (d) rows.push(['Dollar index', num(d.price, 2, { min: 2 }), pct(d.changePct), d.trend.label]);
    if (y) {
      const bp = isNum(y.changeBp) ? `${y.changeBp > 0 ? '+' : y.changeBp < 0 ? MINUS : ''}${Math.abs(y.changeBp)} bp` : '–';
      rows.push(['US 10-year yield', `${num(y.price, 3, { min: 2 })}%`, bp, y.trend.label]);
    }
    if (v) rows.push(['VIX', num(v.level, 1, { min: 1 }), pct(v.changePct), isNum(v.percentile1y) ? `${v.label}, ${ordinal(v.percentile1y)} percentile` : v.label]);
    if (!rows.length) return '';
    return `<section class="block"><h3>Backdrop</h3>
      <table class="idx"><thead><tr><th scope="col">Driver</th><th scope="col" class="num">Level</th><th scope="col" class="num">Day</th><th scope="col">Trend</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td class="num">${esc(r[1])}</td><td class="num">${esc(r[2])}</td><td>${esc(r[3])}</td></tr>`).join('')}</tbody></table></section>`;
  }

  function instrumentsHtml() {
    if (!brief.instruments.length) return '';
    const cfg = app.cfg();
    const rows = brief.instruments.map((x) => {
      let spec;
      try { spec = E.resolveInstrument(x.code, cfg); } catch { spec = { digits: 5, pip: 0.0001, kind: 'fx' }; }
      const range = [x.atrText !== '-' ? `${x.atrText} a day` : '', volWord(x.atrPctile)].filter(Boolean).join(', ');
      const long = x.longTerm && x.longTerm.label ? `Long-term: ${x.longTerm.label}` : '';
      return `<tr>
        <th scope="row"><span class="code">${esc(x.code)}${x.proxy ? '<span class="star" title="Futures price">*</span>' : ''}</span><small>${esc(x.name)}</small></th>
        <td class="num">${dealerPrice(spec, x.price)}</td>
        <td class="num">${pct(x.changePct)}</td>
        <td title="${esc(long)}">${esc(x.trend.label)}<small>${esc(range)}</small></td>
      </tr>`;
    }).join('');
    return `<section class="block"><h3>Markets <span class="aside">daily trend and typical daily range</span></h3>
      <table class="idx"><thead><tr><th scope="col">Market</th><th scope="col" class="num">Price</th><th scope="col" class="num">Day</th><th scope="col">Trend</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }

  function notesHtml() {
    if (!brief.notes.length) return '';
    return `<section class="block"><h3>What matters now</h3><ul class="notes">${brief.notes.map((n) => `<li>${esc(tidy(n))}</li>`).join('')}</ul></section>`;
  }

  function newsHtml() {
    const nowMs = app.now();
    const zone = tz();
    const all = brief.events.filter((e) => e.impact !== 'holiday');
    const soon = all.filter((e) => e.impact === 'high' || e.at - nowMs <= 36 * 3600e3);
    const list = allNews ? all : soon;
    if (!all.length) {
      return `<section class="block"><h3>News this week</h3><p class="muted">${brief.calendarLoaded ? 'No high or medium impact releases for USD, EUR, GBP or JPY in the next 7 days.' : 'The calendar did not load. Check forexfactory.com before trading.'}</p></section>`;
    }
    const today = E.zoned(nowMs, zone).date;
    const tomorrow = E.addDays(today, 1);
    const byDay = new Map();
    for (const e of list) {
      const d = E.zoned(e.at, zone).date;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(e);
    }
    const body = [...byDay.entries()].map(([d, evs]) => {
      const head = d === today ? 'Today' : d === tomorrow ? 'Tomorrow' : day(d);
      const rows = evs.map((e) => `<tr class="${e.past ? 'past' : ''}"><td class="num">${time(e.at)}</td><td class="ccy"><span class="imp imp-${esc(e.impact)}" title="${esc(e.impact)} impact"></span>${esc(e.currency)}</td><td>${esc(e.title)}${e.approxTime ? ' <span class="muted">(usual time)</span>' : ''}</td></tr>`).join('');
      return `<tbody><tr class="day-h"><th colspan="3" scope="colgroup">${esc(head)}</th></tr>${rows}</tbody>`;
    }).join('');
    const hidden = all.length - soon.length;
    const toggle = hidden > 0 || allNews ? `<button type="button" class="btn link" data-act="news-all">${allNews ? 'Show high impact and the next 36 hours' : `Show all ${all.length} releases this week`}</button>` : '';
    return `<section class="block"><h3>News this week <span class="aside">your time</span></h3>
      <table class="events">${body}</table>${toggle}
      <p class="fine">Red marks high impact. No new trades from ${app.cfg().newsBlackoutBeforeMin} minutes before a high-impact release until one full 1-hour candle has closed after it. Close open trades and cancel pending orders before the release: a stop can fill at a much worse price.</p></section>`;
  }

  function decisionsHtml() {
    if (!brief.decisions.length) return '';
    const items = brief.decisions.map((d) => `<li><span class="when num">${esc(d.local)}${d.approxTime ? ', about' : ''}</span> ${esc(d.title)} <span class="muted">(${esc(d.currency)})</span></li>`).join('');
    return `<section class="block"><h3>Rate decisions <span class="aside">next 45 days</span></h3><ul class="plain">${items}</ul></section>`;
  }

  function holidaysHtml() {
    if (!brief.holidays.length) return '';
    const items = brief.holidays.map((h) => `<li><span class="when">${esc(day(h.date))}</span> ${esc(h.name)} <span class="muted">${esc(HOLIDAY_TYPES[h.type] || '')}</span></li>`).join('');
    return `<section class="block"><h3>Holidays <span class="aside">next 30 days</span></h3><ul class="plain">${items}</ul></section>`;
  }

  // ---- Scan ------------------------------------------------------------------

  function scanHtml() {
    const cfg = app.cfg();
    const codes = cfg.watchlist || [];
    const seg = ['intraday', 'swing'].map((h) => `<button type="button" role="radio" data-value="${h}" aria-checked="${h === horizon}" tabindex="${h === horizon ? 0 : -1}">${h === 'intraday' ? 'Intraday' : 'Swing'}</button>`).join('');
    let table = '';
    if (scanRows) {
      const cls = (x, limit) => (!isNum(x) ? '' : limit && limit.verdict === 'NO_TRADE' ? 'lo no' : x < cfg.minScoreToTrade ? 'lo' : x >= cfg.goScore && !limit ? 'hi' : '');
      const LIMITS = { NO_TRADE: 'no trade', WAIT: 'wait', CAUTION: 'half size' };
      // A score under the bar is out whatever else is true, so it carries no "half size" or "wait".
      const shown = (x, limit) => (limit && (limit.verdict === 'NO_TRADE' || !(x < cfg.minScoreToTrade)) ? limit : null);
      const cell = (x, limit) => `<td class="num sc ${cls(x, limit)}"${limit ? ` title="${esc(cap(limit.why))}"` : ''}><span class="sc-n">${x ?? '–'}</span>${limit ? `<small>${LIMITS[limit.verdict]}</small>` : ''}</td>`;
      const rows = scanRows.map((r) => {
        if (r.error) return `<tr><th scope="row"><span class="code">${esc(r.symbol)}</span></th><td colspan="3" class="muted">${esc(r.error)}</td></tr>`;
        const open = (x, limit) => (limit && limit.verdict === 'NO_TRADE' ? -1 : x ?? -1);
        const side = open(r.long, r.longLimit) >= open(r.short, r.shortLimit) ? 'long' : 'short';
        const trend = [r.dailyTrend, scannedHorizon === 'intraday' && r.m15Trend ? `15 min: ${r.m15Trend}` : ''].filter(Boolean).join('; ');
        return `<tr>
          <th scope="row"><span class="code">${esc(r.symbol)}</span><small>${esc(trend)}</small></th>
          ${cell(r.long, shown(r.long, r.longLimit))}
          ${cell(r.short, shown(r.short, r.shortLimit))}
          <td class="act"><button type="button" class="btn quiet sm" data-act="check-sym" data-sym="${esc(r.symbol)}" data-side="${side}" aria-label="Check a ${side === 'long' ? 'buy' : 'sell'} of ${esc(r.symbol)}">Check</button></td>
        </tr>`;
      }).join('');
      table = `<table class="scan"><thead><tr><th scope="col">Market</th><th scope="col" class="num">Buy</th><th scope="col" class="num">Sell</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>${rows}</tbody></table>
        <p class="fine">Setup score out of 100 for a buy and for a sell, from the same rules as a check: trend on two timeframes, the dollar or yen, momentum, the session and room to the next level. Bold meets your GO bar of ${cfg.goScore}; faint is under ${cfg.minScoreToTrade}. Under a score: "no trade" is against the daily trend and the dollar (or yen), "half size" is against the daily trend, "wait" is stretched. A high score is a market to look at, not a signal to trade.</p>`;
    }
    return `<section class="block" id="scan-block"><h3>Scan your watchlist</h3>
      <div class="scan-tools">
        <div class="seg" role="radiogroup" aria-label="Holding period for the scan" data-name="scan-horizon">${seg}</div>
        <button type="button" class="btn quiet" data-act="scan" ${scanning ? 'disabled' : ''}>${scanning ? 'Scanning' : `Scan ${codes.length} markets`}</button>
      </div>
      <p class="status" id="scan-status" role="status"${scanning ? ' data-tone="busy"' : scanError ? ' data-tone="error"' : ''}>${esc(scanning ? 'Starting the scan' : scanError)}</p>
      ${table}</section>`;
  }

  async function runScan() {
    if (scanning) return;
    scanning = true;
    scanError = '';
    render();
    const codes = app.cfg().watchlist || [];
    try {
      scanRows = await E.scanInstruments(app.client, codes, {
        horizon,
        config: app.state.config,
        nowMs: app.now(),
        onProgress: (k, n) => {
          const s = root.querySelector('#scan-status');
          if (s && k < n) s.textContent = `Scanned ${k} of ${n}`;
        },
      });
      scannedHorizon = horizon;
    } catch (e) {
      scanError = `Scan failed: ${e.message}`;
    } finally {
      scanning = false;
      render();
    }
  }

  // ---- Page ------------------------------------------------------------------

  function render() {
    const parts = [];
    parts.push(`<div class="view-head"><h2>Market</h2><button type="button" class="btn quiet sm" data-act="refresh" ${loading ? 'disabled' : ''}>Refresh</button></div>
      <p class="status" id="mk-status" role="status"${failed ? ' data-tone="error"' : ''}>${failed ? esc(`Could not load the brief: ${failed}`) : ''}</p>`);
    parts.push(`<div id="mk-map">${mapHtml()}</div>`);
    if (brief) {
      parts.push(notesHtml(), backdropHtml(), instrumentsHtml(), newsHtml(), decisionsHtml(), holidaysHtml());
    }
    parts.push(scanHtml());
    if (brief) {
      if (brief.errors.length) parts.push(`<details class="folded"><summary>Data that did not load (${brief.errors.length})</summary><ul class="plain">${brief.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>`);
      parts.push(`<p class="fine">Prices from Yahoo Finance, a few minutes delayed at most. <span class="star">*</span> Gold, silver, oil and US30 are futures prices (COMEX, NYMEX and CBOT), a little away from your broker's. News from the ForexFactory calendar for this week, rate decisions from the central banks' published schedules. Loaded at ${esc(brief.asOf.local)} (${esc(brief.asOf.ny)} New York).</p>`);
    }
    root.innerHTML = parts.join('');
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'refresh') load(true);
    else if (act === 'scan') runScan();
    else if (act === 'news-all') { allNews = !allNews; render(); }
    else if (act === 'check-sym') app.views.check.loadSymbol(b.dataset.sym, { side: b.dataset.side, horizon: scannedHorizon });
    else if (b.closest('.seg[data-name="scan-horizon"]')) { horizon = b.dataset.value; render(); }
  });
  root.addEventListener('keydown', (e) => {
    const b = e.target.closest('.seg button');
    if (!b || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    horizon = horizon === 'intraday' ? 'swing' : 'intraday';
    render();
    const next = root.querySelector(`.seg[data-name="scan-horizon"] button[data-value="${horizon}"]`);
    if (next) next.focus();
  });

  // Keep the "now" line and the open sessions current while the tab shows.
  setInterval(() => {
    if (root.hidden) return;
    const m = root.querySelector('#mk-map');
    if (m) m.innerHTML = mapHtml();
  }, 60000);
  app.on('config', () => { brief = null; scanRows = null; if (!root.hidden) load(true); });

  return {
    show() { load(); },
  };
}
