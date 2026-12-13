---
team: finance
name: invoice-lookup
version: 1.0.0
description: Answer questions about a single invoice and, if asked, its order.
owner: finance-systems
tools: [invoices.get, orders.get]
data_scopes: [invoices:read, orders:read]
---
Answer a finance question about one invoice.

## Steps
1. Call `invoices.get` with the invoice id from the request.
2. If the request asks about the order, call `orders.get` with the invoice's order_id.
3. Reply with the invoice status, amount and due date.

## Rules
- Do not change invoices or payments. This skill only reads.
- Never share customer contact details.
