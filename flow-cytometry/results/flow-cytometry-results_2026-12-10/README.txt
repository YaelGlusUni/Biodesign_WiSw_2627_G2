Flow cytometry results, exported 2026-12-10 17:54 (app build 2026-12-10 17:21)

Contents
  results.xlsx  Excel workbook: per sample the events and % in every gate, median, median − background and noise in each channel; per strain / construct; notes
  results_per_sample.csv  one row per sample (and per channel for controls): event counts and fluorescence statistics
  results_per_construct.csv  mean and SD of the replicate medians per strain / construct
  analysis_settings.txt  files, channels, gates, options and methods used (for the lab notebook)
  gates.json  the gates; can be loaded again in the Gating step
  sample_annotation.csv  names, roles, fluorophores, strains / constructs and replicates from the Samples step
  plots/  all plots as SVG and PNG

CSV format: Excel (English) / R / Python: comma-separated, decimal point.
Empty cells mean "not available" (for example no SD with only one replicate).

Column names in results_per_sample.csv
  events_all / events_<gate>     number of events in all / in each gate
  n_measured                     events in the results population used for the statistics
  median, gmean                  median and geometric mean fluorescence (a.u.)
  robust_cv_percent              (P84.13 - P15.87) / 2 / median, in %
  mean, sd, cv                   arithmetic mean, standard deviation and SD / mean of all events
  noise_cv2                      gene expression noise: (SD / mean)^2
  fano_factor                    variance / mean (a.u.)
  noise_cv2_minus_autofluorescence  (variance - variance of control) / (mean - mean of control)^2
  median_minus_autofluorescence  median minus the median of the non-fluorescent control
  relative_to_reference          median (or corrected median) divided by the mean of the reference
  percent_positive               % of events above the 99th percentile of the control
