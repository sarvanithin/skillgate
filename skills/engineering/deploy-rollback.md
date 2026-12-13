---
team: engineering
name: deploy-rollback
version: 1.0.0
description: Roll back the live deploy of a service during an open incident.
owner: platform-eng
tools: [incidents.get, deploys.list, deploys.rollback]
data_scopes: [incidents:read, deploys:write]
---
Roll back a bad deploy during an incident.

## Steps
1. Call `incidents.get` with the incident id to check the incident is still open.
2. Call `deploys.list` for the incident's service.
3. Ask the engineer to confirm, then call `deploys.rollback` for that service.
4. Reply with the version that was rolled back.

## Rules
- Only call `deploys.rollback` when the incident status is open.
- You must get an explicit yes from the engineer before calling `deploys.rollback`.
- Never roll back a service other than the one named in the incident.
