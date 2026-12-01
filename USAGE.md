# Using V1

## Prepare the input

Use a Google spreadsheet containing populated `test` and `published_papers` tabs. The original researchmap importer can prepare these tabs. Alternatively, prepare equivalent data using the [required fields](DATA_FORMAT.md). This add-on does not itself fetch researchmap records or create the two input tabs.

## Install and run

1. Open the target Google spreadsheet and select **Extensions → Apps Script**.
2. Add a script file named `Collaboration`, paste the full contents of `Collaboration.gs`, and save it. If an older Collaboration file is present, replace that file; do not keep two copies of the same functions.
3. Use the V8 runtime. An existing Apps Script manifest with explicit scopes needs spreadsheet access and `script.external_request` for this module. The original SNS project's broader manifest does not need to be copied into a separate analysis project.
4. Select and run `checkOverseasCollaborationInput`. It checks the input and logs member and paper counts without calling external metadata APIs.
5. Select and run `updateOverseasCollaborations`. Complete Google authorization if requested. Review the permissions on the actual Google page.
6. Read the result and checks tabs. A `PENDING` status means some requests are waiting for the next batch or for service backoff; run the same function again later.

## Read the output

- `Collaboration`: one listed researcher, paper, author and institution per row. Multiple institutions use separate rows.
- `Collaboration_Checks`: exclusions, missing information, unresolved records and one summary per listed researcher. This tab is refreshed on each run.
- `_Collaboration_Cache`: hidden metadata and retry cache. It contains no API credentials.

The result table keeps saved records and inserts missing ones. A saved row represents a listed researcher, paper, author and institution; the row count is not a unique collaborator count. Saved results outside the current five-year input window are retained. Review-status flags can be updated when new PubMed evidence conflicts with an existing row; other historical fields are retained for review.

## Updating later

Update the member and paper input first, then manually run `updateOverseasCollaborations` again. V1 installs no timer and makes no social media publishing requests. Keep permanent manual annotations in a separate sheet because the checks tab is refreshed.

## Common situations

- **Another script is running**: wait for the current execution to finish; avoid starting overlapping runs.
- **No paper data**: prepare `published_papers` using the importer or the documented format.
- **Zero new rows**: existing rows may already be saved, or no additional author meets the evidence requirements. Read the member summary and checks.
- **Missing affiliation**: a name was found but no usable affiliation was available from the queried metadata. This does not establish that the person has no overseas affiliation.
- **Correction or identity review**: inspect the original paper and linked notice or source record before adding or using the result.

For V1's coverage limits and future work, see the [README](../README.md).
