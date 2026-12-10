# Yeast FP imaging pipeline

Analyses the 60x widefield ND2 images (GFP, mCherry, BFP, brightfield) of yeast FP constructs listed in
`Annotation_Images.xlsx`.

**Whole plate (current default).** Images in `All_wells/20261209_172644_566/`, outputs in `results_plate/`.
The sheet *all groups* defines groups 1–4: group N occupies plate rows 2N−1 and 2N (G1 = A–B, G2 = C–D, G3 = E–F,
G4 = G–H), columns 1–6, laid out as in the sheet (#1 SynGFP, #2 TEFGFP, #3 SynRFP, #4 TEFRFP, each in duplicate, plus
four fusion-protein controls). Column 7 (sheet *Annotation*) holds the plate-wide BY4741, Medium and GFPxRFP wells.
The earlier group-2-only run is kept in `results/` (data in the project folder itself).

In this repository: `results_plate/` (whole plate) and `results_group2/` (the group-2 run, with the slide
figures) hold the reports, tables and figures. The raw ND2 images, Cellpose masks and per-field QC images are
not included (several GB); open `report.html` in a browser to see everything.

## Run

```powershell
python run_pipeline.py segment     # Cellpose segmentation, ~95 s per field on CPU, cached in results_plate/masks
python run_pipeline.py analyze     # everything else, ~10 minutes
python run_pipeline.py report      # only redraw figures + report from the last analysis
```

Segmentation only needs to run once; `analyze` reuses the cached masks. Use `--redo-seg` to redo them.
All thresholds are in `pipeline/config.py`.

## Steps

| # | Step | How |
|---|------|-----|
| 1 | Camera dark | `Dark-noise.nd2` (3x3 median) subtracted from every fluorescence image |
| 2 | Flat-field | GFP & mCh: median of all GFPxRFP mix fields (G07, H07), smoothed, mean = 1; image = (raw − dark) / flat. BFP has no reference (not in the mix): dark subtraction only |
| 3 | Segmentation | Cellpose-SAM on brightfield (2x downsampled) |
| 3b | Budding vs overlap | Touching pairs are classified. **Optical overlap**: the cell underneath has a concave "bite" filled by its neighbour (> 4 % of its convex hull) → both cells excluded. **Bud**: smaller partner (≤ 0.8 of mother area), elongated buds point at the mother → merged with the mother into one cell. Otherwise: two separate touching cells |
| 4a | Background | Median of corrected pixels > 15 px from any object, per field and channel |
| 4b | Autofluorescence | Median of BY4741 cells, subtracted per channel (≈ 0 at these exposures) |
| 5 | Intensity | Per cell: area, mean, median, sum, p95 for GFP/mCh/BFP; saturated cells flagged |
| 6a | FP amount | `pct_of_ref` = 100 × net cell mean / reference, reference = mean over G07/H07 of (mix − Medium). Also `fold_of_ref` and total signal (mean × area) |
| 6b | Nuclear % | No nuclear marker: nucleus = 0.9 µm-radius disk at the brightest smoothed spot in the cell. `nuc_pct` = net signal in disk / net cell signal; `nc_ratio` = nuclear / cytoplasmic mean; `nuc_rel_ENO2` = relative to the cytoplasmic ENO2 control in the same channel. Expressing cells only |
| 7 | Cells analysed | QC pass (not at image edge, not overlapping, 8–100 µm², not saturated); Syn/TEF constructs also BFP+ (integration marker) |

Out-of-focus fields are found automatically from brightfield edge steepness (`FOCUS_MIN_STEEPNESS`) and are
neither segmented nor measured; extra manual exclusions go in `pipeline/config.py` → `EXCLUDE_FIELDS`.

## Outputs (`results_plate/`)

- **`report.html`**: the automatic report (open in any browser; single file, figures embedded):
  rationale and samples used per step → QC (signal vs annotation check, images per sample, excluded unfocused
  images, flat-field, reference, autofluorescence) → plate overview (bar plots per construct with the four groups
  side by side, pooled histograms per group, fusion-protein controls, per-strain table) → one section per group
  (results table, per-sample histograms, fold-change plots GFP and RFP, nuclear plot, segmentation examples)
- `results.xlsx`: per strain, per well, reference values, autofluorescence, flat-field QC, per-field QC, methods, per cell
- `per_cell.csv`, `per_well_summary.csv`, `per_strain_summary.csv`
- `fig_plate_*.png` (all groups), `fig_histograms_*_G<n>.png`, `fig_fold_change_*_G<n>.png`, `fig_nuclear_pct_G<n>.png`
- `qc/<well>_p<pos>.png`: brightfield with outlines (green single, cyan mother+bud, red overlap excluded,
  yellow edge excluded) and the GFP/mCh composite with the nucleus disk drawn
- `flatfield_*.tif/png`, `masks/*.tif`

## Caveats

- Nuclear % is marker-free and from 2D widefield images: out-of-focus cytoplasm above and below the nucleus
  adds to the disk. Compare strains against the non-nuclear reference ENO2 rather than reading the values as true fractions.
- GFP and mCh percentages are relative to different references and are not comparable with each other.
- The two mix wells differ (H07 is ~2x brighter than G07); the reference is their mean.
- ENO2 (the non-nuclear reference for nuclear %) is only in group 2 and is used for all groups.
