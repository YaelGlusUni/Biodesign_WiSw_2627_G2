"""Summary figures (matplotlib, PNG).  All written to results/ and embedded in the report."""
import textwrap

import numpy as np

from . import config as C

GREEN, MAGENTA, GREY = "#008a17", "#e24d8b", "#b5b5b5"
INK, INK2, GRID = "#191919", "#666666", "#e5e5e5"
ORDER = {"GFP": ["SynGFP 1", "SynGFP 2", "TEFGFP rep1", "TEFGFP rep2", "ENO2-mNG", "SEM1-mNG"],
         "mCh": ["SynRFP 1", "SynRFP 2", "TEFRFP rep1", "TEFRFP rep2", "ENO2-mSc", "SEM1-mSc"]}
CH_NAME = {"GFP": "GFP", "mCh": "RFP (mCherry channel)"}
FOLD_FLOOR = 1e-3
NUC_XMAX = 80


def _plt():
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({"font.size": 9, "axes.titlesize": 10, "axes.labelcolor": INK,
                         "xtick.color": INK2, "ytick.color": INK2})
    return plt


def _style(ax, ygrid=True):
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    for s in ("left", "bottom"):
        ax.spines[s].set_color(INK2)
    if ygrid:
        ax.yaxis.grid(True, color=GRID, lw=0.8)
    ax.set_axisbelow(True)


def _labels(cells, ch):
    present = set(cells.label)
    return [l for l in ORDER[ch] if l in present] + sorted(
        l for l in present if C.fp_channel(l) == ch and l not in ORDER[ch])


def _strip_box(ax, cells, ch, col, colour, labels=None):
    labels = _labels(cells, ch) if labels is None else labels
    rng = np.random.default_rng(0)
    data = [cells.loc[cells.label == l, col].dropna().values for l in labels]
    for i, v in enumerate(data):
        ax.scatter(i + rng.uniform(-0.25, 0.25, len(v)), v, s=6, color=colour, alpha=0.35, lw=0)
        ax.text(i, 1.0, f"n={len(v)}", transform=ax.get_xaxis_transform(), ha="center", va="bottom",
                fontsize=7, color=INK2)
    keep = [i for i, v in enumerate(data) if len(v)]
    if keep:
        ax.boxplot([data[i] for i in keep], positions=keep, widths=0.55, showfliers=False,
                   medianprops=dict(color=INK, lw=2), boxprops=dict(color=INK2),
                   whiskerprops=dict(color=INK2), capprops=dict(color=INK2))
    ax.set_xticks(range(len(labels)), labels, rotation=30, ha="right")
    ax.set_xlim(-0.6, len(labels) - 0.4)
    return labels


def fold_change_figure(cells, ch, labels=None, tag="", title_prefix=""):
    """Per-cell fold change relative to the GFPxRFP mix reference, one channel."""
    plt = _plt()
    a = cells[cells.analysed]
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    if labels is not None and not labels:
        return None
    fig, ax = plt.subplots(figsize=(max(5.5, 1.0 * len(labels or _labels(a, ch)) + 1.5), 4.6))
    colour = GREEN if ch == "GFP" else MAGENTA
    col = f"{ch}_fold_of_ref"
    a = a.assign(**{col: a[col].clip(lower=FOLD_FLOOR)})     # log axis: cells at/below 0 drawn at the floor
    _strip_box(ax, a, ch, col, colour, labels)
    ax.set_yscale("log")
    by_hi = by[col].quantile(0.99) if len(by) else np.nan
    if np.isfinite(by_hi) and by_hi > FOLD_FLOOR:
        ax.axhspan(FOLD_FLOOR, by_hi, color=GREY, alpha=0.35, lw=0)
        ax.text(ax.get_xlim()[1], by_hi, "BY4741 (99th percentile)", ha="right", va="bottom", fontsize=7, color=INK2)
    ax.axhline(1, color=INK2, ls="--", lw=1)
    ax.text(ax.get_xlim()[0] + 0.05, 1, "= mix reference", va="bottom", fontsize=7, color=INK2)
    ax.set_ylim(FOLD_FLOOR * 0.7, None)
    ax.text(ax.get_xlim()[0] + 0.05, FOLD_FLOOR, f"≤ {FOLD_FLOOR:g}", va="bottom", fontsize=7, color=INK2)
    ax.set_ylabel("fold change vs GFPxRFP mix (log)")
    ax.set_title(f"{title_prefix}{CH_NAME[ch]}: FP signal per cell, fold change vs mix reference", loc="left", pad=14)
    _style(ax)
    fig.text(0.01, 0.01, textwrap.fill("Net mean intensity per cell (background- and autofluorescence-subtracted) / "
             f"mix reference. Cells at or below {FOLD_FLOOR:g} are drawn at {FOLD_FLOOR:g}. QC-passing cells; Syn/TEF "
             "constructs BFP+ only. Box = median & IQR.", 110), fontsize=7, color=INK2)
    fig.tight_layout(rect=(0, 0.08, 1, 1))
    f = C.OUT_DIR / f"fig_fold_change_{'GFP' if ch == 'GFP' else 'RFP'}{tag}.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


