"""Draw the sliding-window figure used on the project site (Growth curves section).

Fits well A2 of the 8 December 2026 OD600 time course with the same settings as
growth_rate.py and shows every window the method tries. The raw Tecan export is
not in the repository; pass its path:

    python make_sliding_window_figure.py "Daniel-OD600-timecourse (Modified)_20261209_113300.xlsx"

Writes ../figures/fig_sliding_window.png and prints the numbers quoted on the site.
"""

import os
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

import growth_rate as gr

WELL = "A2"
BLANK = ["B6"]

INK = "#1b2328"
MUTED = "#6b7880"
LINE = "#e2e6e9"
FAINT = "#c9d0d4"
ACCENT = "#2e8b57"        # syn-GFP green, as in the doubling-time figure


def style(ax):
    ax.set_facecolor("white")
    ax.grid(color=LINE, linewidth=1, zorder=0)
    ax.set_axisbelow(True)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(LINE)
    ax.tick_params(axis="both", labelsize=10, colors=INK, length=0)


def main(path):
    cfg = dict(gr.CONFIG)
    raw = gr.load_tecan(path, cfg["sheet_name"])
    corr, bg = gr.background_correct(raw, BLANK, None)
    t = raw["time_h"].to_numpy()
    dt = float(np.median(np.diff(t)))
    lower = max(cfg["min_od"], bg.get("detection_limit_3sd") or 0)
    upper = cfg["max_od"]
    N = cfg["window_points"]

    od = corr[WELL].to_numpy()
    valid = np.isfinite(od) & (od > lower) & (od < upper)
    tv, yv = t[valid], np.log(od[valid])

    wins = []
    for i in range(len(tv) - N + 1):
        x, y = tv[i:i + N], yv[i:i + N]
        if x[-1] - x[0] > (N - 1) * dt * cfg["gap_factor"]:
            continue
        s, c, r2 = gr._linfit(x, y)
        wins.append((x[0], x[-1], s, c, r2, r2 >= cfg["min_r2"] and s > 0))
    w = np.array([r[:5] for r in wins])
    ok = np.array([r[5] for r in wins])
    t0, t1, slope, icpt, r2 = w.T
    centre = (t0 + t1) / 2
    b = np.argmax(np.where(ok, slope, -np.inf))
    top5 = np.median(np.sort(slope[ok])[-5:])

    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(8.2, 6.4), dpi=200, sharex=True,
                                   gridspec_kw={"height_ratios": [1.15, 1]})
    fig.patch.set_facecolor("white")
    style(ax1)
    style(ax2)

    # top: ln(OD) with a few example windows and the chosen one
    pos = od > 0
    ax1.plot(t[pos], np.log(od[pos]), "o", ms=2.2, color=FAINT, zorder=2,
             label=f"ln(OD600), well {WELL}, blank subtracted")
    for n, k in enumerate(range(0, len(t0), 14)):      # non-overlapping examples
        xx = np.array([t0[k], t1[k]])
        ax1.plot(xx, icpt[k] + slope[k] * xx - 0.6, color=MUTED, lw=3.2,
                 solid_capstyle="butt", zorder=3,
                 label="some of the 1 h windows (drawn shifted down)" if n == 0 else None)
    xx = np.array([t0[b], t1[b]])
    ax1.plot(xx, icpt[b] + slope[b] * xx, color=ACCENT, lw=5, solid_capstyle="butt",
             zorder=4, label="steepest straight window")
    for lim in (lower, upper):
        ax1.axhline(np.log(lim), color=MUTED, ls=":", lw=1, zorder=1)
    ax1.text(11.9, np.log(upper) + 0.08, f"OD {upper:g}", ha="right", va="bottom",
             fontsize=8.6, color=MUTED)
    ax1.text(11.9, np.log(lower) + 0.08, f"OD {lower:g}", ha="right", va="bottom",
             fontsize=8.6, color=MUTED)
    ax1.set_ylabel("ln(OD600)", fontsize=11, color=INK)
    ax1.legend(frameon=False, fontsize=9, loc="lower right")
    ax1.set_title("Every 1-hour window along the curve, and the one that is kept",
                  fontsize=13, color=INK, fontweight="bold", loc="left", pad=12)

    # bottom: slope of each window against its position
    ax2.scatter(centre[ok], slope[ok], s=12, color=MUTED, zorder=3,
                label=f"window slope (all {ok.sum()} pass R² ≥ {cfg['min_r2']})")
    if (~ok).any():
        ax2.scatter(centre[~ok], slope[~ok], s=12, facecolors="white", edgecolors=MUTED,
                    zorder=3, label=f"R² < {cfg['min_r2']}, rejected")
    ax2.scatter([centre[b]], [slope[b]], s=70, color=ACCENT, zorder=4,
                label=f"maximum: μ = {slope[b]:.3f} /h → doubling time {np.log(2) / slope[b]:.2f} h")
    ax2.set_ylabel("slope μ (1/h)", fontsize=11, color=INK)
    ax2.set_xlabel("time (h)  ·  window centre in the lower panel", fontsize=11, color=INK)
    ax2.set_ylim(0.30, 0.60)
    ax2.legend(frameon=False, fontsize=9, loc="lower left")
    ax1.set_xlim(t[0], 12)

    fig.text(0.012, 0.012,
             f"Window = {N} points ({N * dt * 60:.0f} min). Only points with OD between "
             f"{lower:g} and {upper:g} are used.",
             fontsize=8.6, color=MUTED)
    fig.tight_layout(rect=(0, 0.03, 1, 1))

    out = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                       "..", "figures", "fig_sliding_window.png")
    fig.savefig(out, facecolor="white")
    print("wrote", os.path.normpath(out))
    print(f"windows {len(t0)}, passing {ok.sum()}, best {t0[b]:.2f}-{t1[b]:.2f} h, "
          f"mu {slope[b]:.4f}, R2 {r2[b]:.5f}, top-5 median {top5:.4f} "
          f"({(slope[b] / top5 - 1) * 100:.1f} % above), "
          f"doublings in window {slope[b] * (t1[b] - t0[b]) / np.log(2):.2f}, "
          f"plateau slopes >= 95% of max: {(slope[ok] >= 0.95 * slope[b]).sum()} windows, "
          f"centres {centre[ok][slope[ok] >= 0.95 * slope[b]].min():.1f}-"
          f"{centre[ok][slope[ok] >= 0.95 * slope[b]].max():.1f} h")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
