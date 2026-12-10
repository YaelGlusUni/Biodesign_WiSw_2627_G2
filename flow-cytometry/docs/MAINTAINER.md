# Maintainer notes

## What students get
One file: `dist/flow-cytometry.html`. It contains everything (code, styles,
Web Worker) and needs no internet and no installation. Share it by
- uploading it to Moodle / a file share (students download and double-click it), or
- hosting it on GitHub Pages and sending the link (see below).

## Project layout
```
build.py              joins src/ into dist/flow-cytometry.html
src/shell.html        page skeleton with build markers
src/css/app.css
src/core/ns.js        shared namespace (FC), works in page and worker
src/fcs/parser.js     FCS 2.0/3.0/3.1 reader
src/fcs/writer.js     FCS writer for tests and demo data
src/demo/synthetic.js demo data generator
src/worker/engine.js  analysis engine: holds event data, does the heavy work
src/worker/worker-main.js  Web Worker entry point
src/app/engine-client.js   starts the worker (falls back to running the engine on the page)
src/core/channels.js  channel roles and automatic detection (add new instrument names here)
src/core/csv.js       CSV reading/writing (comma, semicolon, tab)
src/core/annotations.js  sample annotation logic: key matching, CSV import/export, name patterns, checks
src/core/transforms.js   axis transforms (linear, log, biex = log with linear zone around 0) and auto ranges
src/core/hist2d.js    2D histograms and Gaussian smoothing (plots and density gate)
src/core/gating.js    gate membership, gate hierarchy, automatic gates, gate files
src/core/stats.js     median, gMean, robust CV, mean, SD, noise CV², Fano factor
src/core/axes.js      tick marks and labels
src/core/zip.js       ZIP writer (no compression), used for "Download all" and .xlsx
src/core/xlsx.js      Excel workbook writer
src/core/export.js    export tables (CSV, Excel sheets)
src/plots/scatter.js  density-coloured canvas scatter plot (base layer + overlay layer for gates)
src/plots/histogram.js   1D histogram with range gates
src/plots/gate-editor.js drawing and editing gates
src/plots/svgplots.js result plots (SVG) and PNG export
src/plots/palettes.js colour palettes (matplotlib colour maps)
src/app/main.js       app state, step navigation, channel-mapping bookkeeping
src/app/step-*.js     one file per step (load, channels, …)
src/app/boot.js       starts the app (must be the last script)
tests/tests.html      unit tests (open in a browser)
validation/compare_flowcal.py  independent check of the app's numbers (Python)
data/                 your own .fcs files for testing (git-ignored, never committed)
```
Sources are plain browser scripts (no ES modules), so both the built file and
`tests/tests.html` work when opened directly from disk.

## Build
Requires only Python 3 (no packages):
```
python build.py
```
To add a source file, add it to `ENGINE` (runs in the worker, and on the page
as a fallback) or `SCRIPTS` (page only) in `build.py`, and to `tests/tests.html`.

The footer of the app says whether the analysis runs in a background worker
or, as a fallback, on the page. If students report slowness, ask what it says.

## Test
Open `tests/tests.html` in a browser (double-click is fine). All tests must be
green before you share a new build. Then open `dist/flow-cytometry.html` and
load a few real files.

## Adding a fluorophore or an instrument
Fluorophores are listed once in `FLUORS` in `src/core/channels.js` (key, name,
colour, examples). A new entry automatically gets a row in Channels, a choice in
Samples, a panel in Results and columns in the exports. Name recognition for the
sample table is in `normFluor` in `src/core/annotations.js`; channel-name rules
for detection are the `*_RULES` lists in `src/core/channels.js`. Add a test in
`tests/channels.test.js`.

## Deploy to GitHub Pages

