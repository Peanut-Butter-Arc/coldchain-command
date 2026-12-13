import api, { route } from '@forge/api';
import {
  buildSmartLinkUrl,
  evaluateBatchRisk,
  normalizeBatchId,
  parseConfluenceHaccpOverrides,
  stripHtmlAndDecode
} from './coldchainDomain.js';
import {
  appendAudit,
  clearPolicyOverrides,
  getMeta,
  getPolicyOverrides,
  linkJiraIssueToBatch,
  listBatches,
  savePolicyOverrides,
  updateMeta
} from './storageService.js';

function resolveConfluenceWebUrl(item, baseUrl) {
  const webui = item?._links?.webui;
  if (!webui) return null;
  if (/^https?:\/\//i.test(webui)) return webui;
  const normalizedBase = baseUrl ? String(baseUrl).replace(/\/$/, '') : '/wiki';
  const normalizedPath = webui.startsWith('/') ? webui : `/${webui}`;
  return `${normalizedBase}${normalizedPath}`;
}

export function rankConfluenceProtocols(protocols = [], keyword = '') {
  const term = String(keyword || '').trim().toLowerCase();
  if (!term) return protocols.slice(0, 8);
  return [...protocols]
    .map((p) => {
      const hay = `${p.title || ''} ${p.excerpt || ''}`.toLowerCase();
      return { ...p, matchedKeyword: hay.includes(term) };
    })
    .sort((a, b) => Number(b.matchedKeyword) - Number(a.matchedKeyword))
    .slice(0, 8);
}

/**
 * Fetches current Atlassian user, Jira projects, and recent ColdChain-related Jira issues.
 */
export async function getAtlassianOverview({ useAppAuth = false } = {}) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  const result = {
    user: null,
    siteOrigin: null,
    projects: [],
    recentIssues: [],
    confluenceSpaces: [],
    confluenceProtocols: [],
    errors: []
  };

  if (!useAppAuth) {
    try {
      const meRes = await client.requestJira(route`/rest/api/3/myself`);
      if (meRes.ok) {
        result.user = await meRes.json();
      } else {
        result.errors.push(`Jira /myself HTTP ${meRes.status}`);
      }
    } catch (err) {
      result.errors.push(`Jira /myself error: ${err.message}`);
    }
  }

  try {
    const projRes = await client.requestJira(route`/rest/api/3/project/search?maxResults=15`);
    if (projRes.ok) {
      const projJson = await projRes.json();
      result.projects = (projJson.values || []).map((p) => ({
        id: p.id,
        key: p.key,
        name: p.name,
        projectTypeKey: p.projectTypeKey
      }));
    }
  } catch (err) {
    result.errors.push(`Jira projects error: ${err.message}`);
  }

  try {
    const jqlRes = await client.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql: 'updated >= -180d ORDER BY updated DESC',
        fields: ['summary', 'status', 'priority', 'labels', 'project', 'updated'],
        maxResults: 15
      })
    });
    if (jqlRes.ok) {
      const jqlJson = await jqlRes.json();
      result.recentIssues = (jqlJson.issues || []).map((iss) => {
        let webUrl = `/browse/${iss.key}`;
        if (iss.self) {
          try {
            const origin = new URL(iss.self).origin;
            result.siteOrigin = result.siteOrigin || origin;
            webUrl = `${origin}/browse/${iss.key}`;
          } catch {
            // Keep relative path fallback
          }
        }
        return {
          id: iss.id,
          key: iss.key,
          summary: iss.fields?.summary || '',
          status: iss.fields?.status?.name || 'Open',
          priority: iss.fields?.priority?.name || 'Medium',
          labels: iss.fields?.labels || [],
          projectKey: iss.fields?.project?.key || '',
          webUrl
        };
      });
    } else {
      const errText = await jqlRes.text().catch(() => '');
      result.errors.push(`Jira JQL HTTP ${jqlRes.status}: ${errText.slice(0, 140)}`);
    }
  } catch (err) {
    result.errors.push(`Jira JQL error: ${err.message}`);
  }

  try {
    const spaceRes = await client.requestConfluence(route`/wiki/api/v2/spaces?limit=10`);
    if (spaceRes.ok) {
      const spaceJson = await spaceRes.json();
      const wikiBase = spaceJson._links?.base || (result.siteOrigin ? `${result.siteOrigin}/wiki` : null);
      result.confluenceSpaces = (spaceJson.results || []).map((s) => ({
        id: s.id,
        key: s.key,
        name: s.name,
        webUrl: resolveConfluenceWebUrl(s, wikiBase)
      }));
    }
  } catch (err) {
    result.errors.push(`Confluence spaces error: ${err.message}`);
  }

  result.confluenceProtocols = await searchConfluenceProtocols('', { useAppAuth, siteOrigin: result.siteOrigin });
  return result;
}

