---
id: 2027-01-01-verify-auto-receipts
date: 2027-01-01
kind: new
feature: lists.review
platforms: [ios, ipad, mac, web, android, windows, linux, watch]
---

**Auto-verify routine agent tasks with independent receipts.** Tasks and projects can now opt into `verify:auto` for machine-verifiable work while keeping human Review unchanged for `verify:human` tasks. An independent verifier agent (`verifier != producer`) closes a `verify:auto` task through `tasks_verify_receipt` with a structured receipt (`producer`, `verifier`, `check`, `evidence`, `rollback`) as `agent_verified_done`, logging it in the task thread and in Review ▸ Decision history with a 7-day **Reopen** button on every platform.