**Where it lives now:** in the `flow-cytometry/` folder of the group repository
[YaelGlusUni/Biodesign_WiSw_2627_G2](https://github.com/YaelGlusUni/Biodesign_WiSw_2627_G2),
which already publishes its `main` branch with GitHub Pages. The app is at
<https://yaelglusuni.github.io/Biodesign_WiSw_2627_G2/flow-cytometry/>.
To update it: change the sources in `flow-cytometry/src/`, run
`python build.py` and the tests in that folder, then commit and push to `main`.
`flow-cytometry/.gitignore` keeps `data/` and all `.fcs` files out of the
repository.

The steps below are for setting up a repository of its own instead.

GitHub Pages serves the files of a repository as a website, for free. Students
then only need the link.

1. **Create a repository** on github.com (New repository; public, because Pages
   on private repositories needs a paid plan). Do not add a README there.
2. **Check that no data will be published.** `.gitignore` excludes `data/` and
   all `*.fcs` / `*.lmd` files. Before the first push, run `git status` and make
   sure no measurement files are listed.
3. **Build and push** (in this folder):
   ```
   python build.py
   git add .
   git commit -m "Flow cytometry app"
   git branch -M main
   git remote add origin https://github.com/<user>/<repo>.git
   git push -u origin main
   ```
4. On github.com, open the repository and go to **Settings → Pages**. Under
   "Build and deployment" choose Source **Deploy from a branch**, branch
   **main**, folder **/ (root)**, and click **Save**.
5. After a minute the app is at `https://<user>.github.io/<repo>/`. The
   `index.html` in the root forwards to `dist/flow-cytometry.html`.

**Updating:** change the sources, run `python build.py` and the tests, then
`git commit` and `git push`. Pages updates within a minute or two; students may
need to reload the page.

The page is public, but it only contains the program: students' files are
opened in their own browser and never sent to GitHub or anywhere else.

## Checking the numbers (validation)
`validation/compare_flowcal.py` recomputes everything independently in Python:
it reads the `.fcs` files again (with [FlowCal](https://github.com/taborlab/FlowCal)
if installed, otherwise with its own small reader), applies the gates from the
gate file with numpy, and compares event counts in every gate, n, median, gMean,
robust CV, mean, SD and noise CV² with the app's `results_per_sample.csv`.

1. In the app: load the files, set the gates, then in Export use **Download all**
   (or download "Results per sample (CSV)" and "Gates (JSON)" separately).
2. Run:
   ```
   pip install numpy            # FlowCal optional: pip install FlowCal
   python validation/compare_flowcal.py --data data --gates gates.json --results results_per_sample.csv
   ```
   Every row should say `OK`. Counts must agree exactly, statistics within a
   relative 1e-4. The exit code is 0 when everything agrees.

Last run (2026-12-10, build 17:21, 13 seminar files from the BD FACSCanto,
gates Cells + Singlets, both fluorescence channels, built-in reader):
25 of 25 rows agree.

## Gate files (JSON)

"Save gates…" in the Gating step writes `gates_<date>.json` (format `yeast-flow-cytometry-gates`, version 1):

- `plots[]`: `id`, `parent` (`root` = all events, or the id of the plot whose gate defines the population shown), `name`, `type` (`2d` | `hist`), axes `x`/`y` = `{ ch, scale, tf, range }`, and `gate` = `{ shape, auto? }`.
- `shape` is `{ type: 'polygon', vertices: [[x, y], ...] }` or `{ type: 'range', min, max }`, in **raw channel values**. Gate edges are straight lines on the transformed axes (`tf`: `linear`, `log` with `floor`, or `biex` with width `w`: t = asinh(x/2w)/ln10 + log10(w)), so `tf` is part of the gate.
- `auto` (optional) records that the gate was set automatically (`fraction`, `sample`); loaded gates are used as saved, never recalculated.
- `resultPopulation`: `'auto'` or the id of the population used for fluorescence results.

Loading checks the structure, the hierarchy and that the channels exist in the loaded files (src/core/gating.js `fromFile`; tests in tests/gating.test.js).
