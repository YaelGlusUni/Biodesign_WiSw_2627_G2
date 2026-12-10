# Growth Curve – yeast doubling times

Python scripts that calculate the exponential-phase doubling time of yeast cultures from a
**Tecan Spark** OD600 kinetic export (.xlsx), and plot selected strains.

## Setup
```
pip install -r requirements.txt
```

## Files
| File | What it does |
|---|---|
| `growth_rate.py` | Reads the export, subtracts the blank, fits every well, writes a results table (xlsx + csv) and a PDF with one plot per well |
| `plot_selection.py` | Two graphs for chosen wells/groups: growth curves (log OD) and a doubling-time bar chart |
| `test_growth_rate.py` | Validation with simulated growth curves of known doubling time |
| `plate_layout.csv` | Plate layout (`well, label, group`). Wells with a `group` are plotted by `plot_selection.py`; wells sharing a group are replicates |
| `sample_map_template.csv` | Empty well → group template for `growth_rate.py --sample-map` |

The plate-reader data and the generated results are not in the repository (`.gitignore`).
Put the export in this folder, or pass its path as the first argument.

## Usage
```
python growth_rate.py my_export.xlsx --blank-wells B6            # one blank well
python growth_rate.py my_export.xlsx --blank-wells B6 C6 D6      # triplicate blanks
python growth_rate.py my_export.xlsx --background-constant 0.127 # no blank well on the plate
python growth_rate.py my_export.xlsx --sample-map sample_map.csv # adds mean ± SD per group
python growth_rate.py --help                                     # all options

python plot_selection.py my_export.xlsx --layout plate_layout.csv --order syn-GFP TEF-GFP WT
python test_growth_rate.py
```
All defaults (blank wells, OD limits, window size, R² cutoff, colours, …) are in the
`CONFIG` block at the top of `growth_rate.py` and the top of `plot_selection.py`.
Results are written to `<export name>_growth_results/` next to the input file.

## Method
1. **Loading** – the header row is found by searching for the `Cycle Nr.` cell, so exports with
   any metadata length work. Time is converted to hours; non-numeric readings (e.g. `OVER`)
   become missing values; footer rows are dropped.
2. **Background** – mean of the blank wells at each time point is *subtracted* (never divided).
   Alternatives: a constant background, or none (then every well is flagged, because a
   constant offset flattens ln(OD) and makes doubling times too long: ~1.85 h instead of
   ~1.29 h on our test plate). With ≥ 2 blank wells, 3 × SD between blanks is reported as the
   detection limit; with one blank it only reflects reader noise.
3. **Point filter** – blank-corrected OD between 0.05 and 0.8 (raised to 3 × SD if higher).
4. **Sliding window** – ln(OD) vs. time, linear fit over 12 consecutive points (1 h).
   Windows with R² ≥ 0.98 are kept and the steepest one is chosen:
   μ = slope (1/h), doubling time = ln 2 / μ. Windows that jump over removed points are rejected.
5. **Flags** – no fit; doubling time outside 0.8–5 h; window covering < 0.5 doublings (slow
   growers: use `--window 24`); maximum slope > 10 % above the median of the top-5 windows.
6. **Replicates** are averaged *after* fitting.

## Validation
`test_growth_rate.py` simulates lag → exponential → linear growth with plate background,
well-to-well offsets and the reader noise measured on our plate. Known doubling times of
1.0–1.6 h are recovered within ~2 % on average (worst well < 10 %). The max-slope rule makes
doubling times slightly short (~2 %). For doubling times of 2–4.5 h a 1 h window is too short
(flagged); a 2 h window recovers them within ~6 %.

## Note on the blank of the 2026-12-08 plate
B6 contains YDK901-1 cells that cannot grow under selection, not medium only, so subtracting it
also removes the inoculum OD. Absolute doubling times may be a few % short (≈ +3 % per 0.007 OD
lower true background); comparisons between strains are unaffected. Use medium-only wells as
blanks on future plates.
