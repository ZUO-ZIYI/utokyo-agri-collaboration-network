# Changelog

## V1 — 2026-12-01

Initial version for sharing the overseas collaboration analysis add-on.

### Included

- Google Sheets member and publication input from the existing researchmap data workflow.
- Crossref metadata plus PubMed DOI/PMID lookup and per-author affiliations.
- ROR institution and country matching, with Japan-affiliation exclusion.
- Per-researcher results, separate rows for multiple institutions, incremental inserts and duplicate prevention.
- English result headers, review diagnostics, caching and request limits.
- English introduction, installation guide and input/output documentation.

### Limitations of V1

V1's data sources and lookup flow do not provide complete author affiliations for every paper. Missing and ambiguous records remain under review. Further metadata or permitted publisher/full-text sources must be evaluated before extending coverage.

### Validation

Underlying logic: 31 synthetic tests and separate live GAS verification on 2026-11-30, including a repeat run without new duplicate rows. V1 changes the release label and documentation only; it does not add another metadata source or change the analysis behavior.
