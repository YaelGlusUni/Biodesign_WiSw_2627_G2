"""Draw the doubling-time figure used on the project site.

Values are the fitted results of the 8 December 2026 OD600 time course
(Daniel-OD600-timecourse (Modified)_20261209_113300.xlsx), as reported in
Growth_rate_presentation.pdf. Re-run this after refitting to keep the figure
and the presentation in step:

    python make_doubling_time_figure.py

Writes ../figures/fig_doubling_times.png
"""

import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

# strain, well(s), mu (1/h), doubling time (h), individual wells, bar colour
STRAINS = [
    ("syn-GFP",  "A2",     0.528, 1.31, [1.31],       "#2e8b57"),
    ("TEF-GFP",  "B2",     0.528, 1.31, [1.31],       "#78c493"),
    ("syn-RFP",  "C2",     0.514, 1.35, [1.35],       "#c0392b"),
    ("TEF-RFP",  "D2",     0.521, 1.33, [1.33],       "#e8785c"),
    ("WT",       "A5, A6", 0.512, 1.35, [1.36, 1.35], "#f0b27a"),
]

INK = "#1b2328"
MUTED = "#6b7880"
LINE = "#e2e6e9"

fig, ax = plt.subplots(figsize=(8.2, 4.6), dpi=200)
fig.patch.set_facecolor("white")
ax.set_facecolor("white")

names = [s[0] for s in STRAINS]
tds = [s[3] for s in STRAINS]
colours = [s[5] for s in STRAINS]

bars = ax.bar(names, tds, color=colours, width=0.62, zorder=2)

# value labels
for bar, td in zip(bars, tds):
    ax.text(bar.get_x() + bar.get_width() / 2, td + 0.045, f"{td:.2f} h",
            ha="center", va="bottom", fontsize=11, color=INK, fontweight="semibold")

# individual wells, where there is more than one
for i, (_, _, _, _, wells, _) in enumerate(STRAINS):
    if len(wells) > 1:
        # spread the wells horizontally so near-identical values stay visible
        offsets = [(k - (len(wells) - 1) / 2) * 0.16 for k in range(len(wells))]
        ax.scatter([i + o for o in offsets], wells, facecolors="white",
                   edgecolors=INK, s=28, zorder=4, linewidths=1.1)
        lo, hi = min(wells), max(wells)
        ax.plot([i, i], [lo, hi], color=INK, linewidth=1.1, zorder=3)

ax.set_ylabel("doubling time (h)", fontsize=11, color=INK)
ax.set_ylim(0, 1.62)
ax.set_yticks([0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.2, 1.4, 1.6])
ax.tick_params(axis="both", labelsize=10.5, colors=INK, length=0)
ax.grid(axis="y", color=LINE, linewidth=1, zorder=0)
ax.set_axisbelow(True)
for side in ("top", "right", "left"):
    ax.spines[side].set_visible(False)
ax.spines["bottom"].set_color(LINE)

ax.set_title("Exponential-phase doubling time per strain",
             fontsize=13, color=INK, fontweight="semibold", loc="left", pad=14)

fig.text(0.012, 0.055,
         "All strains 1.31–1.35 h; differences ≤ 0.04 h (≤ 3 %).",
         fontsize=8.6, color=MUTED)
fig.text(0.012, 0.016,
         "WT: mean of 2 wells, dots = wells; others n = 1 well.  "
         "Background: B6 (non-growing) subtracted.",
         fontsize=8.6, color=MUTED)

fig.tight_layout(rect=(0, 0.085, 1, 1))

out = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                   "..", "figures", "fig_doubling_times.png")
fig.savefig(out, facecolor="white")
print("wrote", os.path.normpath(out))
