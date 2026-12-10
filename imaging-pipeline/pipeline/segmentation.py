"""Cell segmentation (Cellpose-SAM on brightfield) and mother/bud vs optical-overlap logic."""
import numpy as np
import tifffile
from skimage.measure import regionprops
from skimage.morphology import disk, binary_dilation
from skimage.transform import resize

from . import config as C

_MODEL = None


def _model():
    global _MODEL
    if _MODEL is None:
        from cellpose import models
        _MODEL = models.CellposeModel(gpu=False)
    return _MODEL


def segment_bf(bf: np.ndarray) -> np.ndarray:
    """Run Cellpose on a (downsampled) brightfield image; return full-res uint16 labels."""
    s = C.SEG_DOWNSCALE
    small = resize(bf, (bf.shape[0] // s, bf.shape[1] // s), anti_aliasing=True, preserve_range=True)
    masks, _, _ = _model().eval(small, niter=C.CELLPOSE_NITER)
    full = resize(masks, bf.shape, order=0, preserve_range=True, anti_aliasing=False)
    return full.astype(np.uint16)


def get_masks(well: str, pos: int, bf: np.ndarray, redo=False) -> np.ndarray:
    """Cached segmentation: results/masks/<well>_p<pos>.tif."""
    C.MASK_DIR.mkdir(parents=True, exist_ok=True)
    f = C.MASK_DIR / f"{well}_p{pos}.tif"
    if f.exists() and not redo:
        return tifffile.imread(f)
    m = segment_bf(bf)
    tifffile.imwrite(f, m, compression="zlib")
    return m


def _contacts(labels: np.ndarray):
    """For every object: neighbour -> contact length (px), from a band of width CONTACT_DILATE_PX."""
    d = C.CONTACT_DILATE_PX
    se = disk(d)
    out = {}
    H, W = labels.shape
    for rp in regionprops(labels):
        r0, c0, r1, c1 = rp.bbox
        r0, c0, r1, c1 = max(r0 - d - 1, 0), max(c0 - d - 1, 0), min(r1 + d + 1, H), min(c1 + d + 1, W)
        sub = labels[r0:r1, c0:c1]
        own = sub == rp.label
        ring = binary_dilation(own, se) & ~own
        nb, counts = np.unique(sub[ring], return_counts=True)
        out[rp.label] = {int(n): c / d for n, c in zip(nb, counts) if n != 0}
    return out


def classify_contacts(labels: np.ndarray):
    """Decide, for every pair of touching objects, whether it is a mother+bud or an optical overlap.

    Rules (thresholds in config):
      * optical overlap: when one cell lies over another, Cellpose gives the shared pixels to the
        top cell, so the hidden cell gets a concave "bite" that its neighbour fills.  Measured as
        bite = |convex hull(A) & B| / |A| (both directions); bite > OVERLAP_BITE_FRAC -> overlap.
        A bud or a merely touching cell stays convex, so its bite is ~0.
        Both objects are excluded from intensity measurements: their signals add up in widefield.
      * bud: smaller partner (area ratio <= BUD_MAX_AREA_RATIO), contact no wider than
        NECK_MAX_RATIO x bud diameter; if the bud is elongated its long axis must point at the
        mother.  Each mother takes at most one bud, and a bud cannot be a mother.
      * anything else: two separate cells that merely touch (kept as individual cells).

    Returns merged label image (bud pixels relabelled to the mother), dict cell_id -> info,
    and dict (small, big) -> {"class", "bite", "neck", "area_ratio"} for QC.
    """
    props = {rp.label: rp for rp in regionprops(labels)}
    contacts = _contacts(labels)
    H, W = labels.shape

    def bite(p, q):
        """Fraction of p's area by which q fills p's convex hull."""
        r0, c0, r1, c1 = p.bbox
        hull = p.image_convex
        return float((hull & (labels[r0:r1, c0:c1] == q.label)).sum()) / p.area

    overlap = set()
    candidates = []                      # (contact, bud, mother)
    pair_class = {}
    for i, nbs in contacts.items():
        for j, clen in nbs.items():
            if j <= i or j not in props:
                continue
            a, b = (i, j) if props[i].area <= props[j].area else (j, i)
            pa, pb = props[a], props[b]
            clen = max(clen, contacts.get(j, {}).get(i, 0))
            neck = clen / max(pa.equivalent_diameter_area, 1)
            ratio = pa.area / pb.area
            bt = max(bite(pa, pb), bite(pb, pa))
            rec = {"bite": bt, "neck": neck, "area_ratio": ratio}
            if bt > C.OVERLAP_BITE_FRAC:
                overlap.update((a, b))
                pair_class[(a, b)] = {"class": "overlap", **rec}
                continue
            aligned = True
            if pa.eccentricity > 0.5:
                v = np.array(pb.centroid) - np.array(pa.centroid)
                axis = np.array([np.cos(pa.orientation), np.sin(pa.orientation)])  # (row, col)
                cosang = abs(v @ axis) / (np.linalg.norm(v) + 1e-9)
                aligned = cosang > np.cos(np.deg2rad(40))
            if ratio <= C.BUD_MAX_AREA_RATIO and neck <= C.NECK_MAX_RATIO and aligned:
                candidates.append((clen, a, b))
                pair_class[(a, b)] = {"class": "bud_candidate", **rec}
            else:
                pair_class[(a, b)] = {"class": "touching", **rec}

    bud_of, used = {}, set()
    for clen, a, b in sorted(candidates, reverse=True):
        if a in used or b in used or a in overlap or b in overlap:
            continue
        bud_of[b] = a
        used.update((a, b))

    merged = labels.copy()
    lut = np.arange(labels.max() + 1, dtype=labels.dtype)
    for mother, bud in bud_of.items():
        lut[bud] = mother
    merged = lut[labels]

    buds = set(bud_of.values())
    info = {}
    for lab, rp in props.items():
        if lab in buds:
            continue
        parts = [lab] + ([bud_of[lab]] if lab in bud_of else [])
        nbrs = set()
        for p in parts:
            nbrs |= set(contacts.get(p, {}))
        nbrs -= set(parts)
        edge = any(props[p].bbox[0] == 0 or props[p].bbox[1] == 0 or
                   props[p].bbox[2] == H or props[p].bbox[3] == W for p in parts)
        info[lab] = {
            "n_parts": len(parts),
            "budded": lab in bud_of,
            "bud_area_px": props[bud_of[lab]].area if lab in bud_of else 0,
            "mother_area_px": rp.area,
            "overlap": any(p in overlap for p in parts),
            "n_neighbours": len(nbrs),
            "touches_edge": edge,
            "mother_solidity": rp.solidity,
        }
    return merged, info, pair_class
