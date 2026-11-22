# Cross-instrument replication

Companion to [`docs/backtesting/first2h.md`](first2h.md). Code:
`src/archive_intraday.js`, `studies/replication_study.js`.

## The problem this solves

Every conclusion in this repo is limited by sample size: **44 first-two-hour trades
in three years**, with two trades carrying 94% of the profit. More parameters cannot
fix that. More instruments can.

## The data pipeline

Yahoo serves only **60 rolling days** of 5-minute bars. That window moves, so
snapshotting it daily converts a useless 60-day view into a growing archive.

```bash
node src/archive_intraday.js     # archive 5m + 5y daily for NQ, ES, YM, RTY
```

| Output | Contents |
|---|---|
| `data/intraday/NQF_5m.csv` etc | 5-minute bars: `ts, etDate, etMinutes, open, high, low, close, volume` |
| `data/intraday/NQF_1d.csv` etc | 5 years of daily bars, for the band model |
| `data/intraday/archive_status.json` | bar counts per symbol and run timestamp |

Volume: see `data/intraday/archive_status.json` for the current bar and date counts. They are not repeated here because the archive grows daily.
Run it daily; after six months this is a 12-month multi-instrument intraday dataset
that no free source currently offers.

## The rule under test

Identical to the first-two-hour study, unchanged:

| Element | Value |
|---|---|
| Entry window | 09:30–11:30 ET only |
| Entry | first band touch, filled at the band level |
| Direction | fade — sell upper band, buy lower band |
| Target / stop | `0.8 × H` / `1.0 × H` |
| Time stop | flat at 11:30 ET |
| Cost / size | 2 bp, $10,000, no leverage |

Each symbol's band is fitted on **that symbol's own daily series**, so there is no
cross-series alignment problem — the failure that invalidated two earlier results.

## Results

<!-- RESULTS:BEGIN -->
| Symbol | Sessions | Entries | Win % | Expectancy | Total | t |
|---|---|---|---|---|---|---|
| NQ | 57 | 7 | 28.6 | -$45.43 | -$317.98 | -0.98 |
| ES | 57 | 9 | 44.4 | -$10.12 | -$91.07 | -0.43 |
| YM | 58 | 9 | 55.6 | -$9.01 | -$81.06 | -0.98 |
| RTY | 58 | 4 | 50.0 | -$7.60 | -$30.39 | -0.22 |
| **pooled** | 230 | **29** | - | **-$17.95** | -$520.50 | **-1.28** |

Sign agreement: **0 of 4 positive**.

Session-dates excluded as contract splices: **22**.
<!-- RESULTS:END -->

## Verdict

**29 trades is not a replication study.** It is a pipeline smoke test. A pooled
t-statistic of -1.28 tells you nothing except that the machinery works end to end,
and the sign is negative now that the contract splices are removed.

What the run *does* establish:

1. The archive is idempotent and reproducible.
2. The band model transfers across all four symbols without adjustment.
3. The rule executes identically on every instrument.
4. Roughly **10% of sessions produce an entry** in the first two hours, consistent
   with the 13% observed on the three-year NQ sample.

What it does not establish: anything about profitability.

## Error log

| Error | Symptom | Cause |
|---|---|---|
| Window used minutes-of-day | **100% win rate on all four symbols, t = 17.33** | `etMinutes` is 0–1439; the window constants are elapsed-since-18:00. It was trading 15:30–17:30 ET, not 09:30–11:30 |

The tell was the same as every other time: a number that is simply too good. A 100%
win rate across 30 trades does not exist.

## Next step

Leave the archiver running daily. Re-run this study monthly. A defensible
replication needs roughly **200–400 entries**, which at ~10% of sessions across four
instruments is about **1,000 sessions**, or one year of accumulation.
