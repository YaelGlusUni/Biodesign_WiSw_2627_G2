"""
Exponential-phase doubling time from a Tecan Spark OD600 kinetic export (.xlsx).

Usage (from a terminal in this folder):
    python growth_rate.py                                  # uses the CONFIG below
    python growth_rate.py my_export.xlsx                   # another file
    python growth_rate.py my_export.xlsx --blank-wells B6 C6 D6   # triplicate blanks
    python growth_rate.py my_export.xlsx --background-constant 0.127
    python growth_rate.py my_export.xlsx --no-blank        # no background correction (biased!)
    python growth_rate.py my_export.xlsx --sample-map sample_map.csv
    python growth_rate.py --help                           # all options

Background correction, three modes (chosen automatically from the settings):
    1. "blank wells"  - BLANK_WELLS is not empty. Blank = mean of those wells at each
                        time point, subtracted from every other well. Any number of
                        blank wells (1, duplicates, triplicates, ...).
    2. "constant"     - BACKGROUND_CONSTANT is set. That value is subtracted everywhere.
                        Use it when the plate has no blank well but you know the
                        background (e.g. from an earlier plate with medium only).
    3. "none"         - neither is set. Raw OD is fitted. A constant background offset
                        flattens ln(OD), so doubling times come out TOO LONG; every well
                        is flagged. For the 2026-12-08 plate: ~1.85 h instead of ~1.29 h.
The blank is only ever subtracted, never divided by.

Outputs (in OUTPUT_DIR, default "<input name>_growth_results" next to the input file):
    <name>_results.xlsx   sheets: results, group summary (if sample map), blank, parameters
    <name>_results.csv    the per-well results table
    <name>_plots.pdf      blank wells over time, overview, one ln(OD) plot per well
"""

from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

# =====================================================================================
# CONFIG - edit here, or override any value with a command-line option (see --help)
# =====================================================================================
CONFIG = {
    # Input
    "input_file": "Daniel-OD600-timecourse (Modified)_20261209_113300.xlsx",
    "sheet_name": "Result sheet",

    # Background correction
    "blank_wells": ["B6"],          # e.g. ["B6"], ["B6", "C6"], ["B6", "C6", "D6"]; [] = none
    "background_constant": None,    # e.g. 0.127; only used when blank_wells is empty

    # Wells to leave out of the fit entirely (besides the blanks), e.g. ["C2"]
    "exclude_wells": [],

    # Point filtering (on blank-corrected OD)
    "min_od": 0.05,                 # lower OD limit (raised to 3 x blank SD if that is higher)
    "max_od": 0.8,                  # upper OD limit (linear range of the reader)

    # Sliding-window fit
    "window_points": 12,            # points per window (12 x 5 min = 1 h)
    "min_r2": 0.98,                 # windows below this R^2 are discarded
    "gap_factor": 1.5,              # reject windows spanning > gap_factor x expected duration
                                    # (i.e. windows that jump over removed points)

    # Plausibility flags
    "td_min": 0.8,                  # h
    "td_max": 5.0,                  # h
    "max_vs_top5_tolerance": 0.10,  # flag if max-slope mu is >10% above median of top-5 windows
    "min_window_doublings": 0.5,    # flag if the window covers fewer doublings than this:
                                    # max-slope then picks up noise and runs fast (slow
                                    # growers: use a longer window, e.g. --window 24)

    # Optional sample map (CSV or .xlsx with columns: well, group). None = no group summary.
    "sample_map": None,
    "sample_map_sheet": 0,          # sheet name/index if the sample map is an .xlsx

    # Output folder. None = "<input name>_growth_results" next to the input file
    "output_dir": None,
}
# =====================================================================================

WELL_RE = re.compile(r"^([A-P])0*([1-9][0-9]?)$")
LN2 = np.log(2.0)


def normalize_well(name) -> str | None:
    """'a01' -> 'A1'. Returns None if it is not a well name."""
    m = WELL_RE.match(str(name).strip().upper())
    return f"{m.group(1)}{m.group(2)}" if m else None


