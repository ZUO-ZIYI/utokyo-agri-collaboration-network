# V1 data format

Column lookup uses header names, not a fixed column number. Match the spelling and case shown below. The default input tab names are `test` and `published_papers`.

## Member input: test

The existing seven-column layout is supported:

| 研究部門 | 研究室 | 職名 | 氏名 | ふりがな | rm_id | rm_link |
| --- | --- | --- | --- | --- | --- | --- |

Only `氏名` and `rm_id` / `rm_link` are read for analysis. Keep the other columns for member maintenance. Each data row needs a name and a researchmap ID or profile URL. IDs are case-sensitive; an ID and URL pointing to different profiles are rejected. Duplicate member IDs are rejected.

Legacy `researcher_name` / `researcher_id` headers are also supported. No real member entries are included in this release.

## Paper input: published_papers

| Header | Requirement |
| --- | --- |
| `researcher_id` | Required header; identifies the listed researcher. |
| `publication_date` | Required; a valid paper date. |
| `identifiers.doi` | Required header; each eligible paper needs one unambiguous DOI. A DOI string or JSON string array is supported. |
| `paper_title.en` or `paper_title.ja` | At least one title header is required; English is preferred when present. |
| `publication_name.en`, `publication_name.ja` | Optional journal names. |
| `identifiers.pm_id` | Optional PMID; used before DOI search and validated against the returned DOI. |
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

`_Collaboration_Cache` is a hidden internal cache. Do not treat it as the result table.

## Common statuses

| Status | Meaning |
| --- | --- |
| `OVERSEAS_REPORTED` | Available paper affiliations were resolved outside Japan. This does not prove completeness. |
| `OVERSEAS_REPORTED_STALE` | Uses previously successful cached metadata after a refresh could not complete. |
| `REVIEW_REQUIRED_PUBMED` | A saved row needs review after new PubMed-related exclusion or matching evidence. |
| `EXCLUDED_JAPAN` | At least one reported affiliation is Japanese; the whole author is excluded on that paper. |
| `MISSING_AFFILIATIONS` | No usable author affiliation in the available metadata. |
| `AFFILIATION_REVIEW` | The institution or country cannot be resolved confidently. |
| `PUBMED_NOT_INDEXED` | No corresponding PubMed record was found by the implemented DOI search. |
| `PUBMED_LOOKUP_REVIEW` | PubMed lookup or record validation needs review; read Notes. |
| `PUBMED_AUTHOR_MATCH_REVIEW` | No unique author match across sources. |
| `PUBMED_AUTHOR_LIST_REVIEW` | Author lists differ between sources. |
| `PUBMED_CORRECTION_NOTICE` / `PUBMED_CORRECTION_REVIEW` | A linked correction, retraction or relevant notice requires review. |
| `SAVED_RESULT_REVIEW` | A checks entry explaining why a saved row was flagged. |
| `PENDING_*` | A query is waiting for another batch or service backoff. |
| `RESEARCHER_SUMMARY` | Current per-member paper, result and diagnostic counts. |
| `ROSTER_NAME_MATCH` | A name matches the member roster and is excluded pending identity verification. |
| `NO_DOI` / `MULTIPLE_DOIS` / `INVALID_DOI` | No single usable DOI is available. |
| `DATE_BOUNDARY_REVIEW` | Date precision is insufficient at the window boundary. |

This table covers common statuses, not every technical error code. Read the Notes and source links for the specific record. Missing data and review items must not be counted as confirmed overseas results.
