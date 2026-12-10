# Codon Optimizer

A self-contained web app that converts an amino acid sequence into an
expression-optimized DNA sequence. One HTML file, vanilla JavaScript, no
backend, no build step, no dependencies — open `codon-optimizer.html` in a
browser and it runs entirely client-side.

## Input

Auto-detects and normalizes three formats:

- single-letter — `MKTLLLTLVVVTIVCLDLGAVGNK`
- three-letter — `Met-Lys-Thr` or `Met Lys Thr`
- FASTA, including multi-sequence (each gets its own result tab)

Non-standard residues (X, B, Z, U) are flagged with their positions and left
out of the coding sequence rather than guessed at. The normalized sequence is
shown back before anything is computed.

## Pipeline

**1. CAI selection.** Pick the highest relative-adaptiveness codon at every
position. Met → ATG, Trp → TGG, stop codon is yours to choose.

**2. GC targeting.** Slide a 60-nt window in 3-nt steps; repair any window more
than ±10 points off target, worst first, accepting a swap only if it strictly
reduces local deviation and keeps CAI above a configurable floor.

**3. Forbidden motif removal.** Restriction sites (EcoRI, BamHI, HindIII, NcoI,
XhoI, NdeI — individually selectable), homopolymer runs ≥6 nt, and internal
Shine–Dalgarno sequences for bacterial hosts. Each fix is re-checked so it
cannot introduce a new site next door; anything unfixable is flagged rather
than silently left in.

Changing the expression host proposes that host's own coding GC as the target
(human 52%, *E. coli* 52%, yeast 40%, mouse 52%), which stays fully editable.

## Output

FASTA at 60 nt/line, length and GC statistics including per-codon-position GC,
CAI, a dependency-free SVG sliding-window GC chart, the codon chosen at each
amino acid with its rank among synonyms, a per-step pipeline log, the forbidden
sequence report, and copy / download buttons.

## Codon usage data

Computed directly from RefSeq and CCDS coding sequences, not transcribed from a
published table:

| Organism | Source | CDSs | Codons |
|---|---|---|---|
| *H. sapiens* | CCDS consensus human | 35,509 | 20,713,953 |
| *E. coli* K-12 | GCF_000005845.2 (ASM584v2) | 3,887 | 1,203,492 |
| *S. cerevisiae* | GCF_000146045.2 (R64) | 6,004 | 2,931,340 |
| *M. musculus* | CCDS consensus mouse | 27,091 | 15,159,075 |

Verified against those same sequences: zero translation failures across all
72,491 CDSs (~40 million codons). See [`validation/`](validation/) to re-run or
regenerate, and [`DATA-SOURCES.md`](DATA-SOURCES.md) for provenance and the
licensing assessment.

## Known limitations

Worth reading before trusting the output:

- **CAI here is referenced to genome-wide codon usage**, not to a
  highly-expressed reference set as in Sharp & Li (1987). Values compare
  validly between runs of this tool but not with published CAI figures.
- **No 5′ mRNA secondary structure minimization.** For bacterial expression
  this is arguably a larger determinant of yield than codon adaptation
  (Kudla et al. 2009, *Science* 324:255) — check the first ~45 nt by hand.
- **Maximizing CAI removes natural translational pauses**, which can matter for
  co-translational folding of eukaryotic proteins in bacteria. Codon
  harmonization is not implemented.
- The optimizer is **greedy local search**, not a global optimum.
- Restriction sites are pre-checked generically — uncheck the ones your cloning
  strategy does not use, so no CAI is spent avoiding them.

## Extending it

The code is structured so these slot in: adding an organism means adding one
`USAGE` entry (weights, host GC default and the dropdown follow automatically);
5′ structure minimization would be a step 4 in `optimize()`; harmonization
replaces the step-1 selector rather than adding a step.