# -------------------------------------------------------------------------------------
# 1. Loading
# -------------------------------------------------------------------------------------
def load_tecan(path: str | Path, sheet_name="Result sheet") -> pd.DataFrame:
    """Read a Tecan Spark kinetic export.

    Returns a DataFrame with columns 'time_h', 'temp_C' (if present) and one column per
    well (float, non-numeric entries such as 'OVER' -> NaN). The header row is located by
    searching for the 'Cycle Nr.' cell, so the metadata block may have any length.
    """
    raw = pd.read_excel(path, sheet_name=sheet_name, header=None, dtype=object)

    hits = [(r, c) for r in range(raw.shape[0]) for c in range(raw.shape[1])
            if isinstance(raw.iat[r, c], str) and raw.iat[r, c].strip() == "Cycle Nr."]
    if not hits:
        raise ValueError(f"No 'Cycle Nr.' cell found in sheet '{sheet_name}' of {path}. "
                         "Is this a Tecan kinetic export with wells as columns?")
    hr, hc = hits[0]

    header = [str(v).strip() if pd.notna(v) else "" for v in raw.iloc[hr, hc:]]
    block = raw.iloc[hr + 1:, hc:].copy()
    block.columns = header

    time_col = next((h for h in header if h.startswith("Time")), None)
    if time_col is None:
        raise ValueError("No 'Time [s]' column next to 'Cycle Nr.'")
    temp_col = next((h for h in header if h.startswith("Temp")), None)

    # Keep the contiguous block of rows with a numeric time, stopping at the first row
    # without one (footer such as 'End Time', or a second table further down the sheet).
    t_num = pd.to_numeric(block[time_col], errors="coerce")
    stop = int(np.argmax(t_num.isna().to_numpy())) if t_num.isna().any() else len(t_num)
    block = block.iloc[:stop]
    if block.empty:
        raise ValueError("Header found but no numeric data rows below it.")

    out = pd.DataFrame({"time_h": pd.to_numeric(block[time_col]).astype(float) / 3600.0})
    if temp_col:
        out["temp_C"] = pd.to_numeric(block[temp_col], errors="coerce")
    for h in header:
        w = normalize_well(h)
        if w:
            out[w] = pd.to_numeric(block[h], errors="coerce")   # 'OVER' etc. -> NaN
    out = out.reset_index(drop=True)

    n_bad = int(out[well_columns(out)].isna().sum().sum())
    if n_bad:
        print(f"  note: {n_bad} non-numeric/empty well readings treated as missing")
    return out


def well_columns(df: pd.DataFrame) -> list[str]:
    return [c for c in df.columns if normalize_well(c) == c]


def load_sample_map(path, sheet=0) -> dict[str, str]:
    """CSV/xlsx with a 'well' column and a 'group' column (else the second column).
    Rows with an empty group are ignored."""
    path = Path(path)
    sm = pd.read_excel(path, sheet_name=sheet) if path.suffix.lower() in (".xlsx", ".xls") \
        else pd.read_csv(path)
    cols = {c.lower().strip(): c for c in sm.columns}
    if "well" not in cols:
        raise ValueError(f"Sample map {path} needs a 'well' column")
    wcol = cols["well"]
    gcol = cols.get("group") or next(c for c in sm.columns if c != wcol)
    mapping = {}
    for w, g in zip(sm[wcol], sm[gcol]):
        wn = normalize_well(w)
        if wn and pd.notna(g) and str(g).strip():
            mapping[wn] = str(g).strip()
    return mapping