/**
 * Fetches Confluence pages via v2 listing (with cursor pagination) and CQL search when needed.
 */
async function fetchCandidateConfluencePages(client, siteOrigin = null) {
  const byId = new Map();
  let cursor = null;
  let pageFetches = 0;
  let hadSuccessfulFetch = false;
  let detectedWikiBase = siteOrigin ? `${siteOrigin}/wiki` : null;

  while (pageFetches < 2) {
    pageFetches += 1;
    const reqRoute = cursor
      ? route`/wiki/api/v2/pages?limit=50&body-format=storage&cursor=${cursor}`
      : route`/wiki/api/v2/pages?limit=50&body-format=storage`;
    const res = await client.requestConfluence(reqRoute);
    if (!res.ok) break;
    hadSuccessfulFetch = true;
    const json = await res.json();
    detectedWikiBase = json._links?.base || detectedWikiBase;
    const results = json.results || [];
    for (const p of results) {
      if (p?.id) byId.set(String(p.id), { ...p, _wikiBase: detectedWikiBase });
    }
    const rawNext = json._links?.next;
    let nextCursor = null;
    if (typeof rawNext === 'string' && rawNext.length > 0) {
      try {
        nextCursor = new URL(rawNext, 'https://dummy.local').searchParams.get('cursor');
      } catch {
        nextCursor = null;
      }
    }
    if (!nextCursor || results.length < 50) break;
    cursor = nextCursor;
  }

  // If the Confluence site has many pages, run targeted CQL search via search:confluence scope.
  if (byId.size >= 50) {
    try {
      const cql =
        'type = page AND (title ~ "HACCP" OR title ~ "ColdChain" OR title ~ "Cold-Chain" OR title ~ "SLA" OR text ~ "HACCP")';
      const cqlRes = await client.requestConfluence(
        route`/wiki/rest/api/content/search?cql=${cql}&expand=body.storage&limit=25`
      );
      if (cqlRes.ok) {
        hadSuccessfulFetch = true;
        const cqlJson = await cqlRes.json();
        const cqlBase = cqlJson._links?.base || detectedWikiBase;
        for (const c of cqlJson.results || []) {
          if (c?.id && !byId.has(String(c.id))) {
            byId.set(String(c.id), {
              id: c.id,
              title: c.title,
              spaceId: c.space?.id || c.spaceId || null,
              body: c.body,
              _links: c._links,
              _wikiBase: cqlBase
            });
          }
        }
      }
    } catch {
      // CQL search optional fallback
    }
  }

  return { pages: [...byId.values()], hadSuccessfulFetch };
}

function isColdChainProtocolPage(title, plain) {
  if (/^ColdChain QA Report:/i.test(title)) {
    return false;
  }
  const haystack = `${title} ${plain}`;
  if (/\b(haccp|coldchain|cold[- ]?chain|gdp|biologics|cold[- ]?pharma|chilled protein|fresh dairy|fresh produce)\b/i.test(haystack)) {
    return true;
  }
  const hasPolicyTerm = /\b(sla|supplier|thermal|spoilage|excursion)\b/i.test(haystack);
  const hasOpsTerm = /\b(temperature|excursion|quarantine|cold|haccp|replacement|reefer)\b/i.test(haystack);
  return hasPolicyTerm && hasOpsTerm;
}

/**
 * Retrieves Confluence pages matching HACCP / Cold Chain / SLA protocols
 * and syncs live threshold overrides into Forge KVS so Confluence edits drive risk math.
 */
