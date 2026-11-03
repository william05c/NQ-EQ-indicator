# Paper trading (option C) — autonomous, no GUI

The indicator is not connected to TradingView. `src/paper_trader.js` reads live NQ
prices from a public endpoint, applies **one pre-registered rule**, and records
simulated fills. It cannot place, modify or read trades in anyone's broker account.

## Why it is built this way

Every run **replays the session from the 18:00 ET open** using the 5-minute bars the
feed already holds. That makes it idempotent: running it once a minute, or once after
the close, produces the same trade list. The script does not need to be alive at the
instant the band is touched — which is exactly what makes real-time pollers fragile.

The poller is an audit trail, not a requirement.

## The rule — fixed, and not adjustable between runs

| Element | Value |
|---|---|
| Instrument | CME NQ front-month, via Yahoo `NQ=F` |
| Entry window | 09:30–11:30 ET only |
| Entry trigger | first touch of the daily band inside the window |
| Entry price | the band level; bar open if the session gapped through it |
| Direction | **fade** — sell the upper band, buy the lower band |
| Target | `0.8 × H`, `H = (upper band − lower band) / 2` |
| Stop | `1.0 × H` against |
| Same-bar rule | stop assumed first |
| Time stop | flat at the 11:30 ET bar |
| Cost | 2 bp round trip |
| Size | $10,000 notional, no leverage, no compounding |

## Data and its limits

| | |
|---|---|
| Source | `query1.finance.yahoo.com` chart API, `NQ=F` |
| Daily history | 5 years, 1,260 bars — used to fit the band walk-forward |
| Intraday | 5-minute bars, last 5 days |
| Delay | the 5-minute feed lags roughly 10 minutes; the trader reports the bar time, not the wall clock |
| Alignment | the band model is fitted on **Yahoo's own** daily series, so it is self-consistent. It is **not** numerically identical to the Pine script, which uses a back-adjusted series. That is deliberate: mixing the two is the error that invalidated two earlier results. |

## Files

| Path | Contents |
|---|---|
| `paper/trades.csv` | one line per closed trade: session, side, entry/exit time and price, reason, P&L |
| `paper/snapshots.log` | every poll with the full readout — the audit trail |
| `paper/last_readout.json` | machine-readable state of the most recent poll |

## Commands

```bash
node src/paper_trader.js     # update the current session, append any new fills
node src/paper_report.js     # win rate, expectancy, t-stat, drawdown, bootstrap CI
```

## Honest expectation

- One session produces **at most one or two** trades, usually zero. The band is
  touched on about **13% of sessions**.
- The backtest over three years produced **44 trades** in this window, with a 95%
  confidence interval on expectancy that **included zero**, and **two trades carrying
  94% of the profit**.
- Therefore: this log is an **audit trail, not evidence**. If it shows +$50 after ten
  trades, that is noise. It cannot confirm or refute the strategy until it holds
  hundreds of observations, which is months of running.

The value of running it is procedural: it proves whether the rule is executable as
specified, and it builds a timestamped record that a real backtest could be checked
against.