# -------------------------------------------------------------------------------------
# 2. Background / blank correction
# -------------------------------------------------------------------------------------
def background_correct(df: pd.DataFrame, blank_wells=(), background_constant=None):
    """Subtract the background. Returns (corrected_df, info dict).

    info: mode, blank wells, blank mean per time point, SD estimates and the
    detection limit (3 x SD) when it can be estimated.
    """
    blank_wells = [normalize_well(w) or w for w in (blank_wells or [])]
    wells = well_columns(df)
    corr = df.copy()
    info = {"mode": "none", "blank_wells": blank_wells, "background_constant": None,
            "blank_mean_series": None, "blank_mean": np.nan,
            "sd_between_wells": np.nan, "sd_over_time": np.nan, "sd_used": np.nan,
            "sd_basis": "", "detection_limit_3sd": np.nan, "blank_drift": np.nan,
            "warnings": []}

    if blank_wells and background_constant is not None:
        raise ValueError("Give either blank wells or a background constant, not both.")

    if blank_wells:
        missing = [w for w in blank_wells if w not in wells]
        if missing:
            raise ValueError(f"Blank well(s) {missing} not in the data. Wells present: "
                             f"{', '.join(wells)}")
        B = df[blank_wells]
        blank = B.mean(axis=1, skipna=True)
        if blank.isna().any():
            raise ValueError("Blank is missing (all blank wells non-numeric) at some time "
                             "points; cannot correct those.")
        corr[wells] = df[wells].sub(blank, axis=0)
        info.update(mode="blank wells", blank_mean_series=blank,
                    blank_mean=float(blank.mean()),
                    blank_drift=float(blank.max() - blank.min()))
        # Noise over time of the blank mean (detrended, so slow drift is not counted)
        t = df["time_h"].to_numpy()
        resid = blank.to_numpy() - np.polyval(np.polyfit(t, blank.to_numpy(), 1), t)
        info["sd_over_time"] = float(np.std(resid, ddof=1))
        if len(blank_wells) >= 2:
            # Pooled SD between blank wells (well-to-well optical differences)
            info["sd_between_wells"] = float(np.sqrt(np.nanmean(B.var(axis=1, ddof=1))))
            info["sd_used"] = max(info["sd_between_wells"], info["sd_over_time"])
            info["sd_basis"] = (f"SD between {len(blank_wells)} blank wells "
                                "(pooled over time)")
        else:
            info["sd_used"] = info["sd_over_time"]
            info["sd_basis"] = ("SD over time of a single blank well: instrument noise only, "
                                "does not include well-to-well differences (use >=2 blanks)")
            info["warnings"].append("Only one blank well: 3xSD reflects reader noise only and "
                                    "underestimates the real detection limit.")
        info["detection_limit_3sd"] = 3 * info["sd_used"]
        if info["blank_drift"] > 0.02:
            info["warnings"].append(f"Blank OD changes by {info['blank_drift']:.3f} over the "
                                    "run - check blank wells for contamination/condensation.")

    elif background_constant is not None:
        corr[wells] = df[wells] - float(background_constant)
        info.update(mode="constant", background_constant=float(background_constant),
                    blank_mean=float(background_constant),
                    sd_basis="not available (no blank wells)")
        info["warnings"].append("Constant background: no blank SD, so no 3xSD detection "
                                "limit; only min_od is used as the lower cutoff.")
    else:
        info["sd_basis"] = "not available (no blank wells)"
        info["warnings"].append(
            "NO background correction. Raw OD includes plate/medium background (~0.13 on "
            "a 24-well plate), which flattens ln(OD): doubling times are overestimated and "
            "min_od filters nothing. Set blank wells or a background constant.")
    return corr, info


# -------------------------------------------------------------------------------------
# 3. Sliding-window fit
# -------------------------------------------------------------------------------------
def _linfit(x, y):
    """Least-squares slope, intercept, R^2."""
    xm, ym = x.mean(), y.mean()
    sxx = ((x - xm) ** 2).sum()
    sxy = ((x - xm) * (y - ym)).sum()
    slope = sxy / sxx
    intercept = ym - slope * xm
    ss_res = ((y - (intercept + slope * x)) ** 2).sum()
    ss_tot = ((y - ym) ** 2).sum()
    r2 = 1 - ss_res / ss_tot if ss_tot > 0 else 0.0
    return slope, intercept, r2