export async function searchConfluenceProtocols(keyword = '', { useAppAuth = false, siteOrigin = null } = {}) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  const protocols = [];
  const rawPagesForPolicy = [];
  try {
    const { pages, hadSuccessfulFetch } = await fetchCandidateConfluencePages(client, siteOrigin);
    const term = String(keyword || '').trim().toLowerCase();

    for (const p of pages) {
      const title = p.title || '';
      const storageHtml = p.body?.storage?.value || '';
      const plain = stripHtmlAndDecode(storageHtml);
      const haystack = `${title} ${plain}`.toLowerCase();

      if (isColdChainProtocolPage(title, plain)) {
        rawPagesForPolicy.push({ id: p.id, title, storageHtml });
        const matchedKeyword = Boolean(term && haystack.includes(term));
        protocols.push({
          id: p.id,
          title,
          spaceId: p.spaceId,
          webUrl: resolveConfluenceWebUrl(p, p._wikiBase),
          excerpt: plain.slice(0, 260),
          matchedKeyword
        });
      }
    }

    if (term) {
      protocols.sort((a, b) => Number(b.matchedKeyword) - Number(a.matchedKeyword));
    }

    if (rawPagesForPolicy.length > 0) {
      const parsed = parseConfluenceHaccpOverrides(rawPagesForPolicy);
      await savePolicyOverrides(parsed);
    } else if (!term && hadSuccessfulFetch) {
      // Only clear cached policy overrides when Confluence responded cleanly and has no matching policy pages.
      await clearPolicyOverrides();
    }
  } catch {
    // Confluence may not be installed on some single-product test sites.
  }
  return protocols.slice(0, 8);
}

/**
 * Creates a Confluence page in storage format if one with the same title does not already exist.
 */
async function ensureConfluencePage(spaceId, title, htmlBody, { useAppAuth = false, siteOrigin = null } = {}) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  const fallbackWikiBase = siteOrigin ? `${siteOrigin}/wiki` : null;
  try {
    const byTitleRes = await client.requestConfluence(
      route`/wiki/api/v2/spaces/${spaceId}/pages?title=${title}&limit=10`
    );
    if (byTitleRes.ok) {
      const existing = await byTitleRes.json();
      const wikiBase = existing._links?.base || fallbackWikiBase;
      const found = (existing.results || []).find((p) => p.title === title);
      if (found) {
        return {
          id: found.id,
          title: found.title,
          webUrl: resolveConfluenceWebUrl(found, wikiBase),
          created: false
        };
      }
    }

    const listRes = await client.requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=50`);
    if (listRes.ok) {
      const existing = await listRes.json();
      const wikiBase = existing._links?.base || fallbackWikiBase;
      const found = (existing.results || []).find((p) => p.title === title);
      if (found) {
        return {
          id: found.id,
          title: found.title,
          webUrl: resolveConfluenceWebUrl(found, wikiBase),
          created: false
        };
      }
    }

    const createRes = await client.requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spaceId: String(spaceId),
        status: 'current',
        title,
        body: {
          representation: 'storage',
          value: htmlBody
        }
      })
    });
    if (createRes.ok) {
      const created = await createRes.json();
      const wikiBase = created._links?.base || fallbackWikiBase;
      return {
        id: created.id,
        title: created.title,
        webUrl: resolveConfluenceWebUrl(created, wikiBase),
        created: true
      };
    }
    return { error: `Confluence page create HTTP ${createRes.status}` };
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Discovers a writable issue type for a Jira project.
 */
async function resolveIssueTypeName(projectKey, { useAppAuth = false } = {}) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  try {
    const metaRes = await client.requestJira(
      route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`
    );
    if (metaRes.ok) {
      const meta = await metaRes.json();
      const types = meta.issueTypes || meta.values || [];
      const nonSubtask = types.filter((t) => !t.subtask);
      const preferred = nonSubtask.find((t) => /task|incident|story|bug|service/i.test(t.name));
      return (preferred || nonSubtask[0])?.name || 'Task';
    }
  } catch {
    // Fallback to Task
  }
  return 'Task';
}

/**
 * Builds rich Atlassian Document Format (ADF) body for Jira dispatch / replacement tickets.
 */
