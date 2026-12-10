"""All tunable settings for the yeast FP imaging pipeline live here."""
import re
from pathlib import Path

# ---------------------------------------------------------------- paths
ROOT = Path(__file__).resolve().parents[1]
# whole plate (all groups).  The first run on group 2 only used DATA_DIR = ROOT and OUT_DIR = ROOT / "results".
DATA_DIR = ROOT / "All_wells" / "20261209_172644_566"   # folder with the .nd2 files
ANNOTATION_XLSX = ROOT / "Annotation_Images.xlsx"
DARK_FILE = DATA_DIR / "Dark-noise.nd2"
OUT_DIR = ROOT / "results_plate"
MASK_DIR = OUT_DIR / "masks"         # cached Cellpose masks (slow step)
QC_DIR = OUT_DIR / "qc"

# ---------------------------------------------------------------- channels
# index in the ND2 'C' axis
CH = {"GFP": 0, "mCh": 1, "BFP": 2, "BF": 3}
FLUO = ["GFP", "mCh", "BFP"]
FLATFIELD_CHANNELS = ["GFP", "mCh"]  # BFP absent from the purified mix -> no flat-field
PIXEL_UM = 0.108333                  # from ND2 metadata
SATURATION = 65000                   # raw counts considered saturated (16-bit camera)

# ---------------------------------------------------------------- well roles (by annotation text)
PARENTAL = "BY4741"
BLANK = "Medium"
REFERENCE = "GFPxRFP"

# which channel reports the FP of each strain (matched on label text)
def fp_channel(label: str):
    s = str(label)
    if any(k in s for k in ("GFP", "mNG")) and "RFP" not in s:
        return "GFP"
    if any(k in s for k in ("RFP", "mSc")) and "GFP" not in s:
        return "mCh"
    return None

# construct strains carrying the BFP integration marker
def is_bfp_construct(label: str):
    s = re.sub(r"^G\d+\s+", "", str(label))        # 'G1 SynGFP 1' -> 'SynGFP 1'
    return s.startswith("Syn") or s.startswith("TEF")

# non-nuclear reference: a cytoplasmic protein, = "no nuclear enrichment", per channel (group 2; used for the whole plate)
CYTO_CONTROL = {"GFP": "ENO2-mNG", "mCh": "ENO2-mSc"}

# construct order inside a group, and the plate groups
CONSTRUCTS = {"GFP": ["SynGFP", "TEFGFP"], "mCh": ["SynRFP", "TEFRFP"]}
# RdYlGn palette: greens for GFP, reds for RFP (mCherry channel); one shade per group, darkest = group 1
RDYLGN = {"GFP": "#1a9850", "mCh": "#d73027"}                     # main colour of each channel
GROUP_SHADES = {"GFP": {1: "#006837", 2: "#1a9850", 3: "#66bd63", 4: "#a6d96a"},
                "mCh": {1: "#a50026", 2: "#d73027", 3: "#f46d43", 4: "#fdae61"}}

# ---------------------------------------------------------------- field-of-view QC
# Automatic: a field is excluded as out of focus when its brightfield edge steepness (qc.focus_metrics)
# is below FOCUS_MIN_STEEPNESS.  In-focus fields score 0.5-0.9, defocused ones < 0.1.
FOCUS_MIN_STEEPNESS = 0.3
FOCUS_MIN_OBJECT_FRAC = 0.005        # fewer object pixels than this: focus not assessable, field kept
# Manual extra exclusions: well -> {position: reason}
EXCLUDE_FIELDS = {}

# ---------------------------------------------------------------- flat-field
FLAT_SMOOTH_SIGMA_PX = 40            # Gaussian smoothing of the averaged mix image

# ---------------------------------------------------------------- segmentation
SEG_DOWNSCALE = 2                    # Cellpose runs on BF downsampled 2x (4x faster, same quality)
CELLPOSE_NITER = 200
CONTACT_DILATE_PX = 3                # gap tolerated between touching objects (full-res px)

# mother/bud vs optical overlap (see segmentation.classify_contacts)
BUD_MAX_AREA_RATIO = 0.8             # bud area / mother area must be <= this
NECK_MAX_RATIO = 1.0                 # contact-band length / bud diameter must be <= this
OVERLAP_BITE_FRAC = 0.04             # neighbour fills > this fraction of a cell's convex hull -> overlap
CROWDED_MIN_NEIGHBOURS = 3           # flag (not exclude) cells touching this many others

# cell filters (merged mother+bud object)
MIN_CELL_AREA_UM2 = 8.0
MAX_CELL_AREA_UM2 = 100.0

# ---------------------------------------------------------------- background
BG_EXCLUDE_DILATE_PX = 15            # pixels this close to any object are not background

# ---------------------------------------------------------------- nuclear (marker-free)
NUC_SMOOTH_SIGMA_PX = 2.0            # smoothing before finding the brightest spot
NUC_RADIUS_UM = 0.9                  # yeast nucleus ~1.8 um diameter
NUC_EDGE_ERODE_PX = 4                # search for the spot away from the cell edge
EXPRESSING_Z = 3.0                   # cell counts as expressing if net signal > Z * SD of BY4741 cells
