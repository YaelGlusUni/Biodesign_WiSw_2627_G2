# Validation

Checks the optimizer's embedded codon usage tables against real coding
sequences, and the genetic code against real genes.

## What this does and does not test

**It does not compare optimizer output to a native gene.** That would be the
wrong test. A codon optimizer is supposed to produce a sequence that differs
from the native one — natural genes are not CAI-maximal, and carry regulatory
structure and evolutionary history the optimizer deliberately discards. A high
identity to the native sequence would be a sign something is wrong, not right.

What can be checked against known sequences:

1. **Translation fidelity.** Every real CDS, translated with the app's genetic
   code, must give a clean protein: one terminal stop, no internal stop.
2. **Table accuracy.** Recompute codon usage from genuine CDS sets and diff it
   against the constants in the app, including whether any synonym changes rank.
3. **CAI calibration.** Genes independently known to be highly expressed should
   score higher than lowly expressed ones.

## Running it

Download the CDS sets (any directory; keep them out of this one):

```bash
mkdir -p refseq && cd refseq
B=https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF
curl -O "$B/000/005/845/GCF_000005845.2_ASM584v2/GCF_000005845.2_ASM584v2_cds_from_genomic.fna.gz"
curl -O "$B/000/146/045/GCF_000146045.2_R64/GCF_000146045.2_R64_cds_from_genomic.fna.gz"
curl -o human.fna.gz https://ftp.ncbi.nlm.nih.gov/pub/CCDS/current_human/CCDS_nucleotide.current.fna.gz
curl -o mouse.fna.gz https://ftp.ncbi.nlm.nih.gov/pub/CCDS/current_mouse/CCDS_nucleotide.current.fna.gz
```

Rename the two genome files to `ecoli.fna.gz` and `yeast.fna.gz`, then:

```bash
python -I validation/validate_tables.py codon-optimizer.html refseq
```

`-I` is deliberate: it stops Python importing anything from the directory
holding downloaded data.

To regenerate the tables rather than just check them:

```bash
python -I validation/regen_tables.py codon-optimizer.html refseq > regen.out
python -I validation/apply_tables.py codon-optimizer.html regen.out
```

`regen_tables.py` prints every codon whose synonym rank would change before
printing the replacement constant, so you can see what a refresh would do to
optimizer output before applying it.

## Result of the run on 2026-10-21

Across 72,491 real coding sequences (~40 million codons), **zero translation
failures** — the genetic code implementation is correct.

The tables then embedded had been transcribed from published Kazusa-style
values rather than computed, and held up well but not perfectly:

| Organism | r (frequencies) | mean abs diff /1000 | optimal codon agrees |
|---|---|---|---|
| *H. sapiens* | 0.9957 | 0.60 | 19/19 |
| *E. coli* K-12 | 0.9999 | 0.14 | 19/19 |
| *S. cerevisiae* | 0.9993 | 0.26 | 19/19 |
| *M. musculus* | 0.9975 | 0.45 | **18/19** |

One real defect: for mouse arginine the transcribed table ranked AGG above AGA,
while real CCDS data has AGA ahead (12.48 vs 12.36 per 1000). Every arginine in
a mouse-optimized sequence got the wrong codon. Three other mid-rank
reorderings (human Ser, *E. coli* Leu, yeast Ser and Val) affected only swap
preference order.

**The tables were then replaced with the computed values**, and a rerun now
reports r = 1.0000, 19/19 optimal codons and no synonym reordered for all four
organisms. Frequencies are stored to two decimals: at one decimal, human Ser
TCA and AGT both rounded to 13.0 and produced a spurious rank difference.

One genuine tie survives — *E. coli* TCC and AGT are both 8.62 per 1000. Both
the app and these scripts break ties on the codon string, so rankings are
reproducible rather than left to the sort implementation.

### An independent sanity check

Nothing tells the tables which codons are "rare", yet *E. coli* arginine ranks
as `CGC > CGT > CGG > CGA > AGA > AGG`, putting AGA (1.94) and AGG (1.07) last.
Those are exactly the rare arginine codons known to stall heterologous
expression in *E. coli*. Yeast independently puts AGA first (21.02), which is
likewise correct. The tables reproduce textbook biology they were never told.

### CAI calibration

Computed against each genome's own usage, highly expressed genes score above
lowly expressed ones, as they should:

- *S. cerevisiae*: high 0.819 (TEF1/TEF2 highest at 0.84, then PDC1, TDH3,
  PGK1, ADH1, ENO2, FBA1) vs low 0.702. Clean separation.
- *E. coli*: high 0.770 (groL 0.79, tufB 0.78) vs low 0.719. Separation is real
  but narrower.

**Caveat worth knowing.** The app computes CAI against *genome-wide* codon
usage. Sharp & Li's original CAI uses a reference set of highly expressed genes
instead, which spreads the scale much further. Genome-wide CAI is compressed —
here the median gene sits near 0.70–0.74 and the 10th–90th percentile spans
only ~0.61–0.79 — so the app's CAI values are comparable between runs of this
tool but are *not* directly comparable to published Sharp & Li CAI figures.
That also explains why *E. coli* recA scores 0.79 despite being in the "low"
marker set; it is moderately expressed, and the compressed scale flatters it.
