"""Field-of-view quality control: automatic focus detection on brightfield."""
import numpy as np
from scipy import ndimage as ndi

from . import config as C


def focus_metrics(bf: np.ndarray) -> dict:
    """Edge steepness of objects in brightfield, independent of how many cells are in the field.

    Object pixels = where the smoothed BF deviates > 8 % from the field median.  Steepness =
    95th percentile of the gradient magnitude on object pixels / 95th percentile of their
    contrast.  In-focus yeast have sharp walls (0.5-0.9); defocused blobs are smooth (< 0.1).
    """
    x = bf.astype(np.float32) / np.median(bf)
    dev = np.abs(ndi.gaussian_filter(x, 4) - 1)
    obj = dev > 0.08
    frac = float(obj.mean())
    if frac < 0.002:
        return {"object_fraction": frac, "focus_steepness": np.nan}
    g = ndi.gaussian_gradient_magnitude(x, 1.0)
    steep = float(np.percentile(g[obj], 95) / np.percentile(dev[obj], 95))
    return {"object_fraction": frac, "focus_steepness": steep}


def field_status(well: str, pos: int, m: dict):
    """Return (excluded_reason or '', note)."""
    manual = C.EXCLUDE_FIELDS.get(well, {}).get(pos)
    if manual:
        return manual, "manual exclusion"
    if m["object_fraction"] < C.FOCUS_MIN_OBJECT_FRAC:
        return "", "few cells: focus not assessable"
    if m["focus_steepness"] < C.FOCUS_MIN_STEEPNESS:
        return "out of focus", f"edge steepness {m['focus_steepness']:.2f} < {C.FOCUS_MIN_STEEPNESS}"
    return "", ""
