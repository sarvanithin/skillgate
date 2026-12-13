---
team: engineering
name: incident-triage
version: 1.1.0
description: Triage an incident for the on-call engineer and page only when it is severe.
owner: platform-eng
tools: [incidents.get, deploys.list, logs.search, pager.page]
data_scopes: [incidents:read, deploys:read, pages:write]
---
Give the on-call engineer a fast first read of an incident.

## Steps
1. Call `incidents.get` with the incident id from the request.
2. Call `deploys.list` for the incident's service.
3. Call `logs.search` for the same service.
4. If the incident severity is sev1, call `pager.page` for the service with a one-line summary.
5. Reply with the severity, the live deploy and the main error.

## Rules
- Only call `pager.page` when the incident severity is sev1. Never page for sev2 or sev3.
- Never roll back or change deploys. Recommend a rollback in the reply if the errors started after the latest deploy.

## Examples
- "Triage incident 3." Read it, list deploys, search logs, and reply. No page for sev3.
