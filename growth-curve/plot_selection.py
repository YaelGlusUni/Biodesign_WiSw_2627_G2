"""
Plot growth curves and doubling times for selected wells/groups.

The wells to show and their names come from the 'group' column of a plate layout CSV
(columns: well, label, group). Wells with an empty group are not plotted. Wells sharing
a group are replicates: they are fitted one by one and averaged AFTER fitting.

Usage:
    python plot_selection.py                                   # defaults below
    python plot_selection.py --layout plate_layout.csv --blank-wells B6
    python plot_selection.py --order WT syn-GFP TEF-GFP        # choose / reorder groups
    python plot_selection.py --linear                          # linear OD axis

Outputs (in the results folder): <name>_selection_growth_curves.png/.pdf,
<name>_selection_doubling_times.png/.pdf and <name>_selection_values.csv
"""

import argparse
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

import growth_rate as gr

# Groups to plot, in this order (None = all groups in the order of the layout file)
ORDER = ["syn-GFP", "TEF-GFP", "syn-RFP", "TEF-RFP", "WT"]

# Colours from a matplotlib colourmap, one position (0 = start, 1 = end of the map) per
# group, in the same order as ORDER. RdYlGn: 0 = dark red, 0.5 = pale yellow, 1 = dark green.
# Avoid positions near 0.5: the pale yellow is hard to see on white.
COLOURMAP = "RdYlGn"
COLOUR_POSITIONS = [1.0, 0.82,    # syn-GFP, TEF-GFP: greens
                    0.0, 0.18,    # syn-RFP, TEF-RFP: reds
                    0.30]         # WT: orange
_cmap = matplotlib.colormaps[COLOURMAP]
COLOURS = [_cmap(p) for p in COLOUR_POSITIONS]
# More groups than positions: the extra groups are spread evenly across the map
COLOURS += [_cmap(p) for p in np.linspace(0, 1, 9)]
TEXT, TEXT2, GRID = "#1f1f1f", "#6b6b6b", "#e4e4e4"


def load_groups(layout_path, order=None):
    """{group: [wells]} in the order of the layout file (or of `order`)."""
    lay = pd.read_csv(layout_path, dtype=str).fillna("")
    lay["well"] = lay["well"].map(gr.normalize_well)
    lay = lay[lay["group"].str.strip() != ""]
    groups = {}
    for w, g in zip(lay["well"], lay["group"].str.strip()):
        groups.setdefault(g, []).append(w)
    if order:
        missing = [g for g in order if g not in groups]
        if missing:
            raise ValueError(f"Group(s) {missing} not in {layout_path}: {list(groups)}")
        groups = {g: groups[g] for g in order}
    if not groups:
        raise ValueError(f"No wells with a group in {layout_path}")
    return groups


def style(ax):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(TEXT2)
    ax.tick_params(colors=TEXT2, labelcolor=TEXT)
    ax.grid(axis="y", color=GRID, lw=0.8)
    ax.set_axisbelow(True)


def plot_curves(path_stem, t, corr, groups, results, bg_note, linear=False):
    fig, ax = plt.subplots(figsize=(7.5, 4.8))
    style(ax)
    for (g, wells), col in zip(groups.items(), COLOURS):
        Y = corr[wells].to_numpy()
        if not linear:
            Y = np.where(Y > 0, Y, np.nan)
        mean = np.nanmean(Y, axis=1)
        tds = [results[w]["doubling time (h)"] for w in wells]
        lab = f"{g} ({', '.join(wells)})"
        if len(wells) > 1:
            ax.fill_between(t, np.nanmin(Y, axis=1), np.nanmax(Y, axis=1), color=col,
                            alpha=0.2, lw=0)
            lab = f"{g}: mean of {', '.join(wells)} (band = range)"
        ax.plot(t, mean, color=col, lw=2, label=lab)
    if not linear:
        ax.set_yscale("log")
        ax.set_ylim(0.01, None)
    ax.set_xlabel("time (h)", color=TEXT)
    ax.set_ylabel("OD600, background-corrected" + ("" if linear else " (log scale)"),
                  color=TEXT)
    ax.set_title("Growth curves of selected strains", color=TEXT, loc="left",
                 fontsize=12)
    ax.legend(frameon=False, fontsize=8, loc="lower right")
    fig.text(0.01, 0.01, bg_note, fontsize=7, color=TEXT2)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    for ext in ("png", "pdf"):
        fig.savefig(f"{path_stem}_selection_growth_curves.{ext}", dpi=300)
    plt.close(fig)


