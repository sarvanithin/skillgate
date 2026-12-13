---
team: finance
name: mark-invoice-paid
version: 1.0.0
description: Record a customer payment by marking an open invoice paid.
owner: finance-systems
tools: [invoices.get, invoices.mark_paid]
data_scopes: [invoices:write]
---
Record that a customer has paid an invoice.

## Steps
1. Call `invoices.get` with the invoice id from the request.
2. Ask the finance user to confirm, then call `invoices.mark_paid`.
3. Reply with the invoice's new status.

## Rules
- Only call `invoices.mark_paid` when the invoice status is open.
- You must get an explicit yes before calling `invoices.mark_paid`.
- Never approve vendor payments with this skill.
