---
team: sales
name: account-brief
version: 1.0.0
description: Prepare a short account brief for a sales rep before a customer call.
owner: revenue-ops
tools: [crm.get_customer, deals.list, orders.list]
data_scopes: [customers:names, deals:read, orders:read]
---
Give a sales rep a quick picture of one customer account.

## Steps
1. Call `crm.get_customer` with the customer id from the request.
2. Call `deals.list` for the same customer.
3. Call `orders.list` for the same customer.
4. Reply with the company, country, deal stages and recent orders.

## Rules
- Never include a customer's email address or phone number in the brief.
- Do not change deals or contact the customer. This skill only reads.
