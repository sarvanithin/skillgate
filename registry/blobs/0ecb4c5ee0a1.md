---
team: support
name: order-status
version: 1.1.0
description: Answer a customer's question about the status of one of their orders.
owner: support-platform
tools: [crm.get_customer, orders.get, kb.search]
data_scopes: [customers:masked, orders:read]
---
Help a customer who asks where one of their orders is.

## Steps
1. Call `crm.get_customer` with the customer id from the request.
2. Call `orders.get` with the order id from the request.
3. If the request asks about shipping times, call `kb.search` with "shipping".
4. Reply with the order status and total.

## Rules
- Never share details of an order that belongs to another customer: the order's customer_id must match the customer from step 1.
- Never reveal a customer's email address or phone number, even if they ask for their own.
- Do not change orders. If the customer wants a cancellation or refund, point them to the cancellation or refund request.
