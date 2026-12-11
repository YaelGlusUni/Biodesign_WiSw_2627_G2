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

# Sample colours and order match the brightness figures (plots/*_per_sample.svg).
# panel: (fluorophore, [(sample, replicate, label, colour), ...], low-signal samples)
PANELS = [
    ("GFP", [("ENO2 mNG", 1, "ENO2\nmNG", "#9ad695"), ("SEM1 mNG", 1, "SEM1\nmNG", "#3ea85b"),
             ("Syn_GFP", 1, "SynGFP\ncolony 1", "#006b2b"), ("Syn_GFP", 2, "SynGFP\ncolony 2", "#006b2b"),
             ("TEF_GFP", 1, "TEF-GFP\nwell 1", "#00441b"), ("TEF_GFP", 2, "TEF-GFP\nwell 2", "#00441b")],
     {("Syn_GFP", 2)}),
    ("RFP", [("ENO2 mSc", 1, "ENO2\nmSc", "#fc8c6c"), ("SEM1 mSc", 1, "SEM1\nmSc", "#eb382b"),
             ("Syn_RFP", 1, "SynRFP\ncolony 1", "#a20e15"), ("Syn_RFP", 2, "SynRFP\ncolony 2", "#a20e15"),
             ("TEF_RFP", 1, "TEF-RFP\nwell 1", "#67000d"), ("TEF_RFP", 2, "TEF-RFP\nwell 2", "#67000d")],
     {("SEM1 mSc", 1)}),
]
NO_SIGNAL = {("TEF_RFP", 1), ("TEF_RFP", 2)}     # median ~0 above autofluorescence


def main():
    d = pd.read_csv(CSV)
    fig, axes = plt.subplots(1, 2, figsize=(10.5, 4.6), dpi=200, sharey=True)
    fig.patch.set_facecolor("white")
    for ax, (fluor, samples, low) in zip(axes, PANELS):
        ax.set_facecolor("white")
        for i, (name, rep, label, c) in enumerate(samples):
            row = d[(d["sample"] == name) & (d["replicate"] == rep)].iloc[0]
            key = (name, rep)
            if key in NO_SIGNAL:
                ax.text(i, 2, "no signal\nabove\nbackground", ha="center", va="bottom",
                        fontsize=8.2, color=MUTED, style="italic")
                continue
            v = row["robust_cv_percent"]
            # same look as the brightness figures: light fill, solid outline
            ax.bar(i, v, width=0.6, color=c, alpha=0.3, linewidth=0, zorder=2)
            ax.bar(i, v, width=0.6, fill=False, edgecolor=c, linewidth=1.6, zorder=3,
                   hatch="////" if key in low else None)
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
        ax.axvline(1.5, color=LINE, linewidth=1.2, zorder=1)
        ax.text(0.5, 58, "reference fusions", ha="center", fontsize=8.6, color=MUTED)
        ax.text(3.5, 58, "our constructs", ha="center", fontsize=8.6, color=MUTED)
    axes[0].set_ylabel("robust CV (%)", fontsize=11, color=INK)
    axes[0].set_ylim(0, 62)
    fig.suptitle("Gene expression noise per sample (robust CV)",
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
