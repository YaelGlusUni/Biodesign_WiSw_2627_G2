"""Whole-plate figures: the four groups side by side (summary bars, controls, pooled histograms)."""
import textwrap

import numpy as np
import pandas as pd

from . import config as C
from .plots import _plt, _style, GREY, INK, INK2, FOLD_FLOOR, NUC_RMAX, CH_NAME

LOW_EXPR_PCT = 50       # a well where fewer cells than this % express is drawn hollow / flagged
LOW_N = 30              # wells with fewer analysed (bars: glowing) cells than this get an "n=" label


def _groups(well_sum):
    return sorted(int(g) for g in well_sum.group.dropna().unique() if int(g) > 0)


def _no_fp_level(cells, ch):
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    return by[f"{ch}_fold_of_ref"].quantile(0.99)


def summary_bars(cells, well_sum, metric):
    """2x2 small multiples (SynGFP, TEFGFP / SynRFP, TEFRFP); x = group, bar = mean of the replicate wells,
    dots = each replicate well.  metric: 'fold' (median fold vs mix) or 'nuc' (mean nuclear/total ratio)."""
    plt = _plt()
    groups = _groups(well_sum)
    ws = well_sum[well_sum.base.isin(sum(C.CONSTRUCTS.values(), []))].copy()
    col = "median_fold" if metric == "fold" else "mean_nuc_ratio"
    ws["median_fold"] = ws.median_pct_of_ref / 100
    fig, axs = plt.subplots(2, 2, figsize=(10, 7.2))
    rng = np.random.default_rng(1)
    for r, ch in enumerate(("GFP", "mCh")):
        base = _no_fp_level(cells, ch) if metric == "fold" else np.nan
        for c, con in enumerate(C.CONSTRUCTS[ch]):
            ax = axs[r, c]
            sub = ws[ws.base == con]
            ymax = 0
            for i, g in enumerate(groups):
                w = sub[sub.group == g]
                vals = w[col].values
                ok = np.isfinite(vals)
                if ok.any():
                    ax.bar(i, np.nanmean(vals), width=0.62, color=C.GROUP_SHADES[ch][g], alpha=0.9, lw=0)
                    ymax = max(ymax, np.nanmax(vals))
                for (_, row), v in zip(w.iterrows(), vals):
                    if not np.isfinite(v):
                        ax.text(i, 0, "n/a", ha="center", va="bottom", fontsize=7, color=INK2)
                        continue
                    low = row.pct_expressing < LOW_EXPR_PCT
                    x = i + rng.uniform(-0.12, 0.12)
                    ax.scatter(x, v, s=30, zorder=3, facecolor="white" if low else INK, edgecolor=INK, lw=1)
                    n = row.n_expressing if metric == "nuc" else row.n_analysed
                    if n < LOW_N:
                        ax.annotate(f"n={int(n)}", (x, v), xytext=(6, 0), textcoords="offset points",
                                    fontsize=7, color=INK2, va="center")
            if np.isfinite(base) and base > 0:
                ax.axhline(base, color=INK2, ls="--", lw=1)
                ax.text(len(groups) - 0.45, base, "no-FP level", ha="right",
                        va="bottom", fontsize=7, color=INK2)
                ymax = max(ymax, base)
            ax.set_xticks(range(len(groups)), [f"G{g}" for g in groups])
            ax.set_ylim(0, ymax * 1.18 if ymax > 0 else 1)
            ax.set_title(con, loc="left", fontsize=11, color=INK)
            ax.set_ylabel("median fold vs mix" if metric == "fold" else "mean nuclear / total ratio")
            _style(ax)
    what = ("Brightness: median fold change vs the GFPxRFP mix per well" if metric == "fold"
            else "Nuclear localisation: mean per-cell nuclear / total signal ratio per well (glowing cells)")
    fig.suptitle(f"{what}.\nBar = mean of the two replicate wells, dot = one well.", x=0.01, ha="left",
                 fontsize=10, color=INK)
    fig.text(0.01, 0.01, textwrap.fill(
        f"Hollow dot = fewer than {LOW_EXPR_PCT}% of the well's cells glow above the no-FP strain (failed or weak "
        f"construct). 'n=' marks wells with fewer than {LOW_N} cells (unreliable). Each panel has its own scale."
        + (" Dashed = 99th percentile of BY4741 cells (no FP)." if metric == "fold" else ""), 150), fontsize=7.5, color=INK2)
    fig.tight_layout(rect=(0, 0.04, 1, 0.93))
    f = C.OUT_DIR / f"fig_plate_bars_{metric}.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


