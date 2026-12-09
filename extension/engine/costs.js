// GENERATED COPY of engine/costs.js - edit engine/ and run `npm run sync`.
// What a forex/CFD trade costs: the spread (paid once per round trip), the
// broker's commission, and swap (overnight financing, charged at each 17:00
// New York rollover, three times on the triple-swap day). Amounts are in the
// account currency.

import { POLICY_RATES } from './instruments.js';
import { rolloversAfter } from './clock.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

const SYMBOLS = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' };

/** "$1,234.56", "€12.30", "AED 450.00". Whole amounts drop the cents when `d` is 0. */
export function fmtMoney(x, ccy = 'USD', d = 2) {
  if (x == null || Number.isNaN(x)) return '-';
  const sign = x < 0 ? '-' : '';
  const digits = ccy === 'JPY' ? 0 : d;
  const body = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return SYMBOLS[ccy] ? `${sign}${SYMBOLS[ccy]}${body}` : `${sign}${ccy} ${body}`;
}

/**
 * Conversion from the instrument's quote currency into the account currency.
 * usdTo = { JPY: 160.6, EUR: 0.92, ... }: units of each currency per 1 USD.
 */
export function conversion(spec, account = 'USD', usdTo = {}) {
  const per = (c) => (c === 'USD' ? 1 : usdTo[c]);
  const q = per(spec.quote);
  const a = per(account);
  return {
    account,
    quoteToAcct: isNum(q) && isNum(a) && q > 0 ? a / q : NaN,
    usdToAcct: isNum(a) ? a : NaN,
  };
}

/** Account money per 1.00 price move for one lot. */
export function moneyPerPoint(spec, quoteToAcct) {
  return spec.contractSize * quoteToAcct;
}

export function commissionPerLot(spec, cfg = {}) {
  return Number(spec.commissionPerLot ?? cfg.commissionPerLot ?? 0) || 0;
}

/** Spread cost for a position (account currency). */
export function spreadCost(spec, lots, quoteToAcct) {
  return spec.spread * spec.contractSize * lots * quoteToAcct;
}

/**
 * Swap for holding `nights` rollovers from `startMs`. Uses the broker's swap
 * (MT5 "points" per lot per night, from the contract specification) when set
 * in the config, else an estimate from policy rates minus a broker markup.
 * Positive = you are paid, negative = you pay.
 */
export function swapForHold({ spec, side, lots, price, nights = 0, startMs = Date.now(), quoteToAcct, cfg = {} }) {
  if (!(nights > 0)) return { nights: 0, triple: 0, chargedNights: 0, perNight: 0, total: 0, basis: null };
  const points = side === 'long' ? spec.swapLong : spec.swapShort;
  let perLotQuote;
  let basis;
  let annualPct = null;
  if (isNum(Number(points)) && points !== null && points !== '') {
    perLotQuote = Number(points) * 10 ** -spec.digits * spec.contractSize;
    basis = 'broker';
  } else {
    const r = { ...POLICY_RATES, ...(cfg.policyRates || {}) };
    const markup = Number(cfg.swapMarkupPct ?? 1.5);
    const rb = r[spec.base] ?? 0;
    const rq = r[spec.quote] ?? 0;
    annualPct = side === 'long' ? rb - rq - markup : rq - rb - markup;
    perLotQuote = (spec.contractSize * price * annualPct) / 100 / 365;
    basis = 'estimate';
  }
  const rolls = rolloversAfter(startMs, nights);
  const triple = rolls.filter((x) => x.weekday === (spec.tripleSwapDay ?? 3)).length;
  const chargedNights = nights + 2 * triple;
  const perNight = perLotQuote * lots * quoteToAcct;
  return { nights, triple, chargedNights, perNight, total: perNight * chargedNights, basis, annualPct };
}

/**
 * All costs of a position held for `nights`. Swap credits are not counted as
 * income (they are small and brokers change them); swap charges are costs.
 */
export function tradeCosts({ spec, side, lots, price, nights = 0, startMs, quoteToAcct, cfg = {} }) {
  const spread = spreadCost(spec, lots, quoteToAcct);
  const commission = commissionPerLot(spec, cfg) * lots;
  const swap = swapForHold({ spec, side, lots, price, nights, startMs, quoteToAcct, cfg });
  const swapCost = Math.max(0, -swap.total);
  return { spread, commission, swap, swapCost, total: spread + commission + swapCost };
}
