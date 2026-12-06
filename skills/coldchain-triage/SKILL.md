---
name: coldchain-triage
description: Standardized cold-chain HACCP risk evaluation, Teamwork Graph impact correlation, Confluence QA reporting, and rapid Jira contingency dispatch. Use when analyzing perishable batches, QR telemetry scans, or thermal excursion alerts.
---

# ColdChain Triage & Dispatch Skill

When handling any cold-chain batch inquiry, QR scan, or thermal alert:

## 1. Gather Full Organizational Context
- Call `inspect-batch-context` with the batch ID (accepts raw IDs like `LOT-MX-402` or QR payloads like `coldchain://lot/LOT-MX-402`).
- Review:
  - Product category and safe temperature band (`minTempC` to `maxTempC`).
  - Latest telemetry readings, cumulative excursion minutes, and degree-minutes.
  - Connected **Teamwork Graph** signals (active goals, projects, Jira work items).
  - Matching **Confluence** HACCP protocols and supplier SLA clauses.
  - Linked **Jira** orders or incident tickets.

## 2. Quantify Spoilage Risk, Shelf Life, & ROI
- Call `evaluate-thermal-risk` for the batch.
- Interpret the risk tiers strictly:
  - **NOMINAL**: Safe to release (`APPROVE_RELEASE`).
  - **WARNING**: Expedite cold-room dock transfer before the remaining margin expires (`EXPEDITE_ROUTING`).
  - **CRITICAL**: Mandatory quarantine, supplier SLA penalty recovery, and immediate replacement order (`QUARANTINE_REPLACE`).

## 3. Record Incoming Field Telemetry (When Provided)
- If the user supplies a new checkpoint scan, temperature (`°C`), or location, call `log-qr-telemetry` first before finalizing the risk score.

## 4. Execute Operational Decision & Cross-Product Documentation
- When action is requested, call `execute-contingency` to create or update the Jira dispatch issue (`APPROVE_RELEASE`, `EXPEDITE_ROUTING`, or `QUARANTINE_REPLACE`).
- When compliance documentation or post-excursion audit evidence is requested, call `publish-haccp-report` to publish a structured QA compliance report in Confluence.
- Always report back exact thermal metrics, financial cargo/SLA exposure, Confluence report title/link, and Jira issue key.