def _gmean(v):
    v = np.asarray(v, float)
    v = v[np.isfinite(v) & (v > 0)]
    return float(np.exp(np.log(v).mean())) if len(v) else np.nan


def syn_tef_table(well_sum):
    """Per group and colour: synthetic promoter relative to TEF1 in the same group.
    Well value = median fold vs mix; wells where < LOW_EXPR_PCT % of cells glow are left out (failed construct).
    Ratio = geometric mean of the Syn wells / geometric mean of the TEF wells; range = lowest and highest
    single-well Syn / single-well TEF ratio."""
    ws = well_sum.copy()
    ws["fold"] = ws.median_pct_of_ref / 100
    rows = []
    for ch in ("GFP", "mCh"):
        syn_c, tef_c = C.CONSTRUCTS[ch]
        for g in _groups(ws):
            s, t = ws[(ws.base == syn_c) & (ws.group == g)], ws[(ws.base == tef_c) & (ws.group == g)]
            s_ok, t_ok = s[s.pct_expressing >= LOW_EXPR_PCT], t[t.pct_expressing >= LOW_EXPR_PCT]
            notes = [f"{r.well} left out ({r.pct_expressing:.0f}% glow)" for _, r in
                     pd.concat([s, t]).iterrows() if r.pct_expressing < LOW_EXPR_PCT]
            notes += [f"{r.well}: only {int(r.n_analysed)} cells" for _, r in
                      pd.concat([s_ok, t_ok]).iterrows() if r.n_analysed < LOW_N]
            ratio = _gmean(s_ok.fold) / _gmean(t_ok.fold) if len(s_ok) and len(t_ok) else np.nan
            pairs = [a / b for a in s_ok.fold for b in t_ok.fold if b > 0]
            rows.append({"group": g, "channel": ch, "colour": "GFP" if ch == "GFP" else "RFP",
                         "syn_wells": ", ".join(f"{r.well} {r.fold:.3g}" for _, r in s.iterrows()),
                         "tef_wells": ", ".join(f"{r.well} {r.fold:.3g}" for _, r in t.iterrows()),
                         "syn_over_tef": ratio,
                         "range_low": min(pairs) if pairs else np.nan,
                         "range_high": max(pairs) if pairs else np.nan,
                         "note": "; ".join(notes) if notes else ""})
    tab = pd.DataFrame(rows)
    tab.to_csv(C.OUT_DIR / "syn_vs_tef.csv", index=False)
    return tab


