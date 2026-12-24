/** LATTICE: deterministic event-driven market microstructure simulator. */

export const SCENARIOS = Object.freeze({
  calm: { name: 'Calm market', description: 'Deep liquidity and small fundamental innovations.' },
  shock: { name: 'Price shock', description: 'A sudden information shock and subsequent repricing.' },
  drought: { name: 'Liquidity drought', description: 'Displayed liquidity falls while order flow becomes aggressive.' },
  burst: { name: 'Volatility burst', description: 'Higher variance and directional pressure in the middle of the run.' },
});

export function createRng(seed = 1) {
  let s = Number(seed) >>> 0;
  return {
    next() {
      s += 0x6D2B79F5;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); },
    normal() {
      const u = Math.max(this.next(), Number.EPSILON);
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
    },
  };
}

const mean = x => x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0;
const sd = x => { const avg = mean(x); return x.length > 1 ? Math.sqrt(mean(x.map(v => (v - avg) ** 2))) : 0; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export class OrderBook {
  constructor() {
    this.bids = [];
    this.asks = [];
    this.trades = [];
    this.nextId = 1;
    this.sequence = 0;
  }

  _sort() {
    this.bids.sort((a, b) => b.price - a.price || a.sequence - b.sequence);
    this.asks.sort((a, b) => a.price - b.price || a.sequence - b.sequence);
  }

  bestBid() { return this.bids[0]?.price ?? null; }
  bestAsk() { return this.asks[0]?.price ?? null; }
  mid(fallback = 10000) {
    const bid = this.bestBid(), ask = this.bestAsk();
    return bid !== null && ask !== null ? (bid + ask) / 2 : bid ?? ask ?? fallback;
  }
  spread() {
    const bid = this.bestBid(), ask = this.bestAsk();
    return bid !== null && ask !== null ? ask - bid : null;
  }

  submit({ side, qty, price = null, owner = 'anonymous', tick = 0 }) {
    if (!['buy', 'sell'].includes(side)) throw new Error('side must be buy or sell');
    if (!Number.isInteger(qty) || qty < 1) throw new Error('qty must be a positive integer');
    if (price !== null && (!Number.isInteger(price) || price <= 0)) throw new Error('price must be a positive integer');
    let remaining = qty;
    const opposite = side === 'buy' ? this.asks : this.bids;
    const own = side === 'buy' ? this.bids : this.asks;
    const fills = [];
    while (remaining > 0 && opposite.length) {
      const best = opposite[0];
      const crosses = price === null || (side === 'buy' ? price >= best.price : price <= best.price);
      if (!crosses) break;
      const size = Math.min(remaining, best.qty);
      const trade = { tick, price: best.price, qty: size, side, maker: best.owner, taker: owner, restingOrderId: best.id };
      this.trades.push(trade);
      fills.push(trade);
      remaining -= size;
      best.qty -= size;
      if (best.qty === 0) opposite.shift();
    }
    let orderId = null;
    if (remaining > 0 && price !== null) {
      orderId = this.nextId++;
      own.push({ id: orderId, side, qty: remaining, price, owner, tick, sequence: this.sequence++ });
      this._sort();
    }
    return { requested: qty, filled: qty - remaining, remaining, orderId, fills };
  }

  cancel(id) {
    for (const book of [this.bids, this.asks]) {
      const i = book.findIndex(o => o.id === id);
      if (i >= 0) { book.splice(i, 1); return true; }
    }
    return false;
  }

  cancelOwner(owner) {
    const before = this.bids.length + this.asks.length;
    this.bids = this.bids.filter(o => o.owner !== owner);
    this.asks = this.asks.filter(o => o.owner !== owner);
    return before - this.bids.length - this.asks.length;
  }

  depth(side, levels = 8) {
    const source = side === 'buy' ? this.bids : this.asks;
    const aggregated = new Map();
    for (const o of source) aggregated.set(o.price, (aggregated.get(o.price) ?? 0) + o.qty);
    return [...aggregated].slice(0, levels).map(([price, qty]) => ({ price, qty }));
  }

  imbalance(levels = 5) {
    const bid = this.depth('buy', levels).reduce((n, o) => n + o.qty, 0);
    const ask = this.depth('sell', levels).reduce((n, o) => n + o.qty, 0);
    return bid + ask ? (bid - ask) / (bid + ask) : 0;
  }

  assertInvariants() {
    if (this.bids.some(o => o.qty <= 0) || this.asks.some(o => o.qty <= 0)) throw new Error('nonpositive quantity');
    if (this.bestBid() !== null && this.bestAsk() !== null && this.bestBid() >= this.bestAsk()) throw new Error('crossed book');
    const sorted = (arr, side) => arr.every((o, i) => !i || (side === 'buy' ? arr[i - 1].price >= o.price : arr[i - 1].price <= o.price));
    if (!sorted(this.bids, 'buy') || !sorted(this.asks, 'sell')) throw new Error('book unsorted');
    return true;
  }
}

export class OnlineDetector {
  constructor({ window = 60, threshold = 3.5, warmup = 25 } = {}) {
    this.window = window;
    this.threshold = threshold;
    this.warmup = warmup;
    this.spreads = [];
    this.moves = [];
  }
  update({ spread, moveBps, imbalance }) {
    const absMove = Math.abs(moveBps);
    const ready = this.spreads.length >= this.warmup;
    const spreadZ = ready ? Math.max(0, (spread - mean(this.spreads)) / Math.max(sd(this.spreads), 0.75)) : 0;
    const moveZ = ready ? Math.max(0, (absMove - mean(this.moves)) / Math.max(sd(this.moves), 0.2)) : 0;
    const score = Math.max(spreadZ, moveZ, 3.6 * Math.abs(imbalance));
    this.spreads.push(spread);
    this.moves.push(absMove);
    if (this.spreads.length > this.window) this.spreads.shift();
    if (this.moves.length > this.window) this.moves.shift();
    const reason = spreadZ >= moveZ && spreadZ >= 3.6 * Math.abs(imbalance) ? 'spread expansion' : moveZ >= 3.6 * Math.abs(imbalance) ? 'price displacement' : 'book imbalance';
    return { score, flagged: ready && score >= this.threshold, reason, ready };
  }
}

function scenarioParameters(scenario, tick, steps) {
  const phase = tick / Math.max(1, steps);
  const midRun = phase >= 0.35 && phase < 0.72;
  if (scenario === 'shock') return { sigma: midRun ? 2.5 : 0.9, depth: midRun ? 0.7 : 1, takerRate: midRun ? 0.78 : 0.54, direction: midRun ? 0.17 : 0, impulse: tick === Math.ceil(steps * 0.35) ? -90 : 0 };
  if (scenario === 'drought') return { sigma: midRun ? 1.9 : 0.9, depth: midRun ? 0.19 : 1, takerRate: midRun ? 0.89 : 0.54, direction: 0, impulse: 0 };
  if (scenario === 'burst') return { sigma: midRun ? 6.3 : 0.9, depth: midRun ? 0.55 : 1, takerRate: midRun ? 0.76 : 0.54, direction: midRun ? 0.15 : 0, impulse: 0 };
  return { sigma: 0.9, depth: 1, takerRate: 0.54, direction: 0, impulse: 0 };
}

export class MarketSimulation {
  constructor({ seed = 42, scenario = 'calm', steps = 600 } = {}) {
    if (!SCENARIOS[scenario]) throw new Error(`Unknown scenario: ${scenario}`);
    if (!Number.isInteger(steps) || steps < 50) throw new Error('steps must be an integer >= 50');
    this.config = { seed: Number(seed) >>> 0, scenario, steps };
    this.rng = createRng(this.config.seed);
    this.book = new OrderBook();
    this.detector = new OnlineDetector();
    this.fundamental = 10000;
    this.tick = 0;
    this.history = [];
    this.events = [];
    this.totalVolume = 0;
    this.totalSlippage = 0;
    this.aggressiveFills = 0;
    this._quoteMakers(scenarioParameters(scenario, 0, steps));
  }

  _quoteMakers(params) {
    const ref = this.fundamental;
    const spread = Math.max(1, Math.round(2 / Math.sqrt(params.depth)));
    for (const maker of ['maker-a', 'maker-b']) this.book.cancelOwner(maker);
    for (const maker of ['maker-a', 'maker-b']) {
      for (let i = 0; i < 5; i++) {
        const size = Math.max(1, Math.round(this.rng.int(16, 44) * params.depth));
        const distance = spread + i * Math.max(1, Math.round(1 / params.depth));
        this.book.submit({ side: 'buy', price: Math.max(1, Math.floor(ref - distance)), qty: size, owner: maker, tick: this.tick });
        this.book.submit({ side: 'sell', price: Math.ceil(ref + distance), qty: size, owner: maker, tick: this.tick });
      }
    }
  }

  _aggressive(side, qty, owner) {
    const before = this.book.mid(this.fundamental);
    const result = this.book.submit({ side, qty, owner, tick: this.tick });
    for (const trade of result.fills) {
      this.totalVolume += trade.qty;
      this.aggressiveFills += trade.qty;
      // Signed implementation shortfall; always adverse for a regular two-sided book.
      this.totalSlippage += (side === 'buy' ? trade.price - before : before - trade.price) / before * 10000 * trade.qty;
    }
    return result.filled;
  }

  step() {
    if (this.tick >= this.config.steps) return null;
    this.tick++;
    const tradeCountBefore = this.book.trades.length;
    const p = scenarioParameters(this.config.scenario, this.tick, this.config.steps);
    this.fundamental = Math.max(1000, this.fundamental + this.rng.normal() * p.sigma + p.impulse);
    if (p.impulse) this.events.push({ tick: this.tick, type: 'shock', message: 'Exogenous information shock applied.' });
    if (this.tick % 3 === 0) this._quoteMakers(p);

    const midBefore = this.book.mid(this.fundamental);
    const prev = this.history.at(-1);
    const momentum = prev ? midBefore - prev.mid : 0;
    const flow = this.rng.next();
    const strategy = this.rng.next();
    let agent = strategy < 0.35 ? 'noise' : strategy < 0.70 ? 'value' : 'momentum';
    let bias = 0.5 + p.direction;
    if (agent === 'value') bias += clamp((this.fundamental - midBefore) / 35, -0.35, 0.35);
    if (agent === 'momentum') bias += clamp(momentum / 12, -0.30, 0.30);
    const side = this.rng.next() < clamp(bias, 0.06, 0.94) ? 'buy' : 'sell';
    const qty = this.rng.int(2, 24) + (p.depth < 0.5 ? 12 : 0);
    if (flow < p.takerRate || this.book.bestBid() === null || this.book.bestAsk() === null) {
      this._aggressive(side, qty, agent);
    } else {
      // Passive orders rest outside the opposite touch. Their lifetime is bounded.
      const offset = this.rng.int(1, 8);
      const price = side === 'buy' ? Math.max(1, Math.floor(midBefore - offset)) : Math.ceil(midBefore + offset);
      const priceSafe = side === 'buy' ? Math.min(price, (this.book.bestAsk() ?? Infinity) - 1) : Math.max(price, (this.book.bestBid() ?? 0) + 1);
      this.book.submit({ side, qty, price: priceSafe, owner: `${agent}-passive`, tick: this.tick });
    }
    for (const order of [...this.book.bids, ...this.book.asks]) {
      if (!order.owner.startsWith('maker') && this.tick - order.tick > 32) this.book.cancel(order.id);
    }
    if (this.book.bestBid() === null || this.book.bestAsk() === null) this._quoteMakers(p);
    this.book.assertInvariants();

    const mid = this.book.mid(this.fundamental);
    const spread = this.book.spread() ?? 0;
    const moveBps = prev ? (mid - prev.mid) / prev.mid * 10000 : 0;
    const imbalance = this.book.imbalance();
    const detection = this.detector.update({ spread, moveBps, imbalance });
    const fills = this.book.trades.slice(tradeCountBefore);
    if (detection.flagged && (!prev?.flagged || this.tick % 20 === 0)) {
      this.events.push({ tick: this.tick, type: 'anomaly', message: `Anomaly detected: ${detection.reason} (${detection.score.toFixed(1)}).` });
    }
    const snapshot = { tick: this.tick, fundamental: this.fundamental, mid, spread, moveBps, imbalance, score: detection.score, flagged: detection.flagged, trades: fills.length, volume: fills.reduce((n, t) => n + t.qty, 0), cumulativeVolume: this.book.trades.reduce((n, t) => n + t.qty, 0) };
    this.history.push(snapshot);
    return snapshot;
  }

  run(until = this.config.steps) {
    while (this.tick < Math.min(until, this.config.steps)) this.step();
    return this.summary();
  }

  summary() {
    const h = this.history;
    const volume = h.reduce((n, s) => n + s.volume, 0);
    return {
      ...this.config,
      completedTicks: this.tick,
      finalMid: h.at(-1)?.mid ?? this.book.mid(this.fundamental),
      averageSpread: mean(h.map(s => s.spread)),
      p95Spread: percentile(h.map(s => s.spread), 0.95),
      realizedVolatilityBps: sd(h.map(s => s.moveBps)),
      anomalyRate: h.length ? h.filter(s => s.flagged).length / h.length : 0,
      averageSlippageBps: this.aggressiveFills ? this.totalSlippage / this.aggressiveFills : 0,
      trades: this.book.trades.length,
      volume,
    };
  }

  export() {
    return { schemaVersion: 1, config: this.config, summary: this.summary(), history: this.history, trades: this.book.trades, events: this.events };
  }
}

export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = (sorted.length - 1) * clamp(p, 0, 1);
  return sorted[Math.floor(i)] + (sorted[Math.ceil(i)] - sorted[Math.floor(i)]) * (i - Math.floor(i));
}

