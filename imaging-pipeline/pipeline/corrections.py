"""Camera dark subtraction and flat-field (illumination) correction."""
import numpy as np
from scipy import ndimage as ndi

from . import config as C
from .io_utils import read_dark, read_stack


def prepare_dark() -> np.ndarray:
    """Dark frame with single-frame read noise removed (3x3 median keeps hot/fixed pixels' offset)."""
    return ndi.median_filter(read_dark(), size=3)


def build_flatfields(wells, dark):
    """Build one flat-field per channel from the purified GFPxRFP mix wells.

    flat = median over all mix fields of view of (mix - dark) / median(mix - dark),
    then Gaussian-smoothed and scaled to mean 1.  A median across views ignores
    the odd cell or debris particle in the mix.

    Returns (flats: dict ch -> 2D array, stats: list of dicts for the report).
    """
    ref_files = wells.loc[wells.label == C.REFERENCE, ["well", "file"]].values
    flats, stats = {}, []
    per_ch = {ch: [] for ch in C.FLATFIELD_CHANNELS}
    per_well = {}
    for well, f in ref_files:
        a = read_stack(f)
        for ch in C.FLATFIELD_CHANNELS:
            for p in range(a.shape[0]):
                im = a[p, C.CH[ch]] - dark
                per_ch[ch].append(im / np.median(im))
                per_well.setdefault((well, ch), []).append(im / np.median(im))
    for ch, ims in per_ch.items():
        med = np.median(np.stack(ims), axis=0)
        flat = ndi.gaussian_filter(med, C.FLAT_SMOOTH_SIGMA_PX)
        flat /= flat.mean()
        flats[ch] = flat.astype(np.float32)
        # consistency between the two mix wells: correlation of their own smoothed flats
        wf = [ndi.gaussian_filter(np.median(np.stack(v), 0), C.FLAT_SMOOTH_SIGMA_PX)
              for (w, c), v in per_well.items() if c == ch]
        r = np.corrcoef(wf[0].ravel(), wf[1].ravel())[0, 1] if len(wf) == 2 else np.nan
        stats.append({"channel": ch, "n_images": len(ims),
                      "flat_min": float(flat.min()), "flat_max": float(flat.max()),
                      "corner_to_centre": float(flat[:200, :200].mean() / flat[922:1122, 924:1124].mean()),
                      "between_mix_wells_corr": float(r)})
    return flats, stats


def correct(img: np.ndarray, ch: str, dark: np.ndarray, flats: dict) -> np.ndarray:
    """(raw - dark) / flat.  Channels without a flat-field get dark subtraction only."""
    out = img - dark
    if ch in flats:
        out = out / flats[ch]
    return out
