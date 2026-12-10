# Yeast flow cytometry: fluorescent reporter analysis

A small web app for analysing flow cytometry data of yeast strains that carry a
fluorescent reporter (GFP, RFP, YFP, CFP or BFP) under different promoters. You
load your `.fcs` files, set the gates, and get the median fluorescence, gene
expression noise, plots and an Excel table.

**Your data stays on your computer.** The app runs entirely in your web
browser. Nothing is uploaded, and it works without an internet connection.

---

## Opening the app

Choose one of these:

- **From a link:** open the link your course gave you (GitHub Pages).
- **From a file:** download `flow-cytometry.html` and double-click it. It opens
  in your browser. Chrome, Edge and Firefox all work; Safari works too.

There is nothing to install.

To practise first, click **Load demo data** on the first page. It loads a
made-up experiment: a non-fluorescent control and three promoters (pTEF1, pADH1,
pCYC1) with GFP and with RFP, three replicates each.

---

## The six steps

### 1 · Load files
Drag your `.fcs` files onto the page, or click **choose files…**. You can add
more files later. The table shows each file's number of events and channels.

### 2 · Channels
Tell the app which detector measured which fluorophore. On the seminar
instrument (BD FACSCanto) this is:

| Fluorophore | Channel |
|---|---|
| GFP (e.g. mNeonGreen) | `488-B-A` |
| RFP (e.g. mScarlet, mCherry) | `561-C-A` |

The app guesses the channels from their names. Check every channel marked ⚠.
Leave fluorophores you did not use on "not used".

### 3 · Samples
Give every file:
- **a name**, shown in tables and plots;
- **its fluorophore**;
- **a strain / construct**, the same for all replicates of one strain (e.g.
  `pTEF1`);
- **a replicate number**;
- **a role**: *sample*, *control* (non-fluorescent strain, e.g. BY4741) or
  *exclude*.

Shortcuts:
- **Paste a key:** a list "short name → full name", e.g. `G1-1 → pTEF1-GFP_R1`.
- **Fill columns:** reads strain, fluorophore and replicate from names like
  `pTEF1-GFP_R1`.
- **Import a table:** a CSV file from Excel.

The app remembers your entries for the same files.

### 4 · Gating
You build the gates yourself, one plot after the other:

1. **Cells:** a dot plot of FSC-A vs SSC-A. Draw a polygon around the main cloud
   of cells to leave out debris.
2. **Single cells:** a histogram of SSC-W, showing the *Cells* population. Keep
   the main peak; doublets and clumps have longer pulses (larger W).

**Add standard gates** sets both of these automatically, and **Auto gate**
adjusts a single gate. Either way, always check the result.

The same gates are used for **every** sample, so all samples are analysed in the
same way. Use ◀ ▶ to look at each sample, and check the counts table at the
bottom: unusual samples are highlighted.

How to draw:
- Click to place corners. Click the first corner again (or double-click) to
  close the polygon.
- Drag corners or the whole gate to move them.
- Double-click an edge to add a corner. Right-click a corner to remove it.

**Save gates…** writes a gate file. Next time, **Load gates…** applies exactly
the same gates to new data.

### 5 · Results
For each fluorophore you get:
- a **plot of the median fluorescence** per sample (or averaged per strain);
- **overlaid histograms**, one curve per sample;
- **tables** per strain / construct and per sample.

Options:
- **Subtract autofluorescence:** subtracts the median of the control.
- **% positive:** the share of cells brighter than 99 % of the control cells.
- **Values relative to:** sets a reference strain to 1.
- Plot style (dots or bars), log scale, and a colour palette for each
  fluorophore (viridis, plasma, Greens, tab10, …). Click a sample's colour to
  change it.

Every plot can be downloaded as **SVG** (editable in Inkscape or Illustrator) or
**PNG**.

### 6 · Export
- **Excel workbook (.xlsx):** one row per sample with the events and % of parent
  in every gate, and for each channel the **median**, the **median minus
  background** (the control's median) and the **noise (CV²)**. A second sheet
  gives the mean ± SD per strain / construct.
- **Download all (ZIP):** the Excel file plus detailed CSV tables, all plots,
  the gate file, a settings file for your lab notebook and, if you want, the
  single-cell data.

Choose **German** CSV format if Excel puts everything in one column.

---

## What the numbers mean

| Value | Meaning |
|---|---|
| **Median** (a.u.) | Half of the cells are brighter, half dimmer. This is the main measure of promoter strength. "a.u." means arbitrary units of the instrument, so values are only comparable within one experiment with the same settings. |
| **Median − background** | The median minus the median of the non-fluorescent control: the signal that comes from the reporter. |
| **gMean** | Geometric mean (the average on a log scale), computed from the positive values only. |
| **Robust CV** | Cell-to-cell spread relative to the median: (P84.13 − P15.87) / 2 / median. |
| **Noise (CV²)** | Gene expression noise, (standard deviation / mean)² of all cells. It describes how much expression varies between genetically identical cells, independent of promoter strength. It is sensitive to outliers, so good gates matter. |
| **% positive** | The share of cells above the 99th percentile of the control. |
| **mean ± SD per strain** | Average and standard deviation of the biological replicates. You need at least 2 replicates for an SD. |

Different fluorophores are measured with different detectors, so a GFP value
cannot be compared with an RFP value.

---

## Problems?

- **"Choose at least one fluorescence channel":** go to step 2 and pick the
  channel of your fluorophore.
- **A sample has fewer than 5,000 cells (⚠):** its values are less reliable.
  Check its gates in step 4.
- **Excel shows everything in one column, or turns 1.5 into a date:** in Export,
  choose the German CSV format, or use the .xlsx file instead.
- **The app is slow:** the footer shows whether the analysis runs in a background
  worker. Tell your supervisor what it says.

For maintainers: see [docs/MAINTAINER.md](docs/MAINTAINER.md).
