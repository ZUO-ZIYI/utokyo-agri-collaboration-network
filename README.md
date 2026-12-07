# UTokyo Agricultural Collaboration Network

This Google Apps Script project measures overseas coauthorship for a roster of researchers. Version 1.2 uses the existing researchmap-fed `test` and `published_papers` tabs in Google Sheets.

## What's new in v1.2

- `Collaboration.gs` integrates the overseas collaboration workflow with DOI-based OpenAlex fallback. Crossref supplies primary paper metadata, PubMed supplements it when needed, and ROR helps resolve institutions.
- Usable evidence from a verified source can support a result when another source lacks a record or returns a DOI mismatch. Conflicting identity or affiliation evidence can still require review.
- A reported Japanese affiliation excludes the author for that paper. When an overseas country can be verified, the institution may be shown as reported in the paper.
- The script adds two reporting tabs for a rolling five-year period. It counts distinct papers and collaborators without multiplying a coauthor's count by their affiliations.

| Sheet | Contents |
| --- | --- |
| `Collaboration` | Saved coauthor and affiliation records with their evidence and review status |
| `Collaboration_Checks` | Current exclusions, review items, and queries awaiting another batch |
| `Collaboration_Summary` | Total papers, internationally coauthored papers, coauthorship rate, and unique international collaborators per roster researcher |
| `Collaboration_By_Collaborator` | Shared-paper count for each collaborator, sorted within each roster researcher, with reported countries and institutions |

## Run the update

1. Prepare the two input tabs. The separate researchmap importer in [`code_v1.1.gs`](code_v1.1.gs) is available if you need it.
2. In **Extensions → Apps Script**, install or replace the collaboration module with [`Collaboration.gs`](Collaboration.gs).
3. Run `checkOverseasCollaborationInput`, then `updateOverseasCollaborations`. The existing **Social media → Update collaborations** menu runs the same function.

See [installation and operation](USAGE.md), [fields and counting rules](DATA_FORMAT.md), and the [changelog](CHANGELOG.md).

Affiliations reflect what is reported for each paper. The analysis does not determine anyone's nationality, and missing author or affiliation metadata can understate the totals. Cross-paper identities inferred from names are marked as provisional.

The v1.2 script was finalized on 2026-12-03 after offline regression checks against previously exported examples. Those checks are separate from executing the script in a live Google Sheet.
