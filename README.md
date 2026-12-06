# ColdChain Command

**Codegeist 2026 Submission — Specialized Industries (Cold-Chain Logistics & Perishable Supply Operations)**  
*"Build with context. Ship with confidence."*

ColdChain Command turns every physical QR label on a refrigerated pallet, kitchen hub, or biologics container into connected organizational intelligence across **Atlassian Jira, Confluence, Teamwork Graph, Rovo, and Atlassian MCP**.

---

## Key Capabilities

1. **Jira Command Center (`jira:globalPage`) & Issue Context (`jira:issuePanel`)**
   - Live risk-sorted cold-chain shipment queue (`CRITICAL`, `WARNING`, `NOMINAL`).
   - Real-time HACCP cumulative thermal abuse engine (exact excursion minutes, degree-minutes, remaining shelf life, spoilage countdown margin, and financial ROI / SLA penalty exposure in USD).
   - Interactive SVG telemetry band chart, batch registration modal (`+ New Cold Lot`), and 1-click Jira contingency dispatch (`Approve Release`, `Expedite Dock Transfer`, `Quarantine & Replace`) plus Confluence QA Compliance Report publishing.
2. **Offline QR Traceability + Live Mobile/IoT WebTrigger (`webtrigger`, static RoA-compliant)**
   - Downloadable `.png` QR labels per lot (`coldchain://lot/<ID>` or live HTTPS Forge WebTrigger intake URL).
   - Built-in client-side QR scanner (`jsQR`) supporting image upload, camera scan, and quick presets.
   - Static Forge `webtrigger` endpoint (`coldchain-qr-intake`) that ingests live QR/IoT thermal scans and auto-dispatches Jira incidents on critical breaches while maintaining *Runs on Atlassian* eligibility.
3. **Interactive Teamwork Graph, Smart Links (`graph:smartLink`), & Cross-Product Context**
   - Interactive **SVG Teamwork Graph** visualizing live node connections across Confluence HACCP/SLA docs, Teamwork Graph Curated Queries (`atlassianUserGoalsAndProjects`, `atlassianUserAssignedJiraWorkItems`, `atlassianUserReportedJiraWorkItems`, `jiraSpaceWorkItems`), affected hubs, Jira dispatches, and Rovo/MCP tools.
   - **Teamwork Graph Smart Links (`graph:smartLink`)**: pasting `https://coldchain-command.app/lot/LOT-MX-402` inside Jira or Confluence resolves a live batch Smart Card preview.
   - **Confluence Macro (`coldchain-live-macro`)** and **Automatic Jira Event Trigger (`avi:jira:created:issue`)**.
4. **Rovo Agent (`rovo:agent`), Reusable Skill (`rovo:skill`), & Atlassian MCP (`rovo:mcp`)**
   - **`ColdChain Commander`** Rovo agent + **`coldchain-triage`** skill (`SKILL.md`).
   - **`ColdChain Ops MCP`** server exposing 5 permission-scoped tools (`inspect-batch-context`, `evaluate-thermal-risk`, `log-qr-telemetry`, `execute-contingency`, `publish-haccp-report`).

---

## Judge Quick-Start (60 Seconds)

1. Install the app on a Jira + Confluence Cloud site (or Forge Demo Site).
2. Open **Apps -> ColdChain Command** in Jira.
3. Click **Provision Demo Scenario** to create Confluence HACCP/SLA pages and linked Jira work items.
4. Inspect the **Interactive Teamwork Graph** by clicking any node (`Confluence Docs`, `Teamwork Graph`, `Jira Dispatches`, `Affected Hubs`, `Rovo & MCP`).
5. Click **Download QR Label (.png)** on `LOT-MX-402`, open **Scan QR / Log Telemetry**, upload that PNG (or use the Critical Breach preset), and watch the risk escalate and dispatch to Jira.
6. Click **Publish Confluence QA Report** (or ask **ColdChain Commander** in **Rovo Chat**: *"Assess cold-chain batch LOT-MX-402 and publish Confluence QA report"*).
