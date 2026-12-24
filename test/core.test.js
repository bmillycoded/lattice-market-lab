import test from 'node:test';
import assert from 'node:assert/strict';
import { createRng, OrderBook, MarketSimulation, OnlineDetector, compareScenarios, bootstrapMeanInterval, historyToCsv, percentile, SCENARIOS } from '../src/core.js';

test('seeded randomness is deterministic and distinct across seeds', () => {
  const a = createRng(17), b = createRng(17), c = createRng(18);
  const sample = r => Array.from({ length: 100 }, () => r.next());
  const seq = sample(a);
  assert.deepEqual(seq, sample(b));
  assert.notDeepEqual(seq, sample(c));
  assert.ok(seq.every(x => x >= 0 && x < 1));
});

test('price-time priority matches best price, then earliest resting order', () => {
  const book = new OrderBook();
  const old = book.submit({ side: 'sell', qty: 4, price: 101, owner: 'first' });
  book.submit({ side: 'sell', qty: 7, price: 101, owner: 'second' });
  book.submit({ side: 'sell', qty: 3, price: 100, owner: 'best' });
  const x = book.submit({ side: 'buy', qty: 9, owner: 'aggressor' });
  assert.equal(x.filled, 9);
  assert.deepEqual(x.fills.map(t => [t.maker, t.price, t.qty]), [['best', 100, 3], ['first', 101, 4], ['second', 101, 2]]);
  assert.equal(x.fills[1].restingOrderId, old.orderId);
  assert.equal(book.asks[0].qty, 5);
  assert.equal(book.assertInvariants(), true);
});

test('crossing limit order consumes available liquidity and rests its remainder', () => {
  const book = new OrderBook();
  book.submit({ side: 'sell', qty: 5, price: 101 });
  book.submit({ side: 'sell', qty: 3, price: 104 });
  const x = book.submit({ side: 'buy', qty: 9, price: 102 });
  assert.equal(x.filled, 5); assert.equal(x.remaining, 4);
  assert.equal(book.bestBid(), 102); assert.equal(book.bestAsk(), 104);
  assert.equal(book.bids[0].qty, 4);
});

test('market-order remainder never becomes a resting order', () => {
  const book = new OrderBook(); book.submit({ side: 'sell', qty: 2, price: 100 });
  const x = book.submit({ side: 'buy', qty: 10 });
  assert.equal(x.filled, 2); assert.equal(x.remaining, 8); assert.equal(x.orderId, null);
  assert.equal(book.bids.length, 0);
});

test('cancel and owner cancellation preserve remaining orders', () => {
  const book = new OrderBook();
  const a = book.submit({ side: 'buy', qty: 5, price: 98, owner: 'one' });
  book.submit({ side: 'buy', qty: 5, price: 97, owner: 'one' });
  book.submit({ side: 'buy', qty: 2, price: 96, owner: 'two' });
  assert.equal(book.cancel(a.orderId), true);
  assert.equal(book.cancel(a.orderId), false);
  assert.equal(book.cancelOwner('one'), 1);
  assert.equal(book.bestBid(), 96);
});

test('invalid orders rejected and top-level imbalance is bounded', () => {
  const book = new OrderBook();
  assert.throws(() => book.submit({ side: 'invalid', qty: 1 }));
  assert.throws(() => book.submit({ side: 'buy', qty: 0 }));
  assert.throws(() => book.submit({ side: 'buy', qty: 1, price: 0 }));
  book.submit({ side: 'buy', qty: 9, price: 99 });
  book.submit({ side: 'sell', qty: 3, price: 101 });
  assert.equal(book.imbalance(), 0.5);
});

test('the online detector does not flag warmup and detects a strong spread regime shift', () => {
  const d = new OnlineDetector();
  for (let i = 0; i < 30; i++) assert.equal(d.update({ spread: 3, moveBps: 0.2, imbalance: 0 }).flagged, false);
  const x = d.update({ spread: 30, moveBps: 0.2, imbalance: 0 });
  assert.equal(x.flagged, true); assert.equal(x.reason, 'spread expansion');
});

test('same configuration reproduces the entire event stream and history', () => {
  const config = { seed: 123456, scenario: 'shock', steps: 300 };
  const a = new MarketSimulation(config), b = new MarketSimulation(config);
  a.run(); b.run(); assert.deepEqual(a.export(), b.export());
  assert.equal(a.history.length, 300); assert.equal(a.step(), null);
});

test('order book remains valid across regimes and many seeds; all tracked volume reconciles', () => {
  for (const scenario of Object.keys(SCENARIOS)) {
    for (const seed of [0, 1, 42, 2026]) {
      const s = new MarketSimulation({ seed, scenario, steps: 150 });
      while (s.step()) assert.equal(s.book.assertInvariants(), true);
      assert.ok(s.history.every(x => Number.isFinite(x.mid) && x.spread >= 0 && Math.abs(x.imbalance) <= 1));
      assert.equal(s.summary().volume, s.book.trades.reduce((n, t) => n + t.qty, 0));
    }
  }
});

test('shock is applied at the specified tick and remains labeled separately from detected anomalies', () => {
  const s = new MarketSimulation({ seed: 42, scenario: 'shock', steps: 200 }); s.run();
  assert.ok(s.events.some(e => e.type === 'shock' && e.tick === 70));
  assert.ok(s.events.every(e => ['shock', 'anomaly'].includes(e.type)));
});

test('paired calm-vs-calm comparison produces exactly zero effects', () => {
  const r = compareScenarios({ seed: 11, target: 'calm', runs: 3, steps: 100 });
  assert.ok(r.rows.every(row => row.delta === 0 && row.low95 === 0 && row.high95 === 0));
});

test('liquidity drought increases mean spread in a fixed paired experiment', () => {
  const r = compareScenarios({ seed: 42, target: 'drought', runs: 8, steps: 240 });
  assert.ok(r.rows.find(row => row.key === 'averageSpread').delta > 0);
  assert.equal(r.baseline.length, 8); assert.equal(r.stressed.length, 8);
});

test('percentile interpolation and CSV output are stable', () => {
  assert.equal(percentile([0, 10], 0.95), 9.5);
  const s = new MarketSimulation({ steps: 50 }); s.run();
  const csv = historyToCsv(s.history);
  assert.equal(csv.split('\n').length, 51);
  assert.ok(csv.startsWith('tick,fundamental,mid,'));
});

test('bootstrap intervals are deterministic and constant-sample intervals collapse', () => {
  assert.deepEqual(bootstrapMeanInterval([2, 2, 2], { seed: 18 }), { low: 2, high: 2 });
  const a = bootstrapMeanInterval([-3, 0, 1, 4, 9], { seed: 18 });
  assert.deepEqual(a, bootstrapMeanInterval([-3, 0, 1, 4, 9], { seed: 18 }));
  assert.ok(a.low <= a.high && a.low >= -3 && a.high <= 9);
});
