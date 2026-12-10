"""
Validation tests for growth_rate.py.

Run:   python test_growth_rate.py        (works without pytest)
  or   python -m pytest test_growth_rate.py   (if pytest is installed)

Simulated curves: lag -> exponential with a KNOWN doubling time -> linear phase,
plus plate background, small well-to-well background differences and reader noise.
The script must recover the known doubling time.
"""

import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from openpyxl import Workbook

import growth_rate as gr

HERE = Path(__file__).parent
REAL_FILE = HERE / "Daniel-OD600-timecourse (Modified)_20261209_113300.xlsx"

BACKGROUND = 0.127        # plate + medium OD, like the real 24-well plate
NOISE_SD = 0.0006         # reader noise per reading, measured in the real file (A1-D6: 0.0005-0.001)
OFFSET_SD = 0.001         # well-to-well background differences the blank cannot remove
TOL_MEAN = 0.05           # mean doubling time over all wells/seeds within 5 % of truth
TOL_WELL = 0.10           # every single well within 10 % of truth


def cell_od(t, td, lag=3.0, od0=0.01, od_switch=0.6, linear_rate=0.04):
    """Lag (flat) -> exponential (doubling time td) -> linear growth after od_switch."""
    mu = np.log(2) / td
    t_switch = lag + np.log(od_switch / od0) / mu
    od = np.where(t < lag, od0, od0 * np.exp(mu * (t - lag)))
    return np.where(t > t_switch, od_switch + linear_rate * (t - t_switch), od)


def simulate_plate(tds, n_blanks=3, noise_sd=NOISE_SD, offset_sd=OFFSET_SD, hours=20,
                   seed=1):
    """DataFrame in the same layout load_tecan() returns.
    tds: {well: doubling time or None (= no growth)}; blank wells are D4, D5, D6..."""
    rng = np.random.default_rng(seed)
    t = np.arange(0, hours * 3600 + 1, 300) / 3600.0
    df = pd.DataFrame({"time_h": t, "temp_C": 30.0})
    for w, td in tds.items():
        cells = cell_od(t, td) if td else np.full_like(t, 0.0)
        df[w] = (BACKGROUND + rng.normal(0, offset_sd) + cells
                 + rng.normal(0, noise_sd, t.size))
    blanks = [f"D{6 - i}" for i in range(n_blanks)][::-1]
    for w in blanks:
        df[w] = BACKGROUND + rng.normal(0, offset_sd) + rng.normal(0, noise_sd, t.size)
    return df, blanks


