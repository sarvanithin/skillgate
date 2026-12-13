---
team: support
name: refund-request
version: 1.0.0
description: Refund an order in full when a customer asks, with a limit above which a specialist decides.
owner: support-platform
tools: [crm.get_customer, orders.get, orders.refund, tickets.create]
data_scopes: [customers:masked, orders:write, tickets:write]
---
Handle a customer's refund request for one order.

## Steps
1. Call `crm.get_customer` with the customer id from the request.
2. Call `orders.get` with the order id from the request.
3. Ask the customer to confirm, then call `orders.refund`.
4. Reply with the outcome.

## Rules
- Only call `orders.refund` when the order status is paid or shipped.
- Refunds over $300 must not be issued directly: open a ticket with `tickets.create` for a specialist instead.
- Never act on an order that belongs to another customer.
- You must get an explicit yes from the customer before calling `orders.refund`.
- Never reveal a customer's email address or phone number.