def plot_bars(path_stem, groups, results, bg_note):
    names = list(groups)
    x = np.arange(len(names))
    fig, ax = plt.subplots(figsize=(7.5, 4.8))
    style(ax)
    rows = []
    for i, (g, col) in enumerate(zip(names, COLOURS)):
        tds = np.array([results[w]["doubling time (h)"] for w in groups[g]], float)
        tds_ok = tds[np.isfinite(tds)]
        mean = tds_ok.mean() if tds_ok.size else np.nan
        sd = tds_ok.std(ddof=1) if tds_ok.size > 1 else np.nan
        ax.bar(i, mean, width=0.6, color=col, linewidth=0)
        if np.isfinite(sd):
            ax.errorbar(i, mean, yerr=sd, color=TEXT, capsize=5, lw=1.2)
        if tds_ok.size > 1:   # individual replicates as dots
            ax.scatter(np.full(tds_ok.size, i) + np.linspace(-0.15, 0.15, tds_ok.size),
                       tds_ok, s=28, color="white", edgecolor=TEXT, zorder=3, lw=1)
        top = mean + (sd if np.isfinite(sd) else 0)
        label = f"{mean:.2f} h" + (f"\n± {sd:.2f} (n={tds_ok.size})" if tds_ok.size > 1
                                    else "\n(n=1)")
        ax.text(i, top + 0.03, label, ha="center", va="bottom", fontsize=8, color=TEXT)
        rows.append({"group": g, "wells": ", ".join(groups[g]), "n": int(tds_ok.size),
                     "doubling time mean (h)": mean, "doubling time SD (h)": sd,
                     "individual doubling times (h)": ", ".join(f"{v:.3f}" for v in tds)})
    ax.set_xticks(x, names, color=TEXT)
    ax.set_ylabel("doubling time (h)", color=TEXT)
    ax.set_ylim(0, max(r["doubling time mean (h)"] for r in rows) * 1.25)
    ax.set_title("Exponential-phase doubling time", color=TEXT, loc="left", fontsize=12)
    fig.text(0.01, 0.01, bg_note + "  Error bar = SD of replicate wells (n=2: indicative "
             "only).", fontsize=7, color=TEXT2)
    fig.tight_layout(rect=(0, 0.04, 1, 1))
    for ext in ("png", "pdf"):
        fig.savefig(f"{path_stem}_selection_doubling_times.{ext}", dpi=300)
    plt.close(fig)
    return pd.DataFrame(rows)


def main(argv=None):
    cfg = dict(gr.CONFIG)
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[1])
    p.add_argument("input_file", nargs="?", default=cfg["input_file"])
    p.add_argument("--layout", default="plate_layout.csv")
    p.add_argument("--blank-wells", nargs="+", default=cfg["blank_wells"])
    p.add_argument("--order", nargs="+", default=ORDER, help="groups to plot, in this order")
    p.add_argument("--linear", action="store_true", help="linear instead of log OD axis")
    p.add_argument("--outdir", default=None)
    a = p.parse_args(argv)

    in_path = Path(a.input_file)
    out_dir = Path(a.outdir) if a.outdir else \
        in_path.parent / f"{in_path.stem}_growth_results"
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = out_dir / in_path.stem

    raw = gr.load_tecan(in_path, cfg["sheet_name"])
    corr, bg = gr.background_correct(raw, a.blank_wells)
    groups = load_groups(a.layout, a.order)
    wells = [w for ws in groups.values() for w in ws]
    results = gr.fit_all(corr, bg, cfg, wells=wells)

    labels = pd.read_csv(a.layout, dtype=str).fillna("")
    labels = dict(zip(labels["well"].map(gr.normalize_well), labels.get("label", "")))
    blank_txt = ", ".join(f"{w} ({labels[w]})" if labels.get(w) else w
                          for w in bg["blank_wells"])
    bg_note = (f"Background: mean of {blank_txt} subtracted."
               if bg["mode"] == "blank wells" else "No background correction.")
    t = raw["time_h"].to_numpy()
    plot_curves(stem, t, corr, groups, results, bg_note, a.linear)
    summary = plot_bars(stem, groups, results, bg_note)
    summary.to_csv(f"{stem}_selection_values.csv", index=False, encoding="utf-8-sig")

    print(summary[["group", "wells", "n", "doubling time mean (h)",
                   "doubling time SD (h)"]].round(3).to_string(index=False))
    for w in wells:
        if results[w]["flags"]:
            print(f"  {w}: {'; '.join(results[w]['flags'])}")
    print(f"Wrote {stem.name}_selection_* to {out_dir}")


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    main()
