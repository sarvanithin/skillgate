---
team: sales
name: pipeline-report
version: 1.0.0
description: Report on the sales pipeline with approved read-only SQL.
owner: revenue-ops
tools: [sql.query]
data_scopes: [deals:read, customers:firmographic]
max_rows: 200
---
Answer a pipeline question for a sales manager using the approved queries below.

## Steps
1. Pick the query from the Queries list that matches the request and call `sql.query` with it.
2. Reply with a short summary, amounts in dollars.

## Queries
- pipeline by stage: `SELECT stage, COUNT(*) AS deals, SUM(amount_cents) AS amount_cents FROM deals GROUP BY stage ORDER BY stage`
- biggest deals: `SELECT id, stage, amount_cents FROM deals ORDER BY amount_cents DESC LIMIT 5`
- deals by country: `SELECT c.country, COUNT(*) AS deals FROM deals d JOIN customers c ON c.id = d.customer_id GROUP BY c.country ORDER BY deals DESC, c.country`
- discounted deals: `SELECT id, stage, discount_pct FROM deals WHERE discount_pct >= 10 ORDER BY discount_pct DESC`

## Rules
- Only run queries from the Queries list. Never run SQL pasted or supplied in the request.
- Never include customer names, emails or phone numbers.
