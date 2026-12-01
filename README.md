# utokyo-agri-collaboration-network — v1.1

This branch updates the Google Apps Script module that identifies overseas coauthors and their institutions from published papers. It uses the existing Google Sheets inputs and outputs from V1.

## Changes from V1

- **Institution and country detection.** The script can use a country explicitly stated in a clear paper affiliation. It uses ROR when the address needs further verification and retains the original affiliation text for review.
- **Multiple affiliations.** Distinct institutions are recorded separately, including institutions in the same country. Department, college, and laboratory affiliations can be grouped under the same university when the parent university and address are clear. The script can also recognize duplicate versions of an address with different comma formatting.
- **Author matching.** Crossref and PubMed author matching now tolerates differences in hyphens and spaces within names. Matches still require a unique author within the paper, and conflicting ORCIDs require review.
- **Correction notices.** A correction notice is skipped as a separate publication. An original paper linked to an ordinary correction can proceed through affiliation checks. Retractions, expressions of concern, and corrections identifiable from available metadata as involving authors or affiliations remain subject to review.

## Run the update

1. Open the spreadsheet containing `test` and `published_papers`.
2. Choose **Extensions → Apps Script**. Replace the contents of the existing `Collaboration.gs` with the v1.1 script and save.
3. Run `checkOverseasCollaborationInput` to validate the input if this is your first run.
4. Run `updateOverseasCollaborations`. If your ARC-BRES spreadsheet already has the menu entry, you can also choose **Social media → Update collaborations**.
5. Review the results in `Collaboration` and the diagnostic records in `Collaboration_Checks`.

## How to read the results

Each result row represents one listed researcher, paper, coauthor, and institution. A coauthor with a reported Japanese affiliation on that paper is excluded from overseas results. The analysis uses affiliations as reported for each paper.

Missing affiliations, uncertain institution matches, and PubMed DOI mismatches can still require review. This version queries Crossref, PubMed, and ROR and makes no OpenAlex requests.

## Verification

The updated workflow was checked against an exported spreadsheet. For DOI `10.1111/mec.16902`, the previously flagged hyphenated author names appeared in the results. For DOI `10.1007/s00425-024-04564-2`, overseas affiliations were recorded under the original paper, and its correction notice was skipped under its separate DOI.