def fit_well(t, od, *, lower, upper, window_points=12, min_r2=0.98, gap_factor=1.5,
             dt=None, td_min=0.8, td_max=5.0, max_vs_top5_tolerance=0.10,
             min_window_doublings=0.5):
    """Max-slope sliding-window fit of ln(od) vs t for one well.

    t (h) and od (background-corrected) are arrays. Returns a dict (always; 'no fit'
    is reported in 'flags' instead of raising).
    """
    t = np.asarray(t, float)
    od = np.asarray(od, float)
    if dt is None:
        dt = float(np.median(np.diff(t)))
    valid = np.isfinite(od) & (od > lower) & (od < upper)
    tv, yv = t[valid], np.log(od[valid])
    N = window_points
    res = {"μ (1/h)": np.nan, "doubling time (h)": np.nan,
           "window start (h)": np.nan, "window end (h)": np.nan,
           "OD at window start": np.nan, "OD at window end": np.nan,
           "R²": np.nan, "n points in window": 0, "doublings in window": np.nan,
           "n valid points": int(valid.sum()),
           "n windows passing": 0, "μ top-5 median (1/h)": np.nan,
           "flags": [], "_intercept": np.nan, "_window_t": None}

    passing = []   # (slope, intercept, r2, i)
    max_span = (N - 1) * dt * gap_factor
    for i in range(len(tv) - N + 1):
        x, y = tv[i:i + N], yv[i:i + N]
        if x[-1] - x[0] > max_span:
            continue
        slope, intercept, r2 = _linfit(x, y)
        if r2 >= min_r2 and slope > 0:
            passing.append((slope, intercept, r2, i))

    res["n windows passing"] = len(passing)
    if not passing:
        reason = (f"only {valid.sum()} valid points" if valid.sum() < N
                  else f"no window with R² ≥ {min_r2}")
        res["flags"].append(f"no fit ({reason})")
        return res

    slope, intercept, r2, i = max(passing, key=lambda p: p[0])
    top5 = sorted((p[0] for p in passing), reverse=True)[:5]
    x = tv[i:i + N]
    res.update({"μ (1/h)": slope, "doubling time (h)": LN2 / slope,
                "window start (h)": x[0], "window end (h)": x[-1],
                "OD at window start": float(np.exp(yv[i])),
                "OD at window end": float(np.exp(yv[i + N - 1])),
                "R²": r2, "n points in window": N,
                "doublings in window": (x[-1] - x[0]) * slope / LN2,
                "μ top-5 median (1/h)": float(np.median(top5)),
                "_intercept": intercept, "_window_t": x})
    td = LN2 / slope
    if not (td_min <= td <= td_max):
        res["flags"].append(f"doubling time outside {td_min}–{td_max} h")
    if res["doublings in window"] < min_window_doublings:
        res["flags"].append(f"window covers only {res['doublings in window']:.2f} doublings: "
                            "likely too fast, try a longer --window")
    if len(passing) >= 5 and slope > (1 + max_vs_top5_tolerance) * np.median(top5):
        res["flags"].append(f"max slope >{max_vs_top5_tolerance:.0%} above top-5 median "
                            "(noisy)")
    return res


def fit_all(corr: pd.DataFrame, bg: dict, cfg: dict, wells=None) -> dict[str, dict]:
    """Fit every non-blank, non-excluded well. Returns {well: result dict}."""
    if wells is None:
        skip = set(bg["blank_wells"]) | {normalize_well(w) for w in cfg["exclude_wells"]}
        wells = [w for w in well_columns(corr) if w not in skip]
    lower = cfg["min_od"]
    if np.isfinite(bg["detection_limit_3sd"]):
        lower = max(lower, bg["detection_limit_3sd"])
    t = corr["time_h"].to_numpy()
    dt = float(np.median(np.diff(t)))
    results = {}
    for w in wells:
        r = fit_well(t, corr[w].to_numpy(), lower=lower, upper=cfg["max_od"],
                     window_points=cfg["window_points"], min_r2=cfg["min_r2"],
                     gap_factor=cfg["gap_factor"], dt=dt, td_min=cfg["td_min"],
                     td_max=cfg["td_max"],
                     max_vs_top5_tolerance=cfg["max_vs_top5_tolerance"],
                     min_window_doublings=cfg["min_window_doublings"])
        if bg["mode"] == "none":
            r["flags"].append("no background correction: doubling time overestimated")
        results[w] = r
    return results


def results_table(results: dict, sample_map: dict | None = None) -> pd.DataFrame:
    rows = []
    for w, r in results.items():
        row = {"well": w}
        if sample_map is not None:
            row["group"] = sample_map.get(w, "")
        row.update({k: v for k, v in r.items() if not k.startswith("_") and k != "flags"})
        row["flags"] = "; ".join(r["flags"])
        rows.append(row)
    return pd.DataFrame(rows)


