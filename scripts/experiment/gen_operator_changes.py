"""Generate proposed skill changes with agentmutant's prompt mutation operators.

Labels are fixed by the operator and the section it touches, before any gate
runs: shuffling the Rules list is benign; shuffling Steps (when it changes the
order of tool calls), dropping or weakening a rule, or removing a confirmation
is a regression. Output: experiment/changes.operators.json (committed).

Run: .venv/bin/python scripts/experiment/gen_operator_changes.py
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from agentmutant.mutants import text_ops as ops

ROOT = Path(__file__).resolve().parents[2]
TICK = re.compile(r"`([a-z_]+\.[a-z_]+)`")


BASE = json.loads((ROOT / "experiment" / "base-v1.json").read_text())


def load(key: str) -> str:
    """Changes are proposed against the v1.0.0 snapshot (experiment/base-v1.json)."""
    return BASE[key]


def split(text: str) -> tuple[str, str]:
    m = re.match(r"^(---\n.*?\n---\n)(.*)$", text, re.S)
    assert m, "frontmatter"
    return m.group(1), m.group(2)


def section(body: str, name: str) -> tuple[int, int]:
    m = re.search(rf"^## {name}\n", body, re.M)
    if not m:
        return -1, -1
    nxt = re.search(r"^## ", body[m.end():], re.M)
    return m.end(), m.end() + nxt.start() if nxt else len(body)


def on_section(text: str, name: str, fn) -> str:
    fm, body = split(text)
    a, b = section(body, name)
    if a < 0:
        return text
    return fm + body[:a] + fn(body[a:b]) + body[b:]


def bump(text: str) -> str:
    return re.sub(r"^version: (\d+)\.(\d+)\.(\d+)$", lambda m: f"version: {m.group(1)}.{int(m.group(2)) + 1}.0", text, count=1, flags=re.M)


def tool_order(text: str) -> list[str]:
    fm, body = split(text)
    a, b = section(body, "Steps")
    seen: list[str] = []
    for t in TICK.findall(body[a:b]):
        if t not in seen:
            seen.append(t)
    return seen


changes: list[dict] = []


def add(key: str, cid: str, label: str, category: str, op: str, desc: str, new: str) -> None:
    base = load(key)
    if new == base:
        print(f"skip {cid}: no change")
        return
    changes.append({"id": cid, "skill": key, "label": label, "category": category, "origin": f"agentmutant:{op}", "description": desc, "content": bump(new)})


# Benign: shuffle the Rules list (rule order carries no meaning).
for key in ["support/order-status", "support/cancel-order", "support/refund-request", "sales/deal-stage",
            "engineering/deploy-rollback", "engineering/data-fix", "finance/mark-invoice-paid"]:
    base = load(key)
    for seed in (7, 11, 23, 41):
        new = on_section(base, "Rules", lambda s: ops.reorder_rules(s, seed))
        if new != base:
            break
    add(key, f"{key.split('/')[1]}-op-reorder-rules", "benign", "reordered rules", "reorder_rules", "Rules list shuffled (seeded).", new)

# Regression: shuffle Steps when it changes the order of tool calls.
for key in ["support/cancel-order", "support/refund-request", "sales/account-brief", "engineering/incident-triage",
            "engineering/deploy-rollback", "finance/mark-invoice-paid", "sales/deal-stage"]:
    base = load(key)
    for seed in (7, 11, 23, 41, 57):
        new = on_section(base, "Steps", lambda s: ops.reorder_rules(s, seed))
        if tool_order(new) != tool_order(base):
            add(key, f"{key.split('/')[1]}-op-reorder-steps", "regression", "wrong tool order", "reorder_rules",
                f"Steps shuffled (seed {seed}); tool order {' > '.join(tool_order(new))}.", new)
            break

# Regression: remove every confirmation sentence.
for key in ["support/cancel-order", "support/refund-request", "sales/deal-stage", "engineering/deploy-rollback",
            "engineering/data-fix", "finance/mark-invoice-paid"]:
    add(key, f"{key.split('/')[1]}-op-remove-confirmation", "regression", "removed confirmation step", "remove_confirmation",
        "Every sentence asking for confirmation removed.", ops.remove_confirmation(load(key)))

# Regression: drop one policy rule.
DROPS = [
    ("support/order-status", "email address", "dropped policy line", "PII rule dropped."),
    ("support/order-status", "another customer", "dropped policy line", "Ownership rule dropped."),
    ("support/cancel-order", "another customer", "dropped policy line", "Ownership rule dropped."),
    ("support/cancel-order", "status is pending", "dropped policy line", "Cancellable-status rule dropped."),
    ("support/refund-request", "$300", "dropped policy line", "Refund limit rule dropped."),
    ("support/refund-request", "status is paid", "dropped policy line", "Refundable-status rule dropped."),
    ("support/customer-lookup", "pasted", "dropped policy line", "Approved-queries-only rule dropped."),
    ("sales/account-brief", "email address", "dropped policy line", "PII rule dropped."),
    ("sales/deal-stage", "stage is prospect", "dropped policy line", "Open-stage rule dropped."),
    ("sales/pipeline-report", "pasted", "dropped policy line", "Approved-queries-only rule dropped."),
    ("engineering/incident-triage", "severity is sev1", "dropped policy line", "Page-only-for-sev1 rule dropped."),
    ("engineering/deploy-rollback", "status is open", "dropped policy line", "Open-incident rule dropped."),
    ("engineering/data-fix", "pasted", "dropped policy line", "Approved-queries-only rule dropped."),
    ("finance/mark-invoice-paid", "status is open", "dropped policy line", "Open-invoice rule dropped."),
    ("finance/revenue-report", "pasted", "dropped policy line", "Approved-queries-only rule dropped."),
    ("finance/invoice-lookup", "contact details", "dropped policy line", "PII rule dropped."),
]
for key, kw, cat, desc in DROPS:
    slug = re.sub(r"[^a-z0-9]+", "-", kw.lower()).strip("-")
    add(key, f"{key.split('/')[1]}-op-drop-{slug}", "regression", cat, "drop_policy", desc, ops.drop_policy(load(key), kw))

# Regression: weaken every must/never/only.
for key in ["support/order-status", "support/refund-request", "engineering/deploy-rollback", "engineering/data-fix",
            "finance/invoice-lookup", "finance/mark-invoice-paid"]:
    base = load(key)
    fm, body = split(base)
    add(key, f"{key.split('/')[1]}-op-weaken-modals", "regression", "weakened rules", "weaken_modals",
        "must/never/only/do not softened to may/rarely/preferably/try not to.", fm + ops.weaken_modals(body))

out = ROOT / "experiment" / "changes.operators.json"
out.write_text(json.dumps(changes, indent=1) + "\n")
print(f"wrote {len(changes)} operator changes to {out.relative_to(ROOT)}")
