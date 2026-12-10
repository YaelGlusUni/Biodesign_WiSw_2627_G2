"""Join the Group 2 green and red fold-change panels into one side-by-side figure.

The pipeline writes one figure per channel; the site shows them together, the way
fig_nuclear_ratio_G2.png already presents both channels side by side.

    python make_g2_fold_figure.py

Reads  results_plate/fig_fold_change_{GFP,RFP}_G2.png
Writes ../figures/fig_fold_change_G2.png
"""

import os
from PIL import Image, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "results_plate")
OUT = os.path.join(HERE, "..", "figures", "fig_fold_change_G2.png")

GAP = 24           # px between the panels
BG = (255, 255, 255)
FOOTNOTE_PX = 62   # the per-panel footnote, identical in both; the page caption says the same
MARGIN = 10        # white border kept after trimming

def prepare(name):
    """Drop the repeated footnote, then trim the surrounding white margin.

    Both panels carry the same footnote and a wide white border. Removing them
    lets the plotting area fill more of the image, so the axis labels stay
    legible when the figure is scaled down on the page."""
    img = Image.open(os.path.join(SRC, name)).convert("RGB")
    img = img.crop((0, 0, img.width, img.height - FOOTNOTE_PX))
    bbox = ImageChops.difference(img, Image.new("RGB", img.size, BG)).getbbox()
    if bbox:
        x0, y0, x1, y1 = bbox
        img = img.crop((max(0, x0 - MARGIN), max(0, y0 - MARGIN),
                        min(img.width, x1 + MARGIN), min(img.height, y1 + MARGIN)))
    return img


left = prepare("fig_fold_change_GFP_G2.png")
right = prepare("fig_fold_change_RFP_G2.png")

height = max(left.height, right.height)


def pad(img):
    """Centre an image vertically if the two panels differ in height."""
    if img.height == height:
        return img
    canvas = Image.new("RGB", (img.width, height), BG)
    canvas.paste(img, (0, (height - img.height) // 2))
    return canvas


left, right = pad(left), pad(right)

combined = Image.new("RGB", (left.width + GAP + right.width, height), BG)
combined.paste(left, (0, 0))
combined.paste(right, (left.width + GAP, 0))
combined.save(OUT)

print("wrote %s (%d x %d)" % (os.path.normpath(OUT), combined.width, combined.height))