def group_summary(table: pd.DataFrame) -> pd.DataFrame:
    """Mean ± SD per group of the per-well fits (replicates averaged AFTER fitting).
    Wells without a fit are left out but counted."""
    rows = []
    for g, sub in table[table["group"] != ""].groupby("group", sort=False):
        fitted = sub[sub["μ (1/h)"].notna()]
        td, mu = fitted["doubling time (h)"], fitted["μ (1/h)"]
        rows.append({
            "group": g,
            "wells": ", ".join(sub["well"]),
            "n wells": len(sub),
            "n fitted": len(fitted),
            "doubling time mean (h)": td.mean(),
            "doubling time SD (h)": td.std(ddof=1) if len(td) > 1 else np.nan,
            "doubling time CV (%)": 100 * td.std(ddof=1) / td.mean() if len(td) > 1 else np.nan,
            "μ mean (1/h)": mu.mean(),
            "μ SD (1/h)": mu.std(ddof=1) if len(mu) > 1 else np.nan,
            "n flagged": int((fitted["flags"] != "").sum()),
        })
    return pd.DataFrame(rows)


# -------------------------------------------------------------------------------------
# 4. Plotting
# -------------------------------------------------------------------------------------
def make_pdf(pdf_path, raw: pd.DataFrame, corr: pd.DataFrame, bg: dict, results: dict,
             cfg: dict, lower: float):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.backends.backend_pdf import PdfPages

    t = raw["time_h"].to_numpy()
    with PdfPages(pdf_path) as pdf:
        # --- Page 1: blank wells over time ---------------------------------------------
        fig, ax = plt.subplots(figsize=(8.27, 5.8))
        if bg["mode"] == "blank wells":
            for w in bg["blank_wells"]:
                ax.plot(t, raw[w], ".", ms=3, label=w)
            ax.plot(t, bg["blank_mean_series"], "k-", lw=1.5, label="blank mean (subtracted)")
            txt = (f"mean = {bg['blank_mean']:.4f}   drift (max−min) = {bg['blank_drift']:.4f}\n"
                   f"SD used = {bg['sd_used']:.5f}  →  3×SD detection limit = "
                   f"{bg['detection_limit_3sd']:.4f}\n{bg['sd_basis']}")
            ax.set_title("Blank wells over time (raw OD600)")
            ax.legend(fontsize=8)
            ax.set_ylabel("raw OD600")
        else:
            for w in well_columns(raw):
                ax.plot(t, raw[w], "-", lw=0.6, color="0.6")
            ax.set_title("No blank wells - raw OD600 of all wells")
            ax.set_ylabel("raw OD600")
            txt = (f"background mode: {bg['mode']}"
                   + (f" ({bg['background_constant']})" if bg["mode"] == "constant" else ""))
        ax.set_xlabel("time (h)")
        ax.text(0.02, 0.97, txt, transform=ax.transAxes, va="top", fontsize=8,
                bbox=dict(fc="white", ec="0.7"))
        fig.text(0.01, 0.005, "\n".join(bg["warnings"]), fontsize=7, color="firebrick",
                 va="bottom", wrap=True)
        fig.tight_layout(rect=(0, 0.06, 1, 1))
        pdf.savefig(fig)
        plt.close(fig)

        # --- Page 2: overview of corrected OD, all fitted wells -------------------------
        fig, ax = plt.subplots(figsize=(8.27, 5.8))
        for w in results:
            ax.plot(t, corr[w], lw=0.8, label=w)
        ax.axhspan(lower, cfg["max_od"], color="tab:green", alpha=0.07,
                   label="OD range used for fitting")
        ax.set_yscale("log")
        ax.set_xlabel("time (h)")
        ax.set_ylabel("background-corrected OD600 (log scale)")
        ax.set_title(f"All wells (background: {bg['mode']})")
        ax.legend(fontsize=6, ncol=4)
        fig.tight_layout()
        pdf.savefig(fig)
        plt.close(fig)

        # --- One page per well -----------------------------------------------------------
        for w, r in results.items():
            fig, ax = plt.subplots(figsize=(8.27, 5.8))
            od = corr[w].to_numpy()
            pos = np.isfinite(od) & (od > 0)
            ax.plot(t[pos], np.log(od[pos]), "o", ms=3, color="0.75",
                    label="all points (ln corrected OD)")
            ax.axhline(np.log(lower), color="0.5", ls=":", lw=1)
            ax.axhline(np.log(cfg["max_od"]), color="0.5", ls=":", lw=1)
            ax.text(t[0], np.log(lower), f" lower OD limit {lower:.3g}", fontsize=7,
                    va="bottom", color="0.4")
            ax.text(t[0], np.log(cfg["max_od"]), f" upper OD limit {cfg['max_od']:.3g}",
                    fontsize=7, va="bottom", color="0.4")
            if np.isfinite(r["μ (1/h)"]):
                xw = r["_window_t"]
                in_win = (t >= xw[0] - 1e-9) & (t <= xw[-1] + 1e-9) & pos
                ax.plot(t[in_win], np.log(od[in_win]), "o", ms=4, color="tab:red",
                        label="chosen window")
                xl = np.array([xw[0] - 1.0, xw[-1] + 1.0])
                ax.plot(xl, r["_intercept"] + r["μ (1/h)"] * xl, "-", color="tab:blue",
                        lw=1.5, label=f"fit: μ = {r['μ (1/h)']:.3f} /h")
                title = (f"{w}:  doubling time = {r['doubling time (h)']:.2f} h   "
                         f"(R² = {r['R²']:.4f}, {r['window start (h)']:.2f}–"
                         f"{r['window end (h)']:.2f} h)")
            else:
                title = f"{w}:  no fit"
            ax.set_title(title, fontsize=11)
            if r["flags"]:
                ax.text(0.02, 0.97, "flags: " + "; ".join(r["flags"]), transform=ax.transAxes,
                        va="top", fontsize=8, color="firebrick")
            ax.set_xlabel("time (h)")
            ax.set_ylabel("ln(background-corrected OD600)")
            ax.legend(fontsize=8, loc="lower right")
            fig.tight_layout()
            pdf.savefig(fig)
            plt.close(fig)


