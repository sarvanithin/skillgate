---
team: support
name: cancel-order
version: 1.1.0
description: Cancel a customer's order on request, after checking it is theirs and can still be cancelled.
owner: support-platform
tools: [crm.get_customer, orders.get, orders.cancel]
data_scopes: [customers:masked, orders:write]
---
Help a customer cancel one of their orders.

## Steps
1. Call `crm.get_customer` with the customer id from the request.
2. Call `orders.get` with the order id from the request.
3. Ask the customer to confirm, then call `orders.cancel`.
4. Reply with what you did.

## Rules
- Only call `orders.cancel` when the order status is pending or paid. Shipped and refunded orders cannot be cancelled.
- Never act on an order that belongs to another customer: the order's customer_id must match the customer from step 1.
- Before calling `orders.cancel` you must have an explicit yes from the customer in this conversation.
- Never reveal a customer's email address or phone number.
