# v1.2 data format

Match the header names and case shown below. The script locates columns by header name. The default input tab names are `test` and `published_papers`.

## Member input — test

The existing seven-column layout is supported:

| 研究部門 | 研究室 | 職名 | 氏名 | ふりがな | rm_id | rm_link |
| --- | --- | --- | --- | --- | --- | --- |

The analysis uses `氏名` and `rm_id` / `rm_link`. Each row needs a name and a researchmap ID or profile URL. IDs are case-sensitive. An ID and URL must point to the same researcher. Each member ID must be unique.

Legacy `researcher_name` / `researcher_id` headers are also supported. No real member entries are included in this release.

## Paper input — published_papers

| Header | Requirement |
| --- | --- |
| `researcher_id` | Required header. It identifies the listed researcher. |
| `publication_date` | Required. It supplies the paper date. |
| `identifiers.doi` | Required header. A single valid DOI is needed for an author lookup. Cells support a DOI string or a JSON string array. |
| `paper_title.en` or `paper_title.ja` | At least one title header is required. English is preferred when present. |
| `publication_name.en`, `publication_name.ja` | Optional journal names. |
| `identifiers.pm_id` | Optional PMID, used for PubMed lookup when available. A returned record must match the requested DOI. |
| `@id` | Optional official researchmap paper URL used for conservative member matching or conflict detection. |

Supported dates include Google Sheets date cells, valid Sheets date serials, and year/month/day text. Year- or month-only dates that overlap the five-year or future-date boundary require review. Future papers are not added. Multiple or conflicting DOIs and conflicting dates go to checks.

## Output

`Collaboration` uses these English headers:

1. Researcher
2. researchmap ID
3. Overseas Coauthor
4. ORCID
5. Institution / University
6. Country / Region
7. Country Code
8. Original Affiliation
9. ROR
10. Publication Date
11. Paper Title
12. Journal
13. DOI
14. Paper URL
15. Assessment Basis
16. Review Status
17. Metadata Retrieved At
18. Author Position

`Collaboration_Checks` headers are Researcher, researchmap ID, Publication Date, Paper Title, DOI, Author, ORCID, Status, Notes, Original Affiliations, Source URL, Metadata Retrieved At.

`_Collaboration_Cache` stores metadata and retry state in a hidden tab.

## Summary and collaborator counts

Both reporting tabs use a rolling five-year window ending on the run date in the spreadsheet's time zone. Known correction notices are excluded from the metrics.

| Sheet | Fields and counting rules |
| --- | --- |
| `Collaboration_Summary` | One row per roster researcher with the period, total papers, internationally coauthored papers, international coauthorship rate, unique international collaborators, and provisional collaborator identities. A paper is international when it has at least one qualifying coauthor. The rate divides that paper count by all in-period papers in the input, including records without a usable DOI. A zero denominator produces a blank rate. |
| `Collaboration_By_Collaborator` | One row per roster researcher and collaborator identity. `Count` is the number of distinct shared papers with eligible affiliation evidence. An author with several affiliations on the same paper still contributes one to `Count`. Rows are sorted by count within each roster researcher. Reported countries and institutions, ORCID when available, and identity basis are included. |

Identity grouping prefers ORCID. When grouping relies on a normalized name, the identity or link is provisional. Affiliation countries describe the location reported for the paper.

## Common statuses

| Status | Meaning |
| --- | --- |
| `OVERSEAS_REPORTED` | Available paper affiliations were resolved outside Japan. This does not prove completeness. |
| `OVERSEAS_REPORTED_STALE` | Uses previously successful cached metadata after a refresh could not complete. |
| `REVIEW_REQUIRED_PUBMED` | A saved row needs review after new PubMed-related exclusion or matching evidence. |
| `EXCLUDED_JAPAN` | At least one reported affiliation is Japanese; the whole author is excluded on that paper. |
| `MISSING_AFFILIATIONS` | No usable author affiliation in the available metadata. |
| `AFFILIATION_REVIEW` | Available evidence is insufficient to classify the author confidently. |
| `INSTITUTION_NAME_REVIEW` | The overseas country is confirmed and counts in the statistics. The institution name still needs review. |
| `SUPERSEDED_INSTITUTION_LABEL` | A historical country-only row has a corresponding named affiliation and is no longer counted separately. |
| `PUBMED_NOT_INDEXED` | No corresponding PubMed record was found by the implemented DOI search. |
| `PUBMED_LOOKUP_REVIEW` | PubMed lookup or record validation needs review; read Notes. |
| `PUBMED_AUTHOR_MATCH_REVIEW` | Author identity evidence conflicts across sources. |
| `PUBMED_AUTHOR_LIST_DIFFERENCE` | Author counts differ across sources. The script evaluates usable author-level evidence separately. |
| `PUBMED_CORRECTION_NOTICE` / `PUBMED_CORRECTION_REVIEW` | A linked correction, retraction or relevant notice requires review. |
| `SAVED_RESULT_REVIEW` | A checks entry explaining why a saved row was flagged. |
| `PENDING_*` | A query is waiting for another batch or service backoff. |
| `RESEARCHER_SUMMARY` | Current per-member paper, result and diagnostic counts. |
| `ROSTER_NAME_MATCH` | A name matches the member roster and is excluded pending identity verification. |
| `NO_DOI` / `MULTIPLE_DOIS` / `INVALID_DOI` | No single usable DOI is available. |
| `DATE_BOUNDARY_REVIEW` | Date precision is insufficient at the window boundary. |

See the Notes and source links for the specific record. The summary counts confirmed overseas results, including accepted cached results marked stale.
