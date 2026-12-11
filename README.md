# UTokyo Agricultural Collaboration Network

Version 1.3 is based on v1.2. This Google Apps Script project measures overseas coauthorship for a roster of researchers using the researchmap-fed `test` and `published_papers` tabs in Google Sheets.

## What's new in v1.3

- Compare overseas collaboration by the country and institution reported in the papers. The institution table includes a name-based type and an ROR identifier when available.
- View a five-year overview and annual metrics in `Collaboration_Summary`. The overview comes first, followed by four metric columns for each year.
- Find overseas researchers who coauthored papers with at least two roster members. The shared-collaborator table shows the connection count, papers per roster member, and distinct papers across all of those members.

The default reporting period covers the current calendar year through the run date and the four preceding calendar years. Existing affiliation records can include older papers. Reported affiliation countries describe institutional locations for each paper.

## Output sheets

| Sheet | Contents |
| --- | --- |
| `Collaboration` | Saved coauthor and affiliation records with source evidence and review status |
| `Collaboration_Checks` | Current exclusions, review items, and queries waiting for another batch |
| `Collaboration_Summary` | Five-year overview and calendar-year metrics for each roster researcher |
| `Collaboration_By_Collaborator` | Distinct joint papers per collaborator, ranked for each roster researcher |
| `Collaboration_By_Country` | Distinct joint papers and collaborators per overseas affiliation country or region |
| `Collaboration_By_Institution` | Distinct joint papers and collaborators per overseas institution |
| `Collaboration_Shared_Collaborators` | Overseas collaborators connected to at least two roster researchers |

## Run the update

1. Prepare the `test` and `published_papers` tabs. The separate [`code_v1.1.gs`](code_v1.1.gs) importer is included for installations that need it.
2. In **Extensions → Apps Script**, install or replace [`Collaboration.gs`](Collaboration.gs). This file contains the v1.3 collaboration module.
3. Run `checkOverseasCollaborationInput`, then `updateOverseasCollaborations`. The existing **Social media → Update collaborations** menu runs the same update.

Crossref supplies paper metadata, PubMed can provide supplementary records, ROR helps identify institutions, and OpenAlex can supply missing affiliation evidence with a DOI-based fallback. Incomplete metadata can understate the results. Identity links based on names appear as provisional.

See the [setup and upgrade guide](USAGE.md), [data format and counting rules](DATA_FORMAT.md), and [changelog](CHANGELOG.md).
