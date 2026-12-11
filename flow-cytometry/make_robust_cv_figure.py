"""Draw the robust-CV figure used on the project site (Flow cytometry, Group 2 summary).

Reads the exported per-sample results of the 10 December 2026 run and compares the
cell-to-cell spread (robust CV) of every Group 2 sample, one panel per fluorophore.

    python make_robust_cv_figure.py

Writes ../figures/fig_robust_cv_G2.png
"""

import os

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
CSV = os.path.join(HERE, "results", "flow-cytometry-results_2026-12-10", "results_per_sample.csv")
OUT = os.path.join(HERE, "..", "figures", "fig_robust_cv_G2.png")

INK = "#1b2328"
MUTED = "#6b7880"
LINE = "#e2e6e9"
CONTROL = "#9aa5ab"

# panel: (fluorophore, construct colour, [(sample, replicate, label), ...], low-signal samples)
PANELS = [
    ("GFP", "#2e8b57", [("Syn_GFP", 1, "SynGFP\ncolony 1"), ("Syn_GFP", 2, "SynGFP\ncolony 2"),
                        ("TEF_GFP", 1, "TEF-GFP\nwell 1"), ("TEF_GFP", 2, "TEF-GFP\nwell 2"),
                        ("ENO2 mNG", 1, "ENO2\nmNG"), ("SEM1 mNG", 1, "SEM1\nmNG")],
     {("Syn_GFP", 2)}),
    ("RFP", "#c0392b", [("Syn_RFP", 1, "SynRFP\ncolony 1"), ("Syn_RFP", 2, "SynRFP\ncolony 2"),
                        ("TEF_RFP", 1, "TEF-RFP\nwell 1"), ("TEF_RFP", 2, "TEF-RFP\nwell 2"),
                        ("ENO2 mSc", 1, "ENO2\nmSc"), ("SEM1 mSc", 1, "SEM1\nmSc")],
     {("SEM1 mSc", 1)}),
]
NO_SIGNAL = {("TEF_RFP", 1), ("TEF_RFP", 2)}     # median ~0 above autofluorescence


def main():
    d = pd.read_csv(CSV)
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 4.6), dpi=200, sharey=True)
    fig.patch.set_facecolor("white")
    for ax, (fluor, colour, samples, low) in zip(axes, PANELS):
        ax.set_facecolor("white")
        for i, (name, rep, label) in enumerate(samples):
            row = d[(d["sample"] == name) & (d["replicate"] == rep)].iloc[0]
            key = (name, rep)
            if key in NO_SIGNAL:
                ax.text(i, 2, "no signal\nabove\nbackground", ha="center", va="bottom",
                        fontsize=8.2, color=MUTED, style="italic")
                continue
            is_control = name.startswith(("ENO2", "SEM1"))
            c = CONTROL if is_control else colour
            v = row["robust_cv_percent"]
            if key in low:
                ax.bar(i, v, width=0.66, color="white", edgecolor=c, hatch="////",
                       linewidth=1.2, zorder=2)
            else:
                ax.bar(i, v, width=0.66, color=c, linewidth=0, zorder=2)
            ax.text(i, v + 1, f"{v:.0f}%", ha="center", va="bottom", fontsize=10,
                    color=INK, fontweight="bold")
        ax.set_xticks(range(len(samples)))
        ax.set_xticklabels([s[2] for s in samples], fontsize=9, color=INK)
        ax.set_title(f"{fluor} channel", fontsize=12, color=INK, fontweight="bold",
                     loc="left")
        ax.grid(axis="y", color=LINE, linewidth=1, zorder=0)
        ax.set_axisbelow(True)
        for side in ("top", "right", "left"):
            ax.spines[side].set_visible(False)
        ax.spines["bottom"].set_color(LINE)
        ax.tick_params(axis="both", length=0, labelsize=9.5, colors=INK)
        ax.axvline(3.5, color=LINE, linewidth=1.2, zorder=1)
        ax.text(1.5, 58, "our constructs", ha="center", fontsize=8.6, color=MUTED)
        ax.text(4.5, 58, "reference fusions", ha="center", fontsize=8.6, color=MUTED)
    axes[0].set_ylabel("robust CV (%)", fontsize=11, color=INK)
    axes[0].set_ylim(0, 62)
    fig.suptitle("Cell-to-cell spread of fluorescence per sample (robust CV)",
                 fontsize=13, color=INK, fontweight="bold", x=0.012, ha="left")
    fig.text(0.012, 0.035,
             "Robust CV = (P84.13 − P15.87) / 2 / median of the single cells. Hatched: signal "
             "close to autofluorescence, so the spread partly reflects background.",
             fontsize=8.4, color=MUTED)
    fig.text(0.012, 0.005,
             "Values are comparable within a channel, not between the GFP and RFP panels.",
             fontsize=8.4, color=MUTED)
    fig.tight_layout(rect=(0, 0.07, 1, 0.95))
    fig.savefig(OUT, facecolor="white")
    print("wrote", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