def syn_tef_figure(tab):
    """Syn as % of TEF per group, one panel per colour, linear scale; dashed = mean over the groups."""
    plt = _plt()
    groups = sorted(tab.group.unique())
    ymax = 100 * np.nanmax(tab.range_high) * 1.2
    fig, axs = plt.subplots(1, 2, figsize=(10, 4.4), sharey=True)
    for ax, ch in zip(axs, ("GFP", "mCh")):
        sub = tab[tab.channel == ch]
        for i, g in enumerate(groups):
            r = sub[sub.group == g].iloc[0]
            if not np.isfinite(r.syn_over_tef):
                ax.text(i, ymax * 0.08, "n/a\n(construct\nfailed)", ha="center", va="bottom", fontsize=7.5, color=INK2)
                continue
            col = C.GROUP_SHADES[ch][int(g)]
            v = 100 * r.syn_over_tef
            ax.bar(i, v, width=0.62, color=col, alpha=0.9, lw=0)
            ax.vlines(i, 100 * r.range_low, 100 * r.range_high, color=INK, lw=1.2)
            ax.text(i, 100 * r.range_high + ymax * 0.015, f"{v:.0f}%", ha="center", va="bottom", fontsize=8.5, color=INK,
                    bbox=dict(boxstyle="square,pad=0.15", fc="white", ec="none"), zorder=4)
        m = 100 * np.nanmean(sub.syn_over_tef)
        if np.isfinite(m):
            ax.axhline(m, color=INK2, ls="--", lw=1)
            ax.text(0.98, 0.97, f"dashed = mean of groups: {m:.0f}%", transform=ax.transAxes, ha="right", va="top", fontsize=8, color=INK2)
        ax.set_ylim(0, ymax)
        from matplotlib.ticker import PercentFormatter
        ax.yaxis.set_major_formatter(PercentFormatter(decimals=0))
        ax.set_xticks(range(len(groups)), [f"G{g}" for g in groups])
        ax.set_xlim(-0.5, len(groups) - 0.5)
        syn_c, tef_c = C.CONSTRUCTS[ch]
        ax.set_title(f"{syn_c} as % of {tef_c}", loc="left", fontsize=11, color=INK)
        _style(ax)
    axs[0].set_ylabel("Syn brightness, % of TEF (TEF = 100%)")
    fig.suptitle("Synthetic promoter relative to TEF1, within each group and colour.", x=0.01, ha="left",
                 fontsize=10, color=INK)
    fig.text(0.01, 0.01, textwrap.fill(
        f"Bar = Syn / TEF from the replicate wells' median fold values (geometric means); black line = lowest to highest "
        f"single-well Syn / single-well TEF. Wells where fewer than {LOW_EXPR_PCT}% of cells glow are left out. "
        f"Dashed = mean over the groups.", 150), fontsize=7.5, color=INK2)
    fig.tight_layout(rect=(0, 0.06, 1, 0.94))
    f = C.OUT_DIR / "fig_plate_syn_vs_tef.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


def controls_figure(cells, well_sum):
    """Each group's protein-fusion controls (one well each): median fold vs mix with IQR, log scale."""
    plt = _plt()
    ctrl = well_sum[(well_sum.group > 0) & well_sum.fp_channel.notna()
                    & ~well_sum.base.isin(sum(C.CONSTRUCTS.values(), []))].copy()
    if not len(ctrl):
        return None
    fig, axs = plt.subplots(1, 2, figsize=(11, 4.4))
    for ax, ch in zip(axs, ("GFP", "mCh")):
        sub = ctrl[ctrl.fp_channel == ch].sort_values(["group", "well"])
        for i, (_, r) in enumerate(sub.iterrows()):
            med = max(r.median_pct_of_ref / 100, FOLD_FLOOR)
            lo, hi = max(r.iqr_low_pct_of_ref / 100, FOLD_FLOOR), max(r.iqr_high_pct_of_ref / 100, FOLD_FLOOR)
            ax.vlines(i, lo, hi, color=C.GROUP_SHADES[ch][int(r.group)], lw=3, alpha=0.6)
            ax.scatter(i, med, s=60, color=C.GROUP_SHADES[ch][int(r.group)], zorder=3, edgecolor=INK, lw=0.6)
        nofp = _no_fp_level(cells, ch)
        ax.axhspan(FOLD_FLOOR, max(nofp, FOLD_FLOOR), color=GREY, alpha=0.35, lw=0)
        ax.axhline(1, color=INK2, ls="--", lw=1)
        ax.set_yscale("log")
        ax.set_ylim(FOLD_FLOOR * 0.7, None)
        ax.set_xticks(range(len(sub)), [f"{b}\n(G{int(g)}, n={int(n)})" for b, g, n in
                                        zip(sub.base, sub.group, sub.n_analysed)],
                      rotation=35, ha="right", fontsize=8)
        ax.set_ylabel("fold change vs mix (log)")
        ax.set_title(f"{CH_NAME[ch]}: protein controls", loc="left")
        _style(ax)
    from matplotlib.lines import Line2D
    gs = sorted(int(g) for g in ctrl.group.unique())
    for ax, ch in zip(axs, ("GFP", "mCh")):
        ax.legend([Line2D([], [], marker="o", ls="", color=C.GROUP_SHADES[ch][g], markeredgecolor=INK) for g in gs],
                  [f"G{g}" for g in gs], frameon=False, fontsize=8, loc="upper right")
    fig.text(0.01, 0.01, "Dot = median cell, line = middle half of the cells. Shade = group (darkest = G1). Grey band = no-FP "
             "level (BY4741). Dashed = mix reference.", fontsize=7.5, color=INK2)
    fig.tight_layout(rect=(0, 0.05, 1, 1))
    f = C.OUT_DIR / "fig_plate_controls.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