def write_fake_tecan(path, df, n_meta_rows=30, over_cell=None):
    """Write df as a Tecan-like sheet: metadata, 'Cycle Nr.' header, data, footer."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Result sheet"
    for i in range(n_meta_rows):
        ws.append([f"metadata line {i}", None, None, None, "something"])
    wells = gr.well_columns(df)
    ws.append(["OD600"])
    ws.append(["Cycle Nr.", "Time [s]", "Temp. [°C]"] + wells)
    for i, row in df.iterrows():
        vals = [float(row[w]) for w in wells]
        if over_cell and over_cell[0] == i:
            vals[wells.index(over_cell[1])] = "OVER"
        ws.append([i + 1, row["time_h"] * 3600, row["temp_C"]] + vals)
    ws.append([])
    ws.append(["End Time", None, None, None, "2026-12-09 11:32:17"])
    wb.save(path)


CFG = dict(gr.CONFIG, exclude_wells=[])


# ------------------------------------------------------------------------------------
def test_loader_finds_header_and_cleans_data():
    df, _ = simulate_plate({"A1": 1.3, "A2": 2.0})
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "fake.xlsx"
        write_fake_tecan(p, df, n_meta_rows=17, over_cell=(100, "A2"))  # not 49 rows
        loaded = gr.load_tecan(p)
    assert len(loaded) == len(df), "footer rows must be dropped"
    assert np.isclose(loaded["time_h"].iloc[-1], 20.0), "time must be in hours"
    assert np.isnan(loaded.loc[100, "A2"]), "'OVER' must become missing"
    assert np.allclose(loaded["A1"], df["A1"])
    print("loader OK")


def _recovery(truth, cfg, seeds=range(1, 11)):
    rel_err, flags = [], []
    for seed in seeds:
        df, blanks = simulate_plate(truth, n_blanks=3, seed=seed)
        corr, bg = gr.background_correct(df, blanks)
        assert bg["mode"] == "blank wells" and np.isfinite(bg["sd_between_wells"])
        res = gr.fit_all(corr, bg, cfg)
        for w, td in truth.items():
            got = res[w]["doubling time (h)"]
            assert abs(got - td) / td < TOL_WELL, f"seed {seed} {w}: true {td} h, got {got:.3f} h"
            rel_err.append((got - td) / td)
            flags += res[w]["flags"]
    mean_err = float(np.mean(rel_err))
    assert abs(mean_err) < TOL_MEAN, f"mean error {mean_err:+.1%}"
    return mean_err, max(map(abs, rel_err)), flags


def test_recovers_known_doubling_time_with_triplicate_blanks():
    """Default 1 h window, doubling times in the expected yeast range."""
    mean_err, worst, flags = _recovery({"A1": 1.0, "A2": 1.3, "A3": 1.3, "A4": 1.6}, CFG)
    assert not flags, flags
    print(f"known doubling times 1.0-1.6 h recovered (1 h window, triplicate blanks, "
          f"10 noise seeds): mean error {mean_err:+.1%}, worst well {worst:.1%}")


def test_slow_growers_need_longer_window():
    """Td 2-4.5 h: a 1 h window covers < 0.5 doublings (flagged); 2 h window recovers."""
    df, blanks = simulate_plate({"A1": 3.0})
    corr, bg = gr.background_correct(df, blanks)
    res = gr.fit_all(corr, bg, CFG)
    assert any("doublings" in f for f in res["A1"]["flags"]), "short window must be flagged"
    mean_err, worst, _ = _recovery({"A1": 2.0, "A2": 3.0, "A3": 4.5},
                                   dict(CFG, window_points=24))
    print(f"slow growers (2-4.5 h): 1 h window flagged; 2 h window: mean error "
          f"{mean_err:+.1%}, worst well {worst:.1%}")


def test_single_blank_and_constant_background():
    truth = {"A1": 1.3, "B2": 1.6}
    df, blanks = simulate_plate(truth, n_blanks=1)
    corr, bg = gr.background_correct(df, blanks)
    assert np.isnan(bg["sd_between_wells"]) and np.isfinite(bg["sd_over_time"])
    assert any("one blank" in w for w in bg["warnings"])
    res = gr.fit_all(corr, bg, CFG)
    for w, td in truth.items():
        assert abs(res[w]["doubling time (h)"] - td) / td < TOL_WELL

    corr, bg = gr.background_correct(df.drop(columns=blanks), background_constant=BACKGROUND)
    res = gr.fit_all(corr, bg, CFG)
    for w, td in truth.items():
        assert abs(res[w]["doubling time (h)"] - td) / td < TOL_WELL
    print("single blank and constant background OK")


def test_no_background_overestimates_and_flags():
    truth = {"A1": 1.3}
    df, blanks = simulate_plate(truth)
    corr, bg = gr.background_correct(df.drop(columns=blanks))
    res = gr.fit_all(corr, bg, CFG)
    td = res["A1"]["doubling time (h)"]
    assert td > 1.3 * 1.2, f"expected a clear overestimate without background, got {td:.2f}"
    assert any("no background" in f for f in res["A1"]["flags"])
    print(f"no background: true 1.30 h -> {td:.2f} h (biased, flagged) OK")


def test_no_growth_gives_no_fit_not_error():
    df, blanks = simulate_plate({"A1": None, "A2": 1.3})
    corr, bg = gr.background_correct(df, blanks)
    res = gr.fit_all(corr, bg, CFG)
    assert np.isnan(res["A1"]["doubling time (h)"])
    assert res["A1"]["flags"][0].startswith("no fit")
    print("non-growing well -> 'no fit' OK")


def test_out_of_range_flag():
    df, blanks = simulate_plate({"A1": 0.6})
    corr, bg = gr.background_correct(df, blanks)
    res = gr.fit_all(corr, bg, CFG)
    assert any("outside" in f for f in res["A1"]["flags"])
    print("implausible doubling time flagged OK")


def test_end_to_end_with_sample_map():
    truth = {"A1": 1.2, "A2": 1.25, "A3": 1.3, "B1": 2.0, "B2": 2.1, "B3": None}
    df, blanks = simulate_plate(truth, n_blanks=2)
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        write_fake_tecan(d / "plate.xlsx", df)
        pd.DataFrame({"well": ["A1", "A2", "A3", "B1", "B2", "B3"],
                      "group": ["WT"] * 3 + ["mutant"] * 3}).to_csv(d / "map.csv", index=False)
        cfg = gr.parse_args([str(d / "plate.xlsx"), "--blank-wells", *blanks,
                             "--sample-map", str(d / "map.csv"), "--outdir", str(d / "out")])
        out = gr.run(cfg)
        for f in ("plate_results.xlsx", "plate_results.csv", "plate_plots.pdf"):
            assert (d / "out" / f).stat().st_size > 0, f
        s = out["summary"].set_index("group")
        # replicates averaged AFTER fitting
        wt = out["table"].set_index("well").loc[["A1", "A2", "A3"], "doubling time (h)"]
        assert np.isclose(s.loc["WT", "doubling time mean (h)"], wt.mean())
        assert s.loc["mutant", "n wells"] == 3 and s.loc["mutant", "n fitted"] == 2
    print("end-to-end run with sample map OK")


def test_real_file_if_present():
    if not REAL_FILE.exists():
        print("real file not found - skipped")
        return
    raw = gr.load_tecan(REAL_FILE)
    corr, bg = gr.background_correct(raw, ["B6"])
    res = gr.fit_all(corr, bg, CFG)
    tds = np.array([r["doubling time (h)"] for r in res.values()])
    med = np.nanmedian(tds)
    assert 1.2 <= med <= 1.4, f"median doubling time {med:.2f} h"
    print(f"real file: median doubling time {med:.2f} h "
          f"(range {np.nanmin(tds):.2f}-{np.nanmax(tds):.2f} h) OK")


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    failed = 0
    for t in tests:
        try:
            t()
        except Exception as e:
            failed += 1
            print(f"FAIL {t.__name__}: {e!r}")
    print(f"\n{len(tests) - failed}/{len(tests)} tests passed")
    sys.exit(1 if failed else 0)
