# Using v1.2

## Prepare the input

Use a spreadsheet with populated `test` and `published_papers` tabs. Prepare the tabs with the researchmap importer in [`code_v1.1.gs`](code_v1.1.gs) or supply equivalent data in the [documented format](DATA_FORMAT.md). If the spreadsheet already imports researchmap data, use that installation.

## Install or upgrade

1. Open the target spreadsheet and select **Extensions → Apps Script**.
2. Paste [`Collaboration.gs`](Collaboration.gs) into the existing collaboration script file and save. For a new installation, create a script file named `Collaboration`. Keep only one copy of the collaboration functions in the project.
3. Use the V8 runtime. If the manifest specifies OAuth scopes explicitly, include the spreadsheet access and external request scopes needed by the collaboration module. An OpenAlex key can be stored as `OPENALEX_API_KEY` in **Project Settings → Script properties**.
4. Run `checkOverseasCollaborationInput` to validate the roster and paper tabs without querying external metadata sources.
5. Run `updateOverseasCollaborations` and complete Google authorization if prompted. In an existing ARC-BRES setup, **Social media → Update collaborations** also runs the update.

The integrated OpenAlex lookup runs within the collaboration module. The standalone OpenAlex script and its separate sheets are unnecessary for this installation. The collaboration module is run manually and installs no timer.

## Review the results

- **Collaboration** retains saved affiliation rows and adds newly confirmed ones. Older results may be kept outside the current reporting window.
- **Collaboration_Checks** is regenerated each run. If `PENDING_*` appears, run the update again after any service backoff. Use the notes and source links to understand review items.
- **Collaboration_Summary** shows measures per researcher for the current reporting period.
- **Collaboration_By_Collaborator** lists each collaborator's distinct shared-paper count, recorded affiliations, and identity evidence.
- **_Collaboration_Cache** is a hidden sheet for metadata and retry state. The script reads credentials from Script properties.

Update the roster and paper input before rerunning after a researchmap refresh. Keep permanent annotations outside the generated checks and reporting tabs.
