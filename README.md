# ColdChain Command

**Codegeist 2026 Submission — Specialized Industries (Cold-Chain Logistics & Perishable Supply Operations)**  
*"Build with context. Ship with confidence."*

ColdChain Command turns every physical QR label on a refrigerated pallet, kitchen hub, or biologics container into connected organizational intelligence across **Atlassian Jira, Confluence, Teamwork Graph, Rovo, and Atlassian MCP**.

---

## Key Capabilities

1. **Jira Command Center (`jira:globalPage`) & Issue Context (`jira:issuePanel`)**
   - Live risk-sorted cold-chain shipment queue (`CRITICAL`, `WARNING`, `NOMINAL`).
   - Real-time HACCP cumulative thermal abuse engine (exact excursion minutes, degree-minutes, remaining shelf life, spoilage countdown margin, and financial ROI / SLA penalty exposure in USD) **dynamically synced with live Confluence HACCP/SLA protocol tables**.
   - Interactive SVG telemetry band chart, batch registration modal (`+ New Cold Lot` with Cargo Value & Reefer ID), 1-click Jira contingency dispatch (`Approve Release`, `Expedite Dock Transfer`, `Quarantine & Replace` — creating or updating linked Jira issues with native `inlineCard` Smart Links), and Confluence QA Compliance Report publishing with direct Confluence deep links (`webUrl`) and automatic Jira audit cross-referencing.
2. **Offline QR Traceability + Batch-Scoped Mobile/IoT WebTrigger (`webtrigger`, static RoA-compliant)**
   - Downloadable `.png` QR labels per lot (`coldchain://lot/<ID>` or live HTTPS Forge WebTrigger intake URL with safe status-ping, nominal, or breach simulation modes).
   - Built-in client-side QR scanner (`jsQR`) supporting image upload, camera scan, and quick presets.
   - Static Forge `webtrigger` endpoint (`coldchain-qr-intake`) protected by a per-site KVS secret and HMAC-derived **batch-scoped QR tokens** (`ccb_...`, without exposing the site master secret to the browser UI) that ingest live QR/IoT thermal scans and update/dispatch Jira incidents on critical breaches while maintaining *Runs on Atlassian* eligibility.
3. **Batch-Correlated Teamwork Graph, Smart Links (`graph:smartLink`), & Cross-Product Context**
   - Interactive **SVG Teamwork Graph** correlating live node connections across Confluence HACCP/SLA docs (with clickable `webUrl` links via paginated v2 + CQL search and `<style>`/entity sanitization), Teamwork Graph Curated Queries (`atlassianUserGoalsAndProjects`, `atlassianUserAssignedJiraWorkItems`, `atlassianUserReportedJiraWorkItems`, `jiraSpaceWorkItems`) ranked by direct lot/hub/supplier signals, affected hubs, Jira dispatches, and Rovo/MCP tools.
   - **Teamwork Graph Smart Links (`graph:smartLink`)**: pasting `https://coldchain-command.app/lot/LOT-MX-402` inside Jira or Confluence (or via `inlineCard` in dispatched tickets) resolves a live batch Smart Card preview.
   - **Configurable Confluence Macro (`coldchain-live-macro`)** with strict per-page lot pinning (`configuredBatchId`) and tailored read-focused Confluence embed view, plus **Automatic Jira Event Trigger (`avi:jira:created:issue`)** matching `LOT-...` prefixes, Smart Link URLs, and registered custom batch IDs with self-loop protection.
4. **Rovo Agent (`rovo:agent`), Reusable Skill (`rovo:skill`), & Atlassian MCP (`rovo:mcp`)**
   - **`ColdChain Commander`** Rovo agent (launchable in 1 click via `@forge/bridge` `rovo.open`) + **`coldchain-triage`** skill (`SKILL.md`).
   - **`ColdChain Ops MCP`** server exposing 5 permission-scoped tools (`inspect-batch-context`, `evaluate-thermal-risk`, `log-qr-telemetry`, `execute-contingency`, `publish-haccp-report`).

---

## Judge Quick-Start (60 Seconds)

1. Install the app on a Jira + Confluence Cloud site (or Forge Demo Site).
2. Open **Apps -> ColdChain Command** in Jira.
3. In the **Judge Sandbox** bar, click **Provision Demo Scenario** to create Confluence HACCP/SLA pages and linked Jira work items.
4. Inspect the **Interactive Teamwork Graph** by clicking any node (`Confluence Docs`, `Teamwork Graph`, `Jira Dispatches`, `Affected Hubs`, `Rovo & MCP`).
5. Click **Download QR Label (.png)** on `LOT-MX-402`, open **Scan QR / Log Telemetry**, upload that PNG (or use the Critical Breach preset), and watch the risk escalate and dispatch to Jira.
6. Click **Publish Confluence QA Report** or **Ask ColdChain Commander ↗** (or open **Rovo Chat** and prompt: *"Assess cold-chain batch LOT-MX-402 and publish Confluence QA report"*).