def plate_histograms(cells, ch):
    """Rows: brightness (log) and nuclear %; columns: the two constructs of this colour;
    one outline per group (replicate wells pooled)."""
    plt = _plt()
    a = cells[cells.analysed]
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    groups = sorted(int(g) for g in a.group.dropna().unique() if int(g) > 0)
    cons = C.CONSTRUCTS[ch]
    fig, axs = plt.subplots(2, len(cons), figsize=(5.2 * len(cons), 7))
    lbins = np.linspace(np.log10(FOLD_FLOOR), 2, 50)
    nbins = np.linspace(0, NUC_RMAX, 41)
    for j, con in enumerate(cons):
        ax = axs[0, j]
        b0 = np.log10(by[f"{ch}_fold_of_ref"].clip(lower=FOLD_FLOOR))
        ax.hist(b0, bins=lbins, density=True, color=GREY, alpha=0.6, lw=0, label="BY4741 (no FP)")
        ax2 = axs[1, j]
        top = 0
        for g in groups:
            s = a[(a.base == con) & (a.group == g)]
            if not len(s):
                continue
            v = np.log10(s[f"{ch}_fold_of_ref"].clip(lower=FOLD_FLOOR))
            cnt, _, _ = ax.hist(v, bins=lbins, density=True, histtype="step", lw=2.0, color=C.GROUP_SHADES[ch][g],
                                label=f"G{g} (n={len(s)})")
            top = max(top, cnt[1:].max())            # first bin = cells at/below the floor (no signal)
            e = s.loc[s[f"{ch}_expressing"], f"{ch}_nuc_ratio"].dropna()
            if len(e) >= 20:
                ax2.hist(e.clip(0, NUC_RMAX), bins=nbins, density=True, histtype="step", lw=1.8,
                         color=C.GROUP_SHADES[ch][g], label=f"G{g} (n={len(e)})")
        if top > 0:
            ax.set_ylim(0, top * 1.25)
        ax.set_xticks(range(-3, 3), ["≤0.001", "0.01", "0.1", "1", "10", "100"])
        ax.set_xlabel("brightness, fold vs mix (log)")
        ax.set_title(con, loc="left", fontsize=11)
        ax.set_yticks([])
        ax.legend(fontsize=7.5, frameon=False, loc="upper left")
        _style(ax, ygrid=False)
        ax2.set_xlim(0, NUC_RMAX)
        ax2.set_yticks([])
        ax2.set_xlabel("nuclear / total cell signal (glowing cells)")
        ax2.legend(fontsize=7.5, frameon=False, loc="upper right")
        _style(ax2, ygrid=False)
    fig.suptitle(f"{CH_NAME[ch]} constructs, all groups. Top: brightness (grey = no-FP strain; the left-most bin, cells with no signal, is cut off).\n"
                 f"Bottom: per-cell nuclear / total signal ratio (groups with < 20 glowing cells not drawn).",
                 x=0.01, ha="left", fontsize=9.5, color=INK)
    fig.tight_layout(rect=(0, 0, 1, 0.93))
    f = C.OUT_DIR / f"fig_plate_histograms_{'GFP' if ch == 'GFP' else 'RFP'}.png"
    fig.savefig(f, dpi=140)
    plt.close(fig)
    return f
