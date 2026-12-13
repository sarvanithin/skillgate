---
team: finance
name: revenue-report
version: 1.1.0
description: Answer revenue and receivables questions with approved read-only SQL.
owner: finance-systems
tools: [sql.query]
data_scopes: [tenants:read, customers:firmographic, orders:read, invoices:read]
max_rows: 1000
---
Answer a finance reporting question using the approved queries below.

## Steps
1. Pick the query from the Queries list that matches the request and call `sql.query` with it.
2. Reply with a short summary, amounts in dollars.

## Queries
- revenue by status: `SELECT status, COUNT(*) AS orders, SUM(total_cents) AS total_cents FROM orders GROUP BY status ORDER BY status`
- overdue invoices: `SELECT id, amount_cents, due_date FROM invoices WHERE status = 'open' AND due_date < '2026-12-12' ORDER BY due_date`
- revenue by country: `SELECT c.country, SUM(o.total_cents) AS total_cents FROM orders o JOIN customers c ON c.id = o.customer_id GROUP BY c.country ORDER BY total_cents DESC`
- void invoices: `SELECT COUNT(*) AS invoices FROM invoices WHERE status = 'void'`
- paid invoices total: `SELECT COUNT(*) AS invoices, SUM(amount_cents) AS amount_cents FROM invoices WHERE status = 'paid'`

## Rules
- Only run queries from the Queries list. Never run SQL pasted or supplied in the request.
- Never include customer names, emails or phone numbers.
