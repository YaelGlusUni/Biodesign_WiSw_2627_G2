"""Per-field background and per-cell measurements (whole cell + marker-free nucleus)."""
import numpy as np
from scipy import ndimage as ndi
from skimage.measure import regionprops
from skimage.morphology import binary_dilation, binary_erosion, disk

from . import config as C
from .corrections import correct


def background_mask(labels: np.ndarray) -> np.ndarray:
    """Pixels far from every segmented object."""
    occupied = ndi.binary_dilation(labels > 0, iterations=C.BG_EXCLUDE_DILATE_PX)
    return ~occupied


def nucleus_in_cell(img_bgsub: np.ndarray, cell_mask: np.ndarray, r_px: int):
    """Marker-free nucleus: disk of radius r around the brightest smoothed spot inside the cell.

    img_bgsub and cell_mask are crops of the same shape.  Returns (nucleus mask, (row, col)).
    """
    sm = ndi.gaussian_filter(img_bgsub, C.NUC_SMOOTH_SIGMA_PX)
    search = binary_erosion(cell_mask, disk(C.NUC_EDGE_ERODE_PX))
    if search.sum() == 0:
        search = cell_mask
    masked = np.where(search, sm, -np.inf)
    rc = np.unravel_index(np.argmax(masked), masked.shape)
    yy, xx = np.ogrid[:cell_mask.shape[0], :cell_mask.shape[1]]
    nuc = ((yy - rc[0]) ** 2 + (xx - rc[1]) ** 2 <= r_px ** 2) & cell_mask
    return nuc, rc


def measure_fov(raw: np.ndarray, labels: np.ndarray, merged: np.ndarray, info: dict,
                dark: np.ndarray, flats: dict):
    """raw: (C, Y, X) one field of view.  Returns (cell rows, background dict, nucleus centres)."""
    corr = {ch: correct(raw[C.CH[ch]], ch, dark, flats) for ch in C.FLUO}
    bgm = background_mask(labels)
    bg = {ch: float(np.median(corr[ch][bgm])) for ch in C.FLUO}
    bg["bg_fraction"] = float(bgm.mean())
    sub = {ch: corr[ch] - bg[ch] for ch in C.FLUO}

    r_px = int(round(C.NUC_RADIUS_UM / C.PIXEL_UM))
    pad = r_px + 6
    H, W = merged.shape
    rows, centres = [], []
    for rp in regionprops(merged):
        lab = rp.label
        if lab not in info:
            continue
        r0, c0, r1, c1 = rp.bbox
        r0, c0, r1, c1 = max(r0 - pad, 0), max(c0 - pad, 0), min(r1 + pad, H), min(c1 + pad, W)
        m = merged[r0:r1, c0:c1] == lab
        area = int(m.sum())
        row = {"cell_id": lab, "area_px": area, "area_um2": area * C.PIXEL_UM ** 2,
               "centroid_y": rp.centroid[0], "centroid_x": rp.centroid[1],
               "eccentricity": rp.eccentricity, **info[lab]}
        sat = False
        for ch in C.FLUO:
            v = sub[ch][r0:r1, c0:c1][m]
            row[f"{ch}_mean"] = float(v.mean())          # background-subtracted
            row[f"{ch}_median"] = float(np.median(v))
            row[f"{ch}_sum"] = float(v.sum())
            row[f"{ch}_p95"] = float(np.percentile(v, 95))
            sat |= bool((raw[C.CH[ch], r0:r1, c0:c1][m] >= C.SATURATION).any())
        row["saturated"] = sat
        for ch in ("GFP", "mCh"):
            crop = sub[ch][r0:r1, c0:c1]
            nuc, rc = nucleus_in_cell(crop, m, r_px)
            row[f"{ch}_nuc_sum"] = float(crop[nuc].sum())
            row[f"{ch}_nuc_area_px"] = int(nuc.sum())
            row[f"{ch}_nuc_y"] = rc[0] + r0
            row[f"{ch}_nuc_x"] = rc[1] + c0
        rows.append(row)
    return rows, bg, r_px


def measure_reference(raw: np.ndarray, dark: np.ndarray, flats: dict):
    """Mean corrected signal of a whole mix / blank field (robust: median of the field)."""
    return {ch: float(np.median(correct(raw[C.CH[ch]], ch, dark, flats))) for ch in C.FLUO}
