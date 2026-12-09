// GENERATED COPY of engine/risk.js - edit engine/ and run `npm run sync`.
// Position sizing in lots, margin, and the arithmetic of reward, risk and
// expectancy after costs.

import { commissionPerLot, spreadCost } from './costs.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const stepDecimals = (step) => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
const floorToStep = (x, step) => {
  const n = Math.floor(x / step + 1e-9);
  return Number((n * step).toFixed(stepDecimals(step)));
};

/** Money lost on one lot if the stop is hit: the move, the spread and the commission. */
export function lossPerLot({ spec, entry, stop, quoteToAcct, cfg = {} }) {
  return (Math.abs(entry - stop) + spec.spread) * spec.contractSize * quoteToAcct + commissionPerLot(spec, cfg);
}

/** Margin one lot ties up: notional / leverage, in the account currency. */
export function marginPerLot({ spec, price, quoteToAcct }) {
  return (spec.contractSize * price * quoteToAcct) / spec.leverage;
}

/**
 * Size a trade so a stop-out costs at most the allowed risk, in whole lot
 * steps (0.01). The strictest limit wins: risk budget, margin cap, max lots.
 * When even the minimum lot is too big, lots = 0 and the result says by how much.
 * tolerancePct lets the minimum lot through when it is only a little over the
 * budget (small accounts: 0.01 lot of EURUSD with a 20-pip stop is 1.06% of $200);
 * overBudget then says so.
 */
export function positionLots({
  balance, riskPct = 1, allowedRisk = Infinity, entry, stop, spec, quoteToAcct, cfg = {},
  maxMarginUsePct = 50, openMargin = 0, tolerancePct = 0,
}) {
  const notes = [];
  if (!(balance > 0)) return { lots: 0, error: 'Set your account balance first' };
  if (!isNum(quoteToAcct)) return { lots: 0, error: `No exchange rate to convert ${spec.quote} into your account currency` };
  const dist = Math.abs(entry - stop);
  if (!dist) return { lots: 0, error: 'Stop equals entry' };
  const budget = Math.min(balance * (riskPct / 100), allowedRisk);
  const perLot = lossPerLot({ spec, entry, stop, quoteToAcct, cfg });
  const mPerLot = marginPerLot({ spec, price: entry, quoteToAcct });
  const minLotRisk = perLot * spec.minLot;
  const minLotMargin = mPerLot * spec.minLot;
  const tol = 1 + Math.max(0, tolerancePct) / 100;
  // Widest stop (price units) whose minimum-lot loss fits a given budget.
  const fit = (b) => Math.max(0, (b / spec.minLot - commissionPerLot(spec, cfg)) / (spec.contractSize * quoteToAcct) - spec.spread);
  const base = {
    riskBudget: budget,
    lossPerLot: perLot,
    marginPerLot: mPerLot,
    minLot: spec.minLot,
    lotStep: spec.lotStep,
    minLotRisk,
    minLotRiskPct: (minLotRisk / balance) * 100,
    minLotMargin,
    leverage: spec.leverage,
    fitStopDistance: fit(budget),
    fitStopDistanceMax: fit(budget * tol),
    tolerancePct: Math.max(0, tolerancePct),
  };
  if (budget <= 0) return { ...base, lots: 0, error: 'No risk budget left today' };

  let byRisk = floorToStep(budget / perLot, spec.lotStep);
  let overBudget = false;
  if (byRisk < spec.minLot && minLotRisk <= budget * tol) { byRisk = spec.minLot; overBudget = true; }
  const marginRoom = (balance * maxMarginUsePct) / 100 - openMargin;
  const byMargin = marginRoom > 0 ? floorToStep(marginRoom / mPerLot, spec.lotStep) : 0;
  let lots = byRisk;
  let binding = 'risk';
  if (byMargin < lots) { lots = byMargin; binding = 'margin'; }
  if (spec.maxLots < lots) { lots = spec.maxLots; binding = 'max lots'; }
  if (lots < spec.minLot) {
    if (byRisk < spec.minLot) notes.push(`The smallest position (${spec.minLot} lot) risks ${minLotRisk.toFixed(2)}, more than your budget of ${budget.toFixed(2)}`);
    else notes.push(`The smallest position (${spec.minLot} lot) needs ${minLotMargin.toFixed(2)} margin, more than ${maxMarginUsePct}% of your balance`);
    lots = 0;
  }
  const riskAmount = lots * perLot;
  return {
    ...base,
    lots,
    riskAmount,
    riskPctOfBalance: (riskAmount / balance) * 100,
    margin: lots * mPerLot,
    marginPctOfBalance: ((lots * mPerLot) / balance) * 100,
    notional: lots * spec.contractSize * entry * quoteToAcct,
    bindingConstraint: binding,
    maxMarginUsePct,
    overBudget: overBudget && lots === spec.minLot,
    notes,
  };
}

/** Money at risk for a given lot size (with spread and commission). */
export function riskForLots({ spec, entry, stop, lots, quoteToAcct, cfg }) {
  return lots * lossPerLot({ spec, entry, stop, quoteToAcct, cfg });
}

/**
 * Reward:risk before and after costs, and the win rate needed to break even.
 * extraCost: other costs of the plan (swap charges for the planned holding).
 */
export function rewardRisk({ spec, side, entry, stop, target, lots = 1, quoteToAcct, cfg = {}, extraCost = 0 }) {
  const dir = side === 'long' ? 1 : -1;
  const risk = (entry - stop) * dir;
  const reward = target != null ? (target - entry) * dir : NaN;
  const rr = risk > 0 ? reward / risk : NaN;
  const perPoint = spec.contractSize * lots * quoteToAcct;
  const costs = spreadCost(spec, lots, quoteToAcct) + commissionPerLot(spec, cfg) * lots + Math.max(0, extraCost);
  const netReward = reward * perPoint - costs;
  const netRisk = risk * perPoint + costs;
  const rrNet = netRisk > 0 ? netReward / netRisk : NaN;
  return {
    risk,
    reward,
    rr,
    rrNet,
    netReward,
    netRisk,
    costs,
    lots,
    breakevenWinRate: rrNet > 0 ? 100 / (1 + rrNet) : 100,
    costShareOfReward: reward > 0 ? (costs / (reward * perPoint)) * 100 : NaN,
    spreadShareOfStop: risk > 0 ? (spec.spread / risk) * 100 : NaN,
  };
}

/** Expectancy in R for a given win rate and average win/loss (both in R). */
export function expectancyR(winRatePct, avgWinR, avgLossR = 1) {
  const p = winRatePct / 100;
  return p * avgWinR - (1 - p) * avgLossR;
}