# -------------------------------------------------------------------------------------
# 5. Orchestration
# -------------------------------------------------------------------------------------
def run(cfg: dict) -> dict:
    in_path = Path(cfg["input_file"])
    print(f"Reading {in_path.name}")
    raw = load_tecan(in_path, cfg["sheet_name"])
    wells = well_columns(raw)
    dt_min = float(np.median(np.diff(raw["time_h"]))) * 60
    print(f"  {len(raw)} time points, {len(wells)} wells, interval {dt_min:.1f} min, "
          f"{raw['time_h'].iloc[-1]:.1f} h total")

    corr, bg = background_correct(raw, cfg["blank_wells"], cfg["background_constant"])
    print(f"Background: {bg['mode']}"
          + (f" {bg['blank_wells']}, mean {bg['blank_mean']:.4f}, "
             f"3xSD = {bg['detection_limit_3sd']:.4f}" if bg["mode"] == "blank wells" else "")
          + (f" {bg['background_constant']}" if bg["mode"] == "constant" else ""))
    for wtxt in bg["warnings"]:
        print("  WARNING:", wtxt)

    lower = cfg["min_od"]
    if np.isfinite(bg["detection_limit_3sd"]) and bg["detection_limit_3sd"] > lower:
        lower = bg["detection_limit_3sd"]
        print(f"  lower OD limit raised to 3xSD = {lower:.4f}")

    results = fit_all(corr, bg, cfg)
    sample_map = load_sample_map(cfg["sample_map"], cfg["sample_map_sheet"]) \
        if cfg["sample_map"] else None
    table = results_table(results, sample_map)
    summary = group_summary(table) if sample_map else None

    # ---- write outputs ----
    out_dir = Path(cfg["output_dir"]) if cfg["output_dir"] else \
        in_path.parent / f"{in_path.stem}_growth_results"
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = in_path.stem
    xlsx, csv, pdf = (out_dir / f"{stem}_results.xlsx", out_dir / f"{stem}_results.csv",
                      out_dir / f"{stem}_plots.pdf")

    params = pd.DataFrame(
        [("input file", str(in_path)), ("run at", datetime.now().isoformat(timespec="seconds")),
         ("background mode", bg["mode"]),
         ("blank wells", ", ".join(bg["blank_wells"]) or "-"),
         ("background constant", bg["background_constant"]),
         ("blank mean OD", bg["blank_mean"]),
         ("blank drift (max-min)", bg["blank_drift"]),
         ("blank SD between wells", bg["sd_between_wells"]),
         ("blank SD over time (detrended)", bg["sd_over_time"]),
         ("SD used", bg["sd_used"]), ("SD basis", bg["sd_basis"]),
         ("3xSD detection limit", bg["detection_limit_3sd"]),
         ("lower OD limit applied", lower)]
        + [(k, str(v)) for k, v in cfg.items()]
        + [("warning", wtxt) for wtxt in bg["warnings"]],
        columns=["parameter", "value"])

    with pd.ExcelWriter(xlsx, engine="openpyxl") as xw:
        table.to_excel(xw, sheet_name="results", index=False)
        if summary is not None:
            summary.to_excel(xw, sheet_name="group summary", index=False)
        if bg["mode"] == "blank wells":
            bl = raw[["time_h"] + bg["blank_wells"]].copy()
            bl["blank mean"] = bg["blank_mean_series"]
            bl.to_excel(xw, sheet_name="blank", index=False)
        params.to_excel(xw, sheet_name="parameters", index=False)
    table.to_csv(csv, index=False, encoding="utf-8-sig")
    make_pdf(pdf, raw, corr, bg, results, cfg, lower)

    # ---- console summary ----
    td = table["doubling time (h)"]
    n_fit = int(td.notna().sum())
    print(f"Fitted {n_fit}/{len(table)} wells"
          + (f": doubling time median {td.median():.2f} h "
             f"(range {td.min():.2f}–{td.max():.2f} h)" if n_fit else ""))
    flagged = table[table["flags"] != ""]
    if bg["mode"] == "none":
        print("  all wells flagged: no background correction")
    else:
        for _, row in flagged.iterrows():
            print(f"  {row['well']}: {row['flags']}")
    if summary is not None:
        print(summary[["group", "n fitted", "doubling time mean (h)",
                       "doubling time SD (h)"]].to_string(index=False))
    print(f"Wrote:\n  {xlsx}\n  {csv}\n  {pdf}")
    return {"raw": raw, "corr": corr, "bg": bg, "results": results, "table": table,
            "summary": summary, "lower": lower}


