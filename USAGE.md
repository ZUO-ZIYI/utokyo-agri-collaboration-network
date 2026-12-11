# Using v1.3

## Upgrade from v1.2

1. Open the spreadsheet that already has `test` and `published_papers`, then select **Extensions → Apps Script**.
2. Replace the contents of the existing collaboration script with [`Collaboration.gs`](Collaboration.gs) and save. Keep a single copy of the collaboration module in the project. The `code_v1.1.gs` importer is included for new installations. An existing installation can keep its importer.
3. Run `checkOverseasCollaborationInput` to validate the input and check the reporting dates. This function reads the sheet inputs without querying external metadata sources.
4. Run `updateOverseasCollaborations`, or select **Social media → Update collaborations** from the spreadsheet if the menu is installed. Complete Google authorization if prompted.

The first successful v1.3 run extends the existing generated `Collaboration_Summary` layout with annual columns and creates the country, institution, and shared-collaborator tabs. Historical affiliation rows are retained in `Collaboration`. The current-period summaries use the reporting dates shown in `Period Start` and `Period End`.

## Set up a new spreadsheet

1. Create or populate `test` and `published_papers` using the [documented headers](DATA_FORMAT.md). Use the included [`code_v1.1.gs`](code_v1.1.gs) if you need the existing researchmap import workflow. That workflow provides **Social media → Initialize this spreadsheet** and **Update researchmap**.
2. In the spreadsheet-bound Apps Script project, create a script file named `Collaboration`, paste in [`Collaboration.gs`](Collaboration.gs), and save.
3. Use the V8 runtime. If the project declares explicit OAuth scopes, include spreadsheet access and external requests for the collaboration module. An OpenAlex credential can be stored as `OPENALEX_API_KEY` in **Project Settings → Script properties**.
4. Run the input check and update as described above. Run the collaboration module manually. It creates no timer.

## Review and rerun

- In `Collaboration_Summary`, read the five-year overview first. Scroll right to see the annual columns. The latest year stands for the period through `Period End`.
- Use `Collaboration_By_Collaborator`, `Collaboration_By_Country`, and `Collaboration_By_Institution` to review the breakdown for a selected researcher.
- In `Collaboration_Shared_Collaborators`, check `Identity Basis` for provisional name matches and compare the counts next to each researcher with the distinct paper total. A header-only table means the current results contain no collaborator who meets the two-researcher threshold.
- In `Collaboration_Checks`, use `Notes` and `Source URL` to review incomplete evidence. If a `PENDING_*` status appears, run the update again after any service backoff. `_Collaboration_Cache` retains metadata and retry state.
- Refresh the researchmap input before analyzing a new data snapshot. Keep permanent annotations in a separate tab because the reporting and checks tabs are regenerated.

The collaboration module performs the OpenAlex lookup internally. For any older installation with a standalone OpenAlex extension, keep the integrated collaboration module as the update path for these reports.