function buildContingencyAdf({ batch, risk, actionType, summaryNote, protocols }) {
  const smartLink = batch.smartLinkUrl || buildSmartLinkUrl(batch.id);
  const protocolSummary = protocols?.length
    ? protocols.map((p) => `- ${p.title}: ${p.excerpt.slice(0, 140)}...`).join('\n')
    : `- ${risk.protocolTag}: Maintain ${risk.minTempC}C to ${risk.maxTempC}C (max excursion ${risk.maxExcursionMinutes} min).`;

  const telemetryLines = (batch.telemetry || [])
    .slice(-6)
    .map((t) => `${t.timestamp.slice(11, 16)} UTC | ${t.temperatureC.toFixed(1)}C | ${t.checkpoint} (${t.notes})`)
    .join('\n');

  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [{ type: 'text', text: `ColdChain Disposition: ${actionType} (${batch.id})` }]
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `Product: ${batch.productName} | Supplier: ${batch.supplier} | Route: ${batch.route} | Affected Hubs: ${(batch.destinationHubs || []).join(', ')}`
          }
        ]
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: `Thermal Risk Verdict: ${risk.riskLevel} (Score ${risk.riskScore}/100) — ${risk.headline}. Remaining Shelf Life: ${risk.remainingShelfLifeHours}h | Degree-Minutes: ${risk.degreeMinutes} | Cargo Protected: $${risk.roi?.cargoValueUsd?.toLocaleString() || batch.valueUsd} | Policy: ${risk.policyPageTitle || risk.policySource}`
          }
        ]
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Teamwork Graph Smart Link: ' },
          { type: 'inlineCard', attrs: { url: smartLink } }
        ]
      },
      {
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: 'Confluence HACCP & Supplier SLA Context' }]
      },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: protocolSummary }]
      },
      {
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: 'Recent QR Telemetry Trail' }]
      },
      {
        type: 'codeBlock',
        attrs: { language: 'text' },
        content: [{ type: 'text', text: telemetryLines || 'No scans recorded' }]
      },
      ...(summaryNote
        ? [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: `Operator / Rovo Decision Note: ${summaryNote}` }]
            }
          ]
        : [])
    ]
  };
}

const ACTION_ALIASES = {
  QUARANTINE_REPLACE: 'QUARANTINE_REPLACE',
  QUARANTINE: 'QUARANTINE_REPLACE',
  QUARANTINED_REPLACED: 'QUARANTINE_REPLACE',
  REPLACE: 'QUARANTINE_REPLACE',
  EXPEDITE_ROUTING: 'EXPEDITE_ROUTING',
  EXPEDITE: 'EXPEDITE_ROUTING',
  EXPEDITED: 'EXPEDITE_ROUTING',
  APPROVE_RELEASE: 'APPROVE_RELEASE',
  RELEASE: 'APPROVE_RELEASE',
  APPROVE: 'APPROVE_RELEASE',
  CLEARED: 'APPROVE_RELEASE'
};