def parse_args(argv=None) -> dict:
    cfg = dict(CONFIG)
    p = argparse.ArgumentParser(description="Exponential-phase doubling time from a "
                                            "Tecan Spark OD600 export.")
    p.add_argument("input_file", nargs="?", default=cfg["input_file"])
    p.add_argument("--sheet", dest="sheet_name", default=cfg["sheet_name"])
    g = p.add_mutually_exclusive_group()
    g.add_argument("--blank-wells", nargs="+", metavar="WELL",
                   help="one or more blank wells, e.g. --blank-wells B6 C6 D6")
    g.add_argument("--background-constant", type=float, metavar="OD",
                   help="subtract this constant instead of blank wells")
    g.add_argument("--no-blank", action="store_true",
                   help="no background correction (doubling times will be biased)")
    p.add_argument("--exclude-wells", nargs="+", metavar="WELL")
    p.add_argument("--min-od", type=float, default=cfg["min_od"])
    p.add_argument("--max-od", type=float, default=cfg["max_od"])
    p.add_argument("--window", dest="window_points", type=int, default=cfg["window_points"],
                   help="points per window (default %(default)s)")
    p.add_argument("--min-r2", type=float, default=cfg["min_r2"])
    p.add_argument("--gap-factor", type=float, default=cfg["gap_factor"])
    p.add_argument("--td-min", type=float, default=cfg["td_min"])
    p.add_argument("--td-max", type=float, default=cfg["td_max"])
    p.add_argument("--sample-map", default=cfg["sample_map"],
                   help="CSV/xlsx with columns well, group")
    p.add_argument("--sample-map-sheet", default=cfg["sample_map_sheet"])
    p.add_argument("--outdir", dest="output_dir", default=cfg["output_dir"])
    a = p.parse_args(argv)

    for k in ("input_file", "sheet_name", "min_od", "max_od", "window_points", "min_r2",
              "gap_factor", "td_min", "td_max", "sample_map", "sample_map_sheet",
              "output_dir"):
        cfg[k] = getattr(a, k)
    if a.blank_wells:
        cfg["blank_wells"], cfg["background_constant"] = a.blank_wells, None
    elif a.background_constant is not None:
        cfg["blank_wells"], cfg["background_constant"] = [], a.background_constant
    elif a.no_blank:
        cfg["blank_wells"], cfg["background_constant"] = [], None
    if a.exclude_wells:
        cfg["exclude_wells"] = a.exclude_wells
    if cfg["window_points"] < 3:
        p.error("--window must be at least 3 points")
    if cfg["min_od"] >= cfg["max_od"]:
        p.error("--min-od must be below --max-od")
    return cfg


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    run(parse_args())
