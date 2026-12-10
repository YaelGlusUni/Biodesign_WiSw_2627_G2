"""Landscape figures for the slide deck (results/slides/)."""
import numpy as np
import pandas as pd

from . import config as C
from .plots import _plt, _style, _labels, GREEN, MAGENTA, INK, INK2, NUC_XMAX

OUT = C.OUT_DIR / "slides"


def histogram_grid(cells, ch):
    plt = _plt()
    plt.rcParams.update({"font.size": 12, "axes.titlesize": 13})
    a = cells[cells.analysed]
    by = cells[(cells.label == C.PARENTAL) & cells.use]
    labels = _labels(a, ch)
    colour = GREEN if ch == "GFP" else MAGENTA
    base = a.loc[(a.label == C.CYTO_CONTROL[ch]) & a[f"{ch}_expressing"], f"{ch}_nuc_pct"].median()
    fig, axs = plt.subplots(2, len(labels), figsize=(3.0 * len(labels), 6.4), squeeze=False)
    for j, l in enumerate(labels):
        s = a[a.label == l]
        ax = axs[0, j]
        v = s[f"{ch}_fold_of_ref"].dropna()
        b0 = by[f"{ch}_fold_of_ref"].dropna()
        lo = min(v.quantile(0.005), b0.quantile(0.005))
        hi = max(v.quantile(0.995), b0.quantile(0.995))
        bins = np.linspace(lo, hi, 30)
        cnt, _, _ = ax.hist(v.clip(lo, hi), bins=bins, color=colour, alpha=0.8, density=True)
        ax.hist(b0.clip(lo, hi), bins=bins, color="#8a8a8a", histtype="step", lw=1.4, density=True)
        ax.set_ylim(0, cnt.max() * 1.15)
        ax.axvline(v.median(), color=INK, lw=1.6)
        ax.set_title(f"{l}\nmedian {v.median():.3g}×", fontsize=13)
        ax.set_yticks([]); ax.locator_params(axis="x", nbins=4)
        _style(ax, ygrid=False)
        ax = axs[1, j]
        e = s.loc[s[f"{ch}_expressing"], f"{ch}_nuc_pct"].dropna()
        if len(e):
            ax.hist(e.clip(0, NUC_XMAX), bins=np.linspace(0, NUC_XMAX, 33), color=colour, alpha=0.8)
            ax.axvline(e.median(), color=INK, lw=1.6)
        if np.isfinite(base):
            ax.axvline(base, color=INK2, ls="--", lw=1.3)
        ax.set_xlim(0, NUC_XMAX); ax.set_yticks([])
        ax.set_title(f"median {e.median():.0f}%  (n={len(e)})" if len(e) else "no glowing cells", fontsize=12)
        _style(ax, ygrid=False)
    axs[0, 0].set_ylabel("brightness\n(× mix)", fontsize=13)
    axs[1, 0].set_ylabel("% in nucleus", fontsize=13)
    fig.tight_layout(h_pad=2.5)
    OUT.mkdir(exist_ok=True)
    f = OUT / f"hist_grid_{'GFP' if ch == 'GFP' else 'RFP'}.png"
    fig.savefig(f, dpi=150)
    plt.close(fig)
    return f


if __name__ == "__main__":
    cells = pd.read_csv(C.OUT_DIR / "per_cell.csv")
    for ch in ("GFP", "mCh"):
        print(histogram_grid(cells, ch))
