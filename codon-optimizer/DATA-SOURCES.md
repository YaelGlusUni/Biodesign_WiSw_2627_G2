# Data sources and licensing

Assessment of whether the codon usage data embedded in `codon-optimizer.html`
may be redistributed in a public web app. Written for a user in Germany (EU),
so both US and EU positions are covered.

**This is a research summary, not legal advice.** If the app is commercialised
or spun out, take it to Heidelberg's technology transfer office. On these facts
the risk is low.

---

## Short answer

Embedding four 64-value codon frequency tables is fine, including commercially.
The one thing worth changing is the *source* you cite, not the plan: Kazusa
publishes CUTG with **no licence at all**, so prefer a source that carries an
explicit public-domain dedication.

## 1. Kazusa CUTG — no stated terms

The Kazusa Codon Usage Database publishes no licence, no terms-of-use page and
no redistribution statement. This is a genuine absence rather than something
hidden: the database front page and the `readme_codon.html` "Announcement" page
carry no copyright or terms, and the institute site has a privacy page but no
terms-of-use page. The site footer carries only a generic
`© Kazusa DNA Research Institute` boilerplate.

The readme asks for one thing only, under a "Please cite" heading:

> Nakamura, Y., Gojobori, T. and Ikemura, T. (2000) "Codon usage tabulated from
> the international DNA sequence databases: status for the year 2000."
> *Nucleic Acids Research* **28**, 292.

The NAR paper states the compiled files "are now freely available through the
internet" and lists FTP mirrors, but sets out no conditions of use. The paper's
own copyright (Oxford University Press) covers the article text, not the data.

So: no explicit permission to redistribute, but equally **no non-commercial or
academic-only restriction** — there is nothing there to restrict.

Also note the data is **frozen at GenBank release 160.0 (June 2007)**.

## 2. Upstream data — unrestricted

CUTG is computed from GenBank/INSDC. NCBI's policy:

> NCBI places no restrictions on the use or distribution of the GenBank data.

with the caveat that individual submitters may claim rights in their own
submissions. That caveat cannot reach an aggregate frequency computed across
millions of coding sequences.

## 3. Copyright in the numbers themselves

**United States — not copyrightable.** *Feist v. Rural Telephone Service*,
499 U.S. 340 (1991): facts are not original to an author, and a compilation
needs minimal creativity in selection or arrangement. Codon frequencies are
measured facts, and the arrangement (64 codons, standard order, per-thousand
frequencies) is dictated by the subject matter.

**EU sui generis database right — almost certainly does not subsist.** This is
the decisive point, and it is a territoriality argument rather than a
substantiality one. Article 11 of Directive 96/9/EC limits the right to
databases whose makers are nationals or habitual residents of a Member State,
or companies formed under Member State law. Kazusa DNA Research Institute is
Japanese, and Japan has no sui generis database right of its own. Article 11(3)
permits the Council to extend protection to third-country databases by
agreement; no such agreement with Japan appears to exist.

**Even if it did subsist**, four tables would not be a substantial part.
Article 7(1) protects against extraction of a substantial part evaluated
qualitatively or quantitatively; CUTG spans ~35,779 organisms, so four of them
is quantitatively negligible. *BHB v William Hill* (C-203/02) ties qualitative
substantiality to the investment in obtaining, verifying and presenting *that
part*, which is tiny here. Article 7(5), on repeated systematic extraction of
insubstantial parts, does not bite on a one-time extraction. German
transposition in § 87b UrhG mirrors this wording.

**Do not rely on the research or TDM exceptions.** Article 3 of the DSM
Directive 2019/790 and § 60d UrhG permit reproductions and extractions *for the
purpose of text and data mining*; § 87c UrhG permits distribution to the public
only for court or authority proceedings and public security. Publishing a web
app is neither. Invoking the exception would also imply you need one — and
would tie you to non-commercial research use. The real defence is simpler: no
protectable right subsists.

## 4. Better-licensed alternatives

**python-codon-tables** (Edinburgh Genome Foundry) is the direct precedent —
Kazusa-derived tables redistributed as bundled data, for years, publicly:

> released on Github under the CC0 (Public Domain) license

<https://github.com/Edinburgh-Genome-Foundry/codon-usage-tables>

Its README states the tables are from kazusa.or.jp with the Nakamura 2000
citation, and adds "no warranty whatsoever, please cross-check the codon usage
with other sources if you are not sure." DNA Chisel (MIT, same lab) consumes
them.

**CoCoPUTs / HIVE-CUTs** is the better *data*. Athey et al. (2017) BMC
Bioinformatics 18:391 is CC BY 4.0, and BMC's standard waiver applies CC0 to
the data; the paper states the database "is available for use by all, including
both academics and non-academics." It is RefSeq-based and far more current than
Kazusa's 2007 freeze, so human and mouse numbers are better.

## 5. What this project does

**The tables are no longer Kazusa-derived.** As of 2026-10-21 they are computed
directly from NCBI RefSeq and CCDS coding sequences, which sidesteps the
licensing question entirely — NCBI distributes this data without restriction,
and the frequencies are statistical facts computed over it.

| Organism | Source | CDSs | Codons |
|---|---|---|---|
| *H. sapiens* | CCDS consensus human | 35,509 | 20,713,953 |
| *E. coli* K-12 | GCF_000005845.2 (ASM584v2) | 3,887 | 1,203,492 |
| *S. cerevisiae* | GCF_000146045.2 (R64) | 6,004 | 2,931,340 |
| *M. musculus* | CCDS consensus mouse | 27,091 | 15,159,075 |

This also removes the 2007 freeze: Kazusa CUTG stopped at GenBank release 160,
while these are current RefSeq/CCDS releases.

The earlier transcribed-from-memory tables were checked against this data
before replacement and correlated at r = 0.995–0.9999, but contained one real
defect: mouse arginine ranked AGG above AGA, so every arginine in a
mouse-optimized sequence took the wrong codon. See `validation/README.md`.

Regenerate or re-verify at any time with the scripts in `validation/`.

### Attribution

Not legally required, and no longer owed to Kazusa since the data no longer
comes from there. The app footer credits NCBI RefSeq/CCDS with accessions and
totals. If you publish work using this tool, cite the RefSeq assemblies you
actually used; `validate_tables.py` prints the CDS and codon counts to quote.

## Sources

- <https://www.kazusa.or.jp/codon/> and <https://www.kazusa.or.jp/codon/readme_codon.html>
- <https://www.ncbi.nlm.nih.gov/genbank/> and <https://www.ncbi.nlm.nih.gov/home/about/policies/>
- Directive 96/9/EC, Articles 7 and 11; German UrhG §§ 87a–87c, § 60d
- Directive 2019/790 (DSM), Article 3
- <https://pmc.ncbi.nlm.nih.gov/articles/PMC102460/> (Nakamura 2000)
- <https://pmc.ncbi.nlm.nih.gov/articles/PMC5581930/> (Athey 2017)
- <https://github.com/Edinburgh-Genome-Foundry/codon-usage-tables>
- <https://www.fda.gov/about-fda/about-website/website-policies>

### Not fully verified

- The Kazusa FTP README could not be read (FTP unsupported; the HTTP mirror
  returns 403). The canonical web readme carries no terms.
- That no Article 11(3) third-country agreement exists was not confirmed
  against a primary EU source. Insubstantiality is an independent defence, so
  the conclusion holds either way.