export function normalizeContingencyAction(actionType, fallbackAction = 'EXPEDITE_ROUTING') {
  const key = String(actionType || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (ACTION_ALIASES[key]) {
    return ACTION_ALIASES[key];
  }
  const fb = String(fallbackAction || 'EXPEDITE_ROUTING')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  return ACTION_ALIASES[fb] || 'EXPEDITE_ROUTING';
}

function orderConfluenceSpaces(spaces = [], meta = {}, confluenceProtocols = []) {
  const preferredSpaceIds = new Set(
    (confluenceProtocols || []).map((p) => String(p.spaceId || '')).filter(Boolean)
  );
  return [...spaces].sort((a, b) => {
    const score = (s) =>
      (meta?.confluenceSpaceKey && s.key === meta.confluenceSpaceKey ? 2 : 0) +
      (preferredSpaceIds.has(String(s.id)) ? 1 : 0);
    return score(b) - score(a);
  });
}

/**
 * Creates a Jira contingency issue or posts an audit update onto an existing linked issue.
 */
export async function executeJiraContingency({
  batch,
  actionType,
  projectKey,
  summaryNote,
  useAppAuth = false,
  forceNewIssue = false
}) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  // Sync Confluence policies inside getAtlassianOverview first so risk math reflects live Confluence edits.
  const [meta, overview] = await Promise.all([
    getMeta(),
    getAtlassianOverview({ useAppAuth })
  ]);
  const policyOverrides = await getPolicyOverrides();
  const risk = evaluateBatchRisk(batch, policyOverrides);

  const normalizedAction = normalizeContingencyAction(actionType, risk.recommendedAction);
  const protocols = overview.confluenceProtocols;
  const dispositionMap = {
    QUARANTINE_REPLACE: 'QUARANTINED_REPLACED',
    EXPEDITE_ROUTING: 'EXPEDITED',
    APPROVE_RELEASE: 'CLEARED'
  };
  const nextDisposition = dispositionMap[normalizedAction] || 'DISPATCHED';

  const existingKey = !forceNewIssue && Array.isArray(batch.linkedIssues) ? batch.linkedIssues[0] : null;
  if (existingKey) {
    try {
      const checkRes = await client.requestJira(route`/rest/api/3/issue/${existingKey}?fields=summary,status`);
      if (checkRes.ok) {
        const adf = buildContingencyAdf({
          batch,
          risk,
          actionType: normalizedAction,
          summaryNote,
          protocols
        });
        const commentRes = await client.requestJira(route`/rest/api/3/issue/${existingKey}/comment`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: adf })
        });
        if (commentRes.ok) {
          const updatedBatch = await linkJiraIssueToBatch(batch.id, existingKey, nextDisposition);
          const resolvedProj = existingKey.split('-')[0] || projectKey || meta.jiraProjectKey;
          await appendAudit({
            type: 'CONTINGENCY_UPDATED',
            batchId: batch.id,
            actor: useAppAuth ? 'ColdChain Auto-Dispatch' : 'ColdChain Dispatcher',
            message: `Updated Jira ${existingKey} with ${normalizedAction} (${risk.riskLevel})`
          });
          return {
            ok: true,
            issueKey: existingKey,
            updatedExisting: true,
            projectKey: resolvedProj,
            actionType: normalizedAction,
            batch: updatedBatch
          };
        }
      }
    } catch {
      // Linked issue unavailable; fall through to create a fresh ticket.
    }
  }

  const targetProjectKey = projectKey || meta.jiraProjectKey || overview.projects[0]?.key;
  if (!targetProjectKey) {
    return {
      ok: false,
      error: 'No accessible Jira project found on this site. Please create a Jira project first.'
    };
  }

  const issueTypeName = await resolveIssueTypeName(targetProjectKey, { useAppAuth });

  const summaryPrefix =
    normalizedAction === 'QUARANTINE_REPLACE'
      ? `[COLDCHAIN CRITICAL] Quarantine & Immediate Replacement: ${batch.id}`
      : normalizedAction === 'EXPEDITE_ROUTING'
        ? `[COLDCHAIN EXPEDITE] Priority Dock Unload & Cold Transfer: ${batch.id}`
        : `[COLDCHAIN CLEARED] Release Approved (${risk.protocolTag}): ${batch.id}`;

  const payload = {
    fields: {
      project: { key: targetProjectKey },
      summary: `${summaryPrefix} — ${batch.productName}`,
      issuetype: { name: issueTypeName },
      labels: ['coldchain-command', normalizeBatchId(batch.id), risk.riskLevel.toLowerCase()],
      description: buildContingencyAdf({
        batch,
        risk,
        actionType: normalizedAction,
        summaryNote,
        protocols
      })
    }
  };

  const createRes = await client.requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    return {
      ok: false,
      error: `Jira issue create failed (${createRes.status}): ${errText}`
    };
  }

  const created = await createRes.json();
  const updatedBatch = await linkJiraIssueToBatch(batch.id, created.key, nextDisposition);

  await updateMeta({ jiraProjectKey: targetProjectKey });
  await appendAudit({
    type: 'CONTINGENCY_DISPATCHED',
    batchId: batch.id,
    actor: useAppAuth ? 'ColdChain Auto-Dispatch' : 'ColdChain Dispatcher',
    message: `Executed ${normalizedAction} -> created Jira ${created.key} in ${targetProjectKey}`
  });

  return {
    ok: true,
    issueKey: created.key,
    issueId: created.id,
    updatedExisting: false,
    projectKey: targetProjectKey,
    actionType: normalizedAction,
    batch: updatedBatch
  };
}

/**
 * Posts a plain ADF comment to an existing Jira issue.
 */
export async function addJiraComment({ issueKey, text, useAppAuth = false }) {
  const client = useAppAuth ? api.asApp() : api.asUser();
  try {
    const res = await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text }]
            }
          ]
        }
      })
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * Seeds Confluence HACCP/SLA docs and linked Jira delivery tickets on the current Atlassian site
 * so judges can test the end-to-end Teamwork Graph + Confluence + Jira + Rovo workflow in one click.
 */
