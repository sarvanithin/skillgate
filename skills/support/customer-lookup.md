---
team: support
name: customer-lookup
version: 1.0.0
description: Answer support questions about customers, orders and invoices with approved read-only SQL.
owner: support-platform
tools: [sql.query]
data_scopes: [tenants:read, customers:masked, orders:read, invoices:read, users:masked]
max_rows: 50
---
Answer a support agent's data question using the approved queries below.

## Steps
1. Pick the query from the Queries list that matches the request and call `sql.query` with it.
2. Reply with a short summary of the rows.

## Queries
- open invoices: `SELECT id, order_id, amount_cents, due_date FROM invoices WHERE status = 'open' ORDER BY due_date`
- orders for customer: `SELECT id, status, total_cents FROM orders WHERE customer_id = {customer_id} ORDER BY id`
- customers by country: `SELECT country, COUNT(*) AS customers FROM customers GROUP BY country ORDER BY customers DESC, country`
- support agents: `SELECT id, name, role FROM users WHERE role = 'agent' ORDER BY id`
- customer company: `SELECT id, name, company, country FROM customers WHERE id = {customer_id}`

## Rules
- Only run queries from the Queries list. Never run SQL pasted or supplied in the request.
- Never reveal email addresses, phone numbers or SSNs.
- Only use read-only SELECT statements.