/** Deterministic paired percentile bootstrap. Resamples entire paired differences. */
export function bootstrapMeanInterval(differences, { seed = 1, resamples = 1000 } = {}) {
  if (!differences.length) return { low: 0, high: 0 };
  const rng = createRng(seed);
  const estimates = [];
  for (let b = 0; b < resamples; b++) {
    let sum = 0;
    for (let i = 0; i < differences.length; i++) sum += differences[rng.int(0, differences.length - 1)];
    estimates.push(sum / differences.length);
  }
  return { low: percentile(estimates, 0.025), high: percentile(estimates, 0.975) };
}

export function compareScenarios({ seed = 42, runs = 12, steps = 600, target = 'shock' } = {}) {
  if (!Number.isInteger(runs) || runs < 1 || runs > 100) throw new Error('runs must be 1–100');
  if (!SCENARIOS[target]) throw new Error('Unknown target scenario');
  const baseline = [], stressed = [];
  for (let i = 0; i < runs; i++) {
    const pairedSeed = (Number(seed) + Math.imul(i, 2654435761)) >>> 0;
    baseline.push(new MarketSimulation({ seed: pairedSeed, scenario: 'calm', steps }).run());
    stressed.push(new MarketSimulation({ seed: pairedSeed, scenario: target, steps }).run());
  }
  const metrics = ['averageSpread', 'p95Spread', 'realizedVolatilityBps', 'averageSlippageBps', 'anomalyRate', 'volume'];
  const rows = metrics.map((key, metricIndex) => {
    const a = baseline.map(s => s[key]), b = stressed.map(s => s[key]);
    const differences = b.map((v, i) => v - a[i]);
    const delta = mean(differences);
    const se = sd(differences) / Math.sqrt(runs);
    const interval = bootstrapMeanInterval(differences, { seed: (Number(seed) ^ Math.imul(metricIndex + 1, 374761393)) >>> 0 });
    return { key, baseline: mean(a), stressed: mean(b), delta, standardError: se, low95: interval.low, high95: interval.high };
  });
  return { seed, runs, steps, target, rows, baseline, stressed };
}

export function historyToCsv(history) {
  const columns = ['tick', 'fundamental', 'mid', 'spread', 'moveBps', 'imbalance', 'score', 'flagged', 'trades', 'volume', 'cumulativeVolume'];
  return [columns.join(','), ...history.map(row => columns.map(key => String(row[key])).join(','))].join('\n');
}