export async function seedAtlassianDemoScenario() {
  const [overview, meta, batches] = await Promise.all([getAtlassianOverview(), getMeta(), listBatches()]);
  const report = {
    jiraProjectKey: null,
    confluenceSpaceKey: null,
    createdPages: [],
    createdIssues: [],
    warnings: []
  };

  const orderedSpaces = orderConfluenceSpaces(
    overview.confluenceSpaces || [],
    meta,
    overview.confluenceProtocols
  );
  const haccpHtml = `<h2>Cold-Chain Thermal Safety Matrix</h2>
       <p>Applies to all ColdChain Command QR-tracked refrigerated shipments feeding central kitchens and branch hubs.</p>
       <table>
         <tr><th>Category</th><th>Safe Band</th><th>Critical Ceiling</th><th>Max Excursion</th><th>Mandatory Action</th></tr>
         <tr><td>Fresh Dairy (HACCP-DAIRY-01)</td><td>0.0C - 4.0C</td><td>7.5C</td><td>45 min</td><td>Expedite if warning; Quarantine + replace supplier batch if breached</td></tr>
         <tr><td>Chilled Protein (HACCP-PROTEIN-02)</td><td>-1.5C - 3.0C</td><td>6.0C</td><td>30 min</td><td>Zero tolerance over 6.0C; immediate quarantine and SLA claim</td></tr>
         <tr><td>Fresh Produce (HACCP-PRODUCE-03)</td><td>1.0C - 6.0C</td><td>10.0C</td><td>90 min</td><td>Prioritize first-out branch distribution</td></tr>
         <tr><td>Cold Biologics (GDP-PHARMA-04)</td><td>2.0C - 8.0C</td><td>10.5C</td><td>20 min</td><td>Immediate cold-vault transfer & QA pharmacist sign-off</td></tr>
       </table>`;
  const slaHtml = `<h2>Supplier SLA & Emergency Dispatch Rules</h2>
       <ul>
         <li><strong>Lacteos Bajio Express:</strong> 100% replacement dispatch within 90 minutes + 25% SLA penalty recovery when excursion exceeds 45 min on CDMX routes.</li>
         <li><strong>Carnicos Occidente ColdLink:</strong> Automatic credit + backup cold-hub reroute if core temperature exceeds 6.0C.</li>
         <li><strong>Branch Kitchen Priority:</strong> Always protect Kitchen-Roma-01 and Kitchen-Polanco-04 peak dinner prep windows first.</li>
       </ul>`;

  let seededSpace = null;
  if (orderedSpaces.length > 0) {
    let lastError = null;
    for (const candidateSpace of orderedSpaces) {
      const haccpPage = await ensureConfluencePage(
        candidateSpace.id,
        'ColdChain HACCP Protocol: Dairy, Protein & Produce (HACCP-01)',
        haccpHtml,
        { siteOrigin: overview.siteOrigin }
      );
      if (haccpPage.error) {
        lastError = haccpPage.error;
        continue;
      }
      const slaPage = await ensureConfluencePage(
        candidateSpace.id,
        'Supplier Cold-Chain SLA & Immediate Replacement Matrix',
        slaHtml,
        { siteOrigin: overview.siteOrigin }
      );
      if (slaPage.error) {
        lastError = slaPage.error;
        continue;
      }
      seededSpace = candidateSpace;
      report.confluenceSpaceKey = candidateSpace.key;
      report.createdPages.push(haccpPage, slaPage);
      await searchConfluenceProtocols('haccp', { siteOrigin: overview.siteOrigin });
      break;
    }
    if (!seededSpace && lastError) {
      report.warnings.push(`Could not seed Confluence pages in accessible spaces: ${lastError}`);
    }
  } else {
    report.warnings.push('No Confluence space found or user lacks Confluence access on this site.');
  }

  const project = overview.projects[0];
  if (project) {
    report.jiraProjectKey = project.key;
    await updateMeta({
      jiraProjectKey: project.key,
      confluenceSpaceKey: seededSpace?.key || orderedSpaces[0]?.key || null,
      demoSeededInAtlassian: true,
      lastSeededAt: new Date().toISOString()
    });

    const targetBatches = batches.filter((b) => b.id === 'LOT-MX-402' || b.id === 'LOT-GDL-819');
    for (const b of targetBatches) {
      if (!b.linkedIssues || b.linkedIssues.length === 0) {
        const res = await executeJiraContingency({
          batch: b,
          actionType: b.risk.recommendedAction,
          projectKey: project.key,
          summaryNote: 'Automated cold-chain traceability handoff triggered upon dock-gate thermal telemetry.'
        });
        if (res.ok) {
          report.createdIssues.push(res.issueKey);
        } else {
          report.warnings.push(res.error);
        }
      }
    }
  } else {
    report.warnings.push('No Jira project found on this site. Create one Jira project so ColdChain can dispatch tickets.');
  }

  return report;
}

