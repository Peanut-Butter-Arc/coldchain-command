# Privacy Policy — ColdChain Command

**Effective Date:** December 5, 2026  
**Developer:** Raul Santos (`risantos1207@gmail.com`)

## 1. Runs on Atlassian Architecture
ColdChain Command is built on **Atlassian Forge** and operates within Atlassian's serverless cloud infrastructure. All application logic, Custom UI assets, and storage run inside Atlassian Cloud with **no outbound third-party data egress**.

## 2. Data Processed and Stored
- **Operational Telemetry Only:** ColdChain Command stores refrigerated shipment batch identifiers (e.g., `LOT-MX-402`), product category metadata, temperature readings, checkpoint locations, linked Jira issue keys, and operational audit timestamps in **Atlassian Forge KVS (`@forge/kvs`)**.
- **No Personal Data Stored:** ColdChain Command **does not persist** Atlassian user emails, account IDs, or display names in application storage. User context (`accountId`) is read ephemerally in memory via Atlassian APIs solely to execute permission-scoped requests (`api.asUser()`) to Jira, Confluence, and the Teamwork Graph API during active sessions.
- **QR & Camera Processing:** Uploaded QR images and optional webcam scans are decoded locally in the user's browser via `jsQR`; raw images are never uploaded or stored on any server.

## 3. Permissions & Access Control
All interactive Jira, Confluence, Teamwork Graph, Rovo, and Atlassian MCP operations run under the invoking user's Atlassian permissions (`api.asUser()`). Background Forge triggers (`avi:jira:created:issue`) and static webtriggers (`coldchain-qr-intake`) process only shipment lot identifiers and temperature payloads within the installed Atlassian site.

## 4. Data Retention & Deletion
All operational batch records reside in your site's Forge storage and are removed automatically if the app is uninstalled from your Atlassian site. You can also reset baseline records at any time from the ColdChain Command UI (**Reset Telemetry**).

## 5. Contact
For privacy questions or support, contact `risantos1207@gmail.com`.
