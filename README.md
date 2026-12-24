# LATTICE · Market Dynamics Lab

**A deterministic market microstructure simulator and counterfactual stress-testing laboratory.** LATTICE reconstructs a simplified exchange from a random seed, exposes its limit order book, tracks online anomaly scores, and measures the incremental effect of modeled market shocks across paired synthetic experiments.

## Run it online

The entire research interface runs in a modern browser. No account, back end, API keys, paid datasets, package installation, or cloud resources are required.

1. Create a new public GitHub repository.
2. Upload every file in this repository, preserving `src/`, `test/`, and `.github/workflows/`.
3. Go to **Settings → Pages**. Under Build and deployment, select **Deploy from a branch**, then `main` and `/ (root)`.
4. Visit the GitHub Pages URL once deployment succeeds.

The `index.html` entry point is served directly. For a local or Codespaces test run, use `node --test` (Node.js 20+). This project is dependency-free.

Share a reproducible experiment by appending URL parameters, for example `?scenario=drought&seed=42&steps=600&autorun=1` to the deployed Pages URL.

## What it demonstrates

| Area | Implementation |
|---|---|
| Data structures | Price-time-priority order matching, partially filled orders, cancellations, market and limit order semantics |
| Simulation | Discrete events, seeded pseudorandom order flow, stochastic fundamental value, four market regimes |
| Quantitative analysis | Bid–ask spread, book imbalance, realized tick volatility, volume, aggressive-order implementation shortfall |
| Streaming inference | Rolling standardized spread and return features, online anomaly flags, auditable reasons |
| Experiment design | Common initial seeds, paired differences, Monte Carlo summary, seeded paired bootstrap intervals |
| Data engineering | Versioned JSON exports, tabular CSV history, deterministic replay from experiment configuration |
| Quality assurance | Dependency-free automated tests; CI on pushes and pull requests |

## Research question

How do modeled changes in exogenous information, passive liquidity, and aggressive order flow affect the resilience of a central limit order book? Can a lightweight detector flag deterioration without access to the true latent scenario?

The model intentionally separates the **latent fundamental value**, the **observable market state**, and the **detector output**. This makes it possible to test an inference mechanism without assuming that observed prices equal fundamental value or giving the detector a scenario label.

## Architecture

```mermaid
flowchart LR
  A[Experiment config and seed] --> B[Stochastic order-flow agents]
  A --> C[Scenario parameter schedule]
  C --> B
  B --> D[Price-time matching engine]
  D --> E[Market-state snapshots]
  E --> F[Online anomaly detector]
  E --> G[Metrics and research UI]
  F --> G
  E --> H[JSON and CSV export]
  A --> I[Paired experiment runner]
  I --> G
```

### Exchange matching

Orders execute against the best opposite-side price, breaking ties by the sequence in which resting orders entered the book. A market order consumes available liquidity and cancels any unfilled remainder; a limit order can rest its remainder at its specified price. Executions occur at the resting order's price. Unit tests cover these semantics.

Prices are represented as integer ticks (one tick is one cent in the demonstration). The mid-price is `(best bid + best ask) / 2`, and the spread is measured in ticks. Top-five-level imbalance is `(bid depth - ask depth) / (bid depth + ask depth)`.

### Agent and regime model

The stochastic simulation includes two market makers refreshing a five-level quote ladder, and value, momentum, and noise agents submitting aggressive or passive orders. Passive orders expire. Fundamental value follows Gaussian innovations with scenario-dependent variance. The stress window changes different model parameters depending on the regime:

| Regime | Model change |
|---|---|
| Calm | Reference volatility and displayed depth |
| Price shock | One negative information impulse, elevated variance, directional order pressure |
| Liquidity drought | Sharply reduced displayed maker quote size and elevated aggressive order rate |
| Volatility burst | Increased innovation variance, thinner depth, directional pressure |

### Online detection

After a 25-tick warmup, the detector computes standardized changes in spread and absolute tick returns relative to the **previous** rolling window, using numerical floors for feature standard deviations. It combines these with scaled absolute imbalance. The maximum feature score becomes the anomaly score; flags are raised at 3.5. This is a transparent heuristic, not a calibrated probability or classifier.

### Counterfactual comparison

Each trial runs a calm baseline alongside the selected scenario using identical starting seeds. For metric `m`, define paired differences `d_i = m(stress_i) - m(calm_i)`. The reported effect is the mean paired difference. To estimate an approximate 95% interval, the runner resamples the observed paired differences with replacement 1,000 times using a separate deterministic seed, computes each resampled mean, and returns the 2.5th and 97.5th percentiles. As scenarios diverge, their pseudorandom paths may diverge as well; shared initial seeds improve reproducibility, not perfect random-number coupling. Intervals describe Monte Carlo variability under the synthetic model, not actual market uncertainty.

## Repository structure

```text
.
├── index.html              # Browser application shell
├── styles.css              # Responsive research terminal
├── src/
│   ├── core.js             # Engine, agents, detection, statistics
│   └── app.js              # Presentation, controls, charts, export
├── test/
│   ├── core.test.js        # Automated behavior and invariant tests
│   └── ui.test.js          # Browser-controller smoke test with a DOM stub
├── docs/
│   └── RESULTS.md          # Reference experiment and interpretation
├── scripts/
│   ├── benchmark.js        # Reproducible command-line benchmark
│   └── build-standalone.js # Builds one paste-ready HTML file
├── .github/workflows/
│   └── test.yml             # Continuous integration
├── package.json
└── README.md
```

## Tests and benchmark

```bash
node --test
node scripts/benchmark.js
```

The benchmark runs all regimes against a calm baseline and prints a structured comparison. It is intentionally synthetic. The same seed and configuration reproduce the same history, trades, and results on the same JavaScript runtime.

See [the reference experiment](docs/RESULTS.md) for benchmark outputs and an interpretation of the detector's shortcomings.

## Limitations and next research steps

- This is a simplified exchange—not a production matching engine, and not an execution model fitted to observed market data.
- The exchange uses sorted arrays rather than a specialized high-throughput price-level index. Complexity is suitable for small educational experiments, not operational electronic trading.
- The market lacks latency, fees, partial information among agents, queue cancellations based on live market conditions, heterogeneous participant inventory constraints, and empirical calibration.
- The anomaly thresholds are heuristic; false-positive and false-negative rates require an explicitly designed validation experiment. Synthetic stress events are not ground-truth anomaly labels for each tick.
- The paired intervals use a percentile bootstrap on a small number of synthetic runs. Small samples, heavy tails, and dependence should be explored before drawing strong conclusions.
- Potential extensions: implement a price-level heap/tree; calibrate a genuine baseline using properly licensed historical data; add inventory-aware maker behavior; compare a robust EWMA detector to the existing rolling detector; implement deterministic checkpoints and event replay.

**Research disclaimer:** All prices, agents, market behavior, metrics, and experiments are synthetic. This application is for software engineering and quantitative experimentation, not investing, execution, or forecasting.