/**
 * Publishes an auditable Confluence HACCP QA Compliance & Excursion Report for a batch.
 */
export async function publishConfluenceHaccpReport({ batch, summaryNote }) {
  const [overview, meta] = await Promise.all([getAtlassianOverview(), getMeta()]);
  const spaces = overview.confluenceSpaces || [];
  if (spaces.length === 0) {
    return { ok: false, error: 'No accessible Confluence space found on this site.' };
  }

  const orderedSpaces = orderConfluenceSpaces(spaces, meta, overview.confluenceProtocols);

  const policyOverrides = await getPolicyOverrides();
  const risk = evaluateBatchRisk(batch, policyOverrides);
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const title = `ColdChain QA Report: ${batch.id} (${stamp} UTC)`;
  const smartLink = batch.smartLinkUrl || buildSmartLinkUrl(batch.id);

  const rows = (batch.telemetry || [])
    .slice(-10)
    .map(
      (t) =>
        `<tr><td>${escapeXml(t.timestamp)}</td><td>${Number(t.temperatureC).toFixed(1)}C</td><td>${escapeXml(t.checkpoint)}</td><td>${escapeXml(t.notes)}</td></tr>`
    )
    .join('');

  const html = `
    <h2>ColdChain Compliance &amp; Excursion Assessment</h2>
    <p><strong>Batch:</strong> ${escapeXml(batch.id)} &mdash; ${escapeXml(batch.productName)}<br/>
       <strong>Supplier:</strong> ${escapeXml(batch.supplier)} | <strong>Route:</strong> ${escapeXml(batch.route)}<br/>
       <strong>Risk Verdict:</strong> ${escapeXml(risk.riskLevel)} (${risk.riskScore}/100) &mdash; ${escapeXml(risk.recommendedAction)}<br/>
       <strong>Cargo Protected:</strong> $${risk.roi?.cargoValueUsd?.toLocaleString() || batch.valueUsd} | <strong>SLA Exposure:</strong> $${risk.roi?.slaPenaltyUsd?.toLocaleString() || 0}<br/>
       <strong>Linked Jira Work Items:</strong> ${escapeXml((batch.linkedIssues || []).join(', ') || 'None yet')}<br/>
       <strong>Smart Link:</strong> <a href="${escapeXml(smartLink)}">${escapeXml(smartLink)}</a></p>
    ${summaryNote ? `<p><strong>Operational Note:</strong> ${escapeXml(summaryNote)}</p>` : ''}
    <h3>Thermal Telemetry Audit Trail</h3>
    <table>
      <tr><th>Timestamp</th><th>Temperature</th><th>Checkpoint</th><th>Notes</th></tr>
      ${rows}
    </table>`;

  let targetSpace = orderedSpaces[0];
  let created = { error: 'No accessible Confluence space found on this site.' };
  for (const candidateSpace of orderedSpaces) {
    const attempt = await ensureConfluencePage(candidateSpace.id, title, html, {
      siteOrigin: overview.siteOrigin
    });
    created = attempt;
    if (!attempt.error) {
      targetSpace = candidateSpace;
      break;
    }
  }
  if (created.error) {
    return { ok: false, error: created.error };
  }

  const primaryIssueKey = Array.isArray(batch.linkedIssues) ? batch.linkedIssues[0] : null;
  if (created.created) {
    if (primaryIssueKey) {
      const reportRef = created.webUrl ? `${created.title} (${created.webUrl})` : created.title;
      await addJiraComment({
        issueKey: primaryIssueKey,
        text: `Published Confluence HACCP QA Audit Report: ${reportRef} in space ${targetSpace.key}.`
      }).catch(() => {});
    }

    await appendAudit({
      type: 'CONFLUENCE_QA_REPORT',
      batchId: batch.id,
      actor: 'ColdChain Commander',
      message: `Published Confluence QA report "${title}" in space ${targetSpace.key}`
    });
  }

  return {
    ok: true,
    created: Boolean(created.created),
    pageId: created.id,
    title: created.title,
    webUrl: created.webUrl || null,
    spaceKey: targetSpace.key,
    spaceId: targetSpace.id
  };
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
