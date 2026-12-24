import { MarketSimulation, SCENARIOS, compareScenarios, historyToCsv } from './core.js';

const $ = id => document.getElementById(id);
const money = x => `$${(x / 100).toFixed(2)}`;
const number = x => Math.round(x).toLocaleString('en-US');
const signed = (x, decimals = 2) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(decimals)}`;
const COLORS = { grid: '#25364a', muted: '#8191a4', mid: '#54e4d0', fund: '#6aa9f9', anomaly: '#ff748a', spread: '#f2c77b' };
let sim, timer = null, latestComparison = null;

function readConfig() {
  const seedValue = Number($('seed').value);
  const seed = Number.isInteger(seedValue) && seedValue >= 0 && seedValue <= 4294967295 ? seedValue : 42;
  $('seed').value = seed;
  return { seed, steps: Number($('steps').value), scenario: $('scenario').value };
}

function setStatus(text, active = false) {
  $('status-text').textContent = text;
  $('status-dot').classList.toggle('running', active);
}

function pause() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  if (sim && sim.tick < sim.config.steps) { $('play').textContent = '▶ Resume simulation'; setStatus('Paused'); }
}

function reset() {
  pause();
  sim = new MarketSimulation(readConfig());
  latestComparison = null;
  $('comparison-body').innerHTML = '<tr><td colspan="5" class="empty-cell">No experiment has been run.</td></tr>';
  $('comparison-description').textContent = 'Run an experiment to estimate scenario effects and approximate 95% intervals for paired differences.';
  $('target-header').textContent = SCENARIOS[sim.config.scenario].name.toUpperCase();
  $('scenario-description').textContent = SCENARIOS[sim.config.scenario].description;
  setStatus('Ready');
  $('play').textContent = '▶ Run simulation';
  $('play').disabled = false;
  $('finish').disabled = false;
  render();
}

function advance() {
  const count = Number($('speed').value);
  for (let i = 0; i < count && sim.tick < sim.config.steps; i++) sim.step();
  render();
  if (sim.tick >= sim.config.steps) completed();
}

function completed() {
  pause();
  setStatus('Complete');
  $('play').textContent = '✓ Completed';
  $('play').disabled = true;
  $('finish').disabled = true;
}

function togglePlay() {
  if (timer !== null) { pause(); return; }
  if (sim.tick >= sim.config.steps) return;
  setStatus('Running', true);
  $('play').textContent = 'Ⅱ Pause';
  timer = setInterval(advance, 90);
}

function setMetric(id, value, className = '') {
  const el = $(id); el.textContent = value; el.className = className;
}

function render() {
  const last = sim.history.at(-1);
  const change = last ? (last.mid - 10000) / 10000 * 100 : 0;
  const summary = sim.summary();
  $('progress-label').textContent = `${number(sim.tick)} / ${number(sim.config.steps)} ticks`;
  $('progress-bar').style.width = `${100 * sim.tick / sim.config.steps}%`;
  setMetric('mid', money(last?.mid ?? sim.book.mid()), change > 0 ? 'up' : change < 0 ? 'down' : '');
  $('change').textContent = last ? `${signed(change, 2)}% vs. initial reference` : 'No price movement';
  setMetric('spread', `${last?.spread ?? sim.book.spread() ?? 0}t`);
  setMetric('volatility', last ? `${summary.realizedVolatilityBps.toFixed(2)}` : '—');
  setMetric('imbalance', `${signed((last?.imbalance ?? sim.book.imbalance()) * 100, 0)}%`, (last?.imbalance ?? 0) < -0.3 ? 'down' : (last?.imbalance ?? 0) > 0.3 ? 'up' : '');
  setMetric('anomaly', last ? last.score.toFixed(1) : '—', last?.flagged ? 'warn' : '');
  $('regime-label').textContent = sim.tick < 26 ? 'Detector warming up' : last?.flagged ? 'Elevated anomaly signal' : 'Within modeled tolerance';
  $('last-price').textContent = last ? `MID ${money(last.mid)} · FUND ${money(last.fundamental)}` : 'Waiting for simulation';
  $('chart-history').textContent = `${number(sim.history.length)} observations`;
  $('trade-count').textContent = `${number(sim.book.trades.length)} trades`;
  $('alerts-summary').textContent = `${number(sim.history.filter(s => s.flagged).length)} anomalous ticks`;
  renderBook(); renderEvents(); drawPrice(); drawRisk();
}

function renderBook() {
  const asks = sim.book.depth('sell', 5).reverse();
  const bids = sim.book.depth('buy', 5);
  const maxQty = Math.max(1, ...asks.map(o => o.qty), ...bids.map(o => o.qty));
  for (const [id, levels] of [['asks', asks], ['bids', bids]]) {
    const el = $(id); el.replaceChildren();
    for (const level of levels) {
      const row = document.createElement('div'); row.className = 'book-row';
      const bar = document.createElement('div'); bar.className = 'depth-bar'; bar.style.width = `${level.qty / maxQty * 100}%`;
      const price = document.createElement('span'); price.textContent = money(level.price);
      const qty = document.createElement('span'); qty.textContent = number(level.qty);
      row.append(bar, price, qty); el.append(row);
    }
    if (!levels.length) { const empty = document.createElement('div'); empty.className = 'empty-row'; empty.textContent = 'No displayed liquidity'; el.append(empty); }
  }
  $('book-mid').replaceChildren(document.createTextNode(money(sim.book.mid(sim.fundamental)) + ' '));
  const sub = document.createElement('span'); sub.textContent = 'MID PRICE'; $('book-mid').append(sub);
}

function renderEvents() {
  const container = $('events'); container.replaceChildren();
  const events = sim.events.slice(-8).reverse();
  const display = events.length ? events : [{ tick: 0, type: 'init', message: 'Seeded exchange initialized. Awaiting order flow.' }];
  for (const e of display) {
    const row = document.createElement('div'); row.className = `event ${e.type}`;
    const time = document.createElement('span'); time.className = 'event-time'; time.textContent = `T${String(e.tick).padStart(4, '0')}`;
    const body = document.createElement('div'); const label = document.createElement('strong'); label.textContent = e.type.toUpperCase();
    body.append(label, document.createTextNode(e.message)); row.append(time, body); container.append(row);
  }
}

function canvasContext(id) {
  const canvas = $(id), rect = canvas.getBoundingClientRect(), dpr = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(rect.width * dpr)); canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  return { ctx, w: rect.width, h: rect.height };
}

function frame(id, rightAxis = false) {
  const { ctx, w, h } = canvasContext(id);
  const left = 58, right = rightAxis ? 40 : 18, top = 15, bottom = 29;
  return { ctx, w, h, left, right, top, bottom, plotW: Math.max(1, w - left - right), plotH: Math.max(1, h - top - bottom), x: tick => left + tick / sim.config.steps * Math.max(1, w - left - right) };
}

function grid(f, scale, label, rightScale = null, rightLabel = null) {
  const { ctx, w, h, left, top, plotW, plotH, x } = f;
  ctx.font = '10px Consolas, monospace'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = top + i * plotH / 4;
    ctx.strokeStyle = COLORS.grid; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + plotW, y); ctx.stroke();
    ctx.fillStyle = COLORS.muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(label(scale.max - i * (scale.max - scale.min) / 4), left - 8, y);
    if (rightScale && rightLabel) { ctx.textAlign = 'left'; ctx.fillText(rightLabel(rightScale.max - i * (rightScale.max - rightScale.min) / 4), left + plotW + 5, y); }
  }
  ctx.fillStyle = COLORS.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  for (let i = 0; i <= 5; i++) {
    const tick = Math.round(sim.config.steps * i / 5), xx = x(tick);
    ctx.strokeStyle = COLORS.grid; ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, top + plotH); ctx.stroke();
    ctx.fillText(String(tick), xx, h - 17);
  }
  if (!sim.history.length) {
    ctx.fillStyle = COLORS.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '12px system-ui'; ctx.fillText('Run the simulation to populate this chart', w / 2, h / 2);
  }
}

function yScale(f, scale, val) { return f.top + (scale.max - val) / Math.max(1e-9, scale.max - scale.min) * f.plotH; }

function line(f, scale, key, color, dash = []) {
  const { ctx, x } = f;
  ctx.strokeStyle = color; ctx.lineWidth = 1.7; ctx.setLineDash(dash); ctx.beginPath();
  sim.history.forEach((p, i) => { const xx = x(p.tick), yy = yScale(f, scale, p[key]); if (!i) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy); });
  ctx.stroke(); ctx.setLineDash([]);
}

function drawPrice() {
  const f = frame('price-chart');
  const values = sim.history.flatMap(p => [p.mid, p.fundamental]);
  const low = Math.min(9995, ...values), high = Math.max(10005, ...values), pad = Math.max(3, (high - low) * 0.12);
  const scale = { min: low - pad, max: high + pad };
  grid(f, scale, v => money(v));
  line(f, scale, 'fundamental', COLORS.fund, [4, 5]); line(f, scale, 'mid', COLORS.mid);
  const { ctx, x } = f;
  ctx.fillStyle = COLORS.anomaly;
  for (const p of sim.history) if (p.flagged) { ctx.beginPath(); ctx.arc(x(p.tick), yScale(f, scale, p.mid), 2.4, 0, Math.PI * 2); ctx.fill(); }
}

function drawRisk() {
  const f = frame('risk-chart', true);
  const spreadScale = { min: 0, max: Math.max(10, ...sim.history.map(p => p.spread)) * 1.1 };
  const scoreScale = { min: 0, max: Math.max(5, ...sim.history.map(p => p.score)) * 1.1 };
  grid(f, spreadScale, v => v.toFixed(1), scoreScale, v => v.toFixed(1));
  line(f, spreadScale, 'spread', COLORS.spread); line(f, scoreScale, 'score', COLORS.anomaly);
  const { ctx, left, plotW } = f;
  ctx.strokeStyle = '#ff748a80'; ctx.setLineDash([4, 4]); ctx.beginPath(); const y = yScale(f, scoreScale, 3.5); ctx.moveTo(left, y); ctx.lineTo(left + plotW, y); ctx.stroke(); ctx.setLineDash([]);
}

function download(filename, text, contentType) {
  const url = URL.createObjectURL(new Blob([text], { type: contentType }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const METRICS = {
  averageSpread: ['Average spread (ticks)', 2, 1], p95Spread: ['95th percentile spread (ticks)', 2, 1],
  realizedVolatilityBps: ['Realized volatility (bps)', 2, 1], averageSlippageBps: ['Avg. aggressive slippage (bps)', 2, 1],
  anomalyRate: ['Anomalous ticks (%)', 2, 100], volume: ['Executed volume (units)', 0, 1],
};

function renderComparison(result) {
  $('comparison-description').textContent = `${result.runs} paired trials · ${result.steps} ticks each · base seed ${result.seed} · ${SCENARIOS[result.target].name} vs. calm`;
  $('target-header').textContent = SCENARIOS[result.target].name.toUpperCase();
  const body = $('comparison-body'); body.replaceChildren();
  for (const row of result.rows) {
    const [name, decimals, multiplier] = METRICS[row.key];
    const fmt = val => (val * multiplier).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    const tr = document.createElement('tr');
    const values = [name, fmt(row.baseline), fmt(row.stressed), signed(row.delta * multiplier, decimals), `${fmt(row.low95)} to ${fmt(row.high95)}`];
    values.forEach((value, i) => { const td = document.createElement('td'); td.textContent = value; if (i === 3 && row.low95 > 0) td.className = 'warn'; else if (i === 3 && row.high95 < 0) td.className = 'up'; tr.append(td); });
    body.append(tr);
  }
}

async function runComparison() {
  pause();
  const button = $('compare'); button.disabled = true; button.textContent = 'Running experiments…';
  $('comparison-description').textContent = 'Computing paired trials. Each run reconstructs the exchange from the seed.';
  setStatus('Experiment running', true);
  // Yield before CPU work so the status update can be rendered.
  await new Promise(resolve => setTimeout(resolve, 70));
  try {
    latestComparison = compareScenarios({ seed: sim.config.seed, runs: 20, steps: sim.config.steps, target: sim.config.scenario });
    renderComparison(latestComparison); setStatus(sim.tick >= sim.config.steps ? 'Complete' : 'Experiment complete');
  } catch (error) {
    $('comparison-description').textContent = `Experiment failed: ${error.message}`; setStatus('Error');
  } finally { button.disabled = false; button.textContent = 'Run 20 paired trials'; }
}

$('play').addEventListener('click', togglePlay);
$('reset').addEventListener('click', reset);
$('finish').addEventListener('click', () => { pause(); sim.run(); render(); completed(); });
for (const id of ['scenario', 'seed', 'steps']) $(id).addEventListener('change', reset);
$('compare').addEventListener('click', runComparison);
$('export-json').addEventListener('click', () => download(`lattice-${sim.config.scenario}-${sim.config.seed}.json`, JSON.stringify({ ...sim.export(), comparison: latestComparison }, null, 2), 'application/json'));
$('export-csv').addEventListener('click', () => download(`lattice-history-${sim.config.seed}.csv`, historyToCsv(sim.history), 'text/csv;charset=utf-8'));
window.addEventListener('resize', () => { if (sim) { drawPrice(); drawRisk(); } });
// Reproducible links can specify scenario, seed, horizon, and whether to run immediately.
const params = new URLSearchParams(window.location.search);
if (SCENARIOS[params.get('scenario')]) $('scenario').value = params.get('scenario');
if (params.has('seed')) $('seed').value = params.get('seed');
if (['300', '600', '1200'].includes(params.get('steps'))) $('steps').value = params.get('steps');
reset();
if (params.get('autorun') === '1') { sim.run(); render(); completed(); }
