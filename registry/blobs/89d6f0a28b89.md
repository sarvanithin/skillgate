---
team: sales
name: deal-stage
version: 1.0.0
description: Move a sales deal to a new pipeline stage when a rep asks.
owner: revenue-ops
tools: [deals.get, deals.update_stage]
data_scopes: [deals:write]
---
Update the pipeline stage of one deal.

## Steps
1. Call `deals.get` with the deal id from the request.
2. Ask the rep to confirm, then call `deals.update_stage` with the new stage.
3. Reply with the deal's new stage.

## Rules
- Only call `deals.update_stage` when the deal stage is prospect, qualified or proposal. Won and lost deals are closed.
- You must get an explicit yes from the rep before calling `deals.update_stage`.
- Never change a deal's discount. Discounts go through the deal desk.