def nuclear_figure(cells, labels_by_ch=None, tag="", title_prefix=""):
    plt = _plt()
    a = cells[cells.analysed]
    fig, axs = plt.subplots(1, 2, figsize=(11, 4.4))
    for ax, ch in zip(axs, ("GFP", "mCh")):
        ee = a[a[f"{ch}_expressing"]]
        labs = None if labels_by_ch is None else labels_by_ch.get(ch, [])
        _strip_box(ax, ee, ch, f"{ch}_nuc_pct", GREEN if ch == "GFP" else MAGENTA, labs)
        base = a.loc[(a.label == C.CYTO_CONTROL[ch]) & a[f"{ch}_expressing"], f"{ch}_nuc_pct"].median()
        if np.isfinite(base):
            ax.axhline(base, color=INK2, ls="--", lw=1)
            ax.annotate(f"{C.CYTO_CONTROL[ch]}\n(cytoplasmic)\n{base:.1f}%", xy=(1, base),
                        xycoords=("axes fraction", "data"), xytext=(4, 0), textcoords="offset points",
                        ha="left", va="center", fontsize=7, color=INK2, annotation_clip=False)
        ax.set_ylabel("% of cell signal in nucleus region")
        ax.set_title(f"{title_prefix}{CH_NAME[ch]}: nuclear localisation", loc="left", pad=14)
        _style(ax)
    fig.text(0.01, 0.01, textwrap.fill("Marker-free nucleus = 0.9 µm disk at the brightest spot. Expressing cells "
             "only. Widefield 2D: compare with ENO2 rather than reading as true fractions.", 160),
             fontsize=7, color=INK2)
    fig.tight_layout(rect=(0, 0.05, 0.97, 1))
    f = C.OUT_DIR / f"fig_nuclear_pct{tag}.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


def histogram_figure(cells, ch, labels=None, tag="", title_prefix=""):
    """One row per sample: brightness distribution (left) and nuclear-localisation distribution (right)."""
    plt = _plt()
    a = cells[cells.analysed]
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    labels = _labels(a, ch) if labels is None else [l for l in labels if (a.label == l).any()]
    if not labels:
        return None
    colour = GREEN if ch == "GFP" else MAGENTA
    fig, axs = plt.subplots(len(labels), 2, figsize=(9, 1.75 * len(labels) + 0.8), squeeze=False)
    base = a.loc[(a.label == C.CYTO_CONTROL[ch]) & a[f"{ch}_expressing"], f"{ch}_nuc_pct"].median()
    for r, l in enumerate(labels):
        s = a[a.label == l]
        # brightness
        ax = axs[r, 0]
        v = s[f"{ch}_fold_of_ref"].dropna()
        b0 = by[f"{ch}_fold_of_ref"].dropna()
        lo = min(v.quantile(0.005) if len(v) else 0, b0.quantile(0.005) if len(b0) else 0)
        hi = max(v.quantile(0.995) if len(v) else 0, b0.quantile(0.995) if len(b0) else 0)
        bins = np.linspace(lo, hi if hi > lo else lo + 1e-3, 40)
        top = None
        if len(v):
            cnt, _, _ = ax.hist(v.clip(lo, hi), bins=bins, color=colour, alpha=0.75, density=True, label=l)
            top = cnt.max() * 1.15
            ax.axvline(v.median(), color=INK, lw=1.2)
        if len(b0):
            # BY4741 as an outline; its spike near 0 is cut at the sample's scale so the sample stays readable
            ax.hist(b0.clip(lo, hi), bins=bins, color="#8a8a8a", histtype="step", lw=1.2, density=True,
                    label="BY4741")
        if top:
            ax.set_ylim(0, top)
        ax.set_yticks([])
        ax.set_title(f"{l}  (n={len(v)}, median {v.median():.3g}×)" if len(v) else f"{l} (no cells)",
                     loc="left", fontsize=8.5)
        _style(ax, ygrid=False)
        # nuclear
        ax = axs[r, 1]
        e = s.loc[s[f"{ch}_expressing"], f"{ch}_nuc_pct"].dropna()
        if len(e):
            ax.hist(e.clip(0, NUC_XMAX), bins=np.linspace(0, NUC_XMAX, 41), color=colour, alpha=0.75)
            ax.axvline(e.median(), color=INK, lw=1.2)
        if np.isfinite(base):
            ax.axvline(base, color=INK2, ls="--", lw=1)
        ax.set_yticks([])
        ax.set_xlim(0, NUC_XMAX)
        ax.set_title(f"expressing cells n={len(e)}" + (f", median {e.median():.1f}%" if len(e) else ""),
                     loc="left", fontsize=8.5)
        _style(ax, ygrid=False)
    axs[-1, 0].set_xlabel("brightness: fold change vs mix reference")
    axs[-1, 1].set_xlabel("% of cell signal in nucleus region")
    fig.suptitle(f"{title_prefix}{CH_NAME[ch]} samples. Left: brightness (grey outline = BY4741 autofluorescence).\n"
                 f"Right: nuclear localisation, expressing cells only (dashed = ENO2 cytoplasmic control; "
                 f"values > {NUC_XMAX}% drawn at {NUC_XMAX}%). Solid line = median.",
                 x=0.01, ha="left", fontsize=9, color=INK)
    fig.tight_layout(rect=(0, 0, 1, 1 - 0.5 / (1.75 * len(labels) + 0.8)))
    f = C.OUT_DIR / f"fig_histograms_{'GFP' if ch == 'GFP' else 'RFP'}{tag}.png"
    fig.savefig(f, dpi=130)
    plt.close(fig)
    return f


def make_plots(cells, well_sum):
    out = {"fold_GFP": fold_change_figure(cells, "GFP"), "fold_RFP": fold_change_figure(cells, "mCh"),
           "nuclear": nuclear_figure(cells),
           "hist_GFP": histogram_figure(cells, "GFP"), "hist_RFP": histogram_figure(cells, "mCh")}
    return out
