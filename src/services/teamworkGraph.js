import api from '@forge/api';

const USER_CONTEXT_QUERY = `
  query ColdChainUserContext($userId: ID!) {
    atlassianUserGoalsAndProjects(userId: $userId, first: 10) {
      edges {
        node {
          id
          ... on TownsquareGoal {
            name
            state {
              label
            }
          }
          ... on TownsquareProject {
            name
            state {
              label
            }
          }
        }
      }
    }
    atlassianUserAssignedJiraWorkItems(userId: $userId, first: 10) {
      edges {
        node {
          id
          key
          summary
          status {
            name
          }
          webUrl
        }
      }
    }
    atlassianUserReportedJiraWorkItems(userId: $userId, first: 10) {
      edges {
        node {
          id
          key
          summary
          status {
            name
          }
          webUrl
        }
      }
    }
  }
`;

const SPACE_WORK_ITEMS_QUERY = `
  query ColdChainSpaceWorkItems($spaceAri: ID!) {
    jiraSpaceWorkItems(spaceAri: $spaceAri, first: 10) {
      edges {
        node {
          id
          key
          summary
          status {
            name
          }
          webUrl
        }
      }
    }
  }
`;

/**
 * Fetches connected organizational context via Atlassian Teamwork Graph Curated Queries,
 * gracefully degrading if the site is new or has Preview TWG restrictions.
 */
export async function fetchTeamworkGraphContext({ accountId, cloudId, projectId, batch = null }) {
  const summary = {
    source: 'teamwork-graph-api',
    status: 'connected',
    goalsAndProjects: [],
    assignedWorkItems: [],
    reportedWorkItems: [],
    spaceWorkItems: [],
    diagnostics: []
  };

  if (!accountId) {
    summary.status = 'fallback';
    summary.source = 'jira-confluence-fallback';
    summary.diagnostics.push('Missing user accountId; skipping user ARI graph query.');
    return summary;
  }

  const userAri = `ari:cloud:identity::user/${accountId}`;

  try {
    const res = await api.asUser().requestTeamworkGraph(USER_CONTEXT_QUERY, { userId: userAri });
    const body = await res.json();

    if (res.ok && body?.data) {
      const gpEdges = body.data.atlassianUserGoalsAndProjects?.edges || [];
      summary.goalsAndProjects = gpEdges
        .map((e) => e?.node)
        .filter(Boolean)
        .map((n) => ({
          id: n.id,
          name: n.name || 'Goal / Project',
          state: n.state?.label || 'Active'
        }));

      const wiEdges = body.data.atlassianUserAssignedJiraWorkItems?.edges || [];
      summary.assignedWorkItems = wiEdges
        .map((e) => e?.node)
        .filter(Boolean)
        .map((n) => ({
          id: n.id,
          key: n.key,
          summary: n.summary,
          status: n.status?.name || 'Open',
          webUrl: n.webUrl
        }));

      const repEdges = body.data.atlassianUserReportedJiraWorkItems?.edges || [];
      summary.reportedWorkItems = repEdges
        .map((e) => e?.node)
        .filter(Boolean)
        .map((n) => ({
          id: n.id,
          key: n.key,
          summary: n.summary,
          status: n.status?.name || 'Open',
          webUrl: n.webUrl
        }));
    } else {
      summary.status = 'partial';
      summary.diagnostics.push(`TWG user query HTTP ${res.status}: ${JSON.stringify(body?.errors?.[0]?.message || 'unavailable')}`);
    }
  } catch (err) {
    summary.status = 'fallback';
    summary.source = 'jira-confluence-fallback';
    summary.diagnostics.push(`TWG user query fallback: ${err?.message || String(err)}`);
  }

  if (cloudId && projectId) {
    const spaceAri = `ari:cloud:jira:${cloudId}:project/${projectId}`;
    try {
      const spaceRes = await api.asUser().requestTeamworkGraph(SPACE_WORK_ITEMS_QUERY, { spaceAri });
      const spaceBody = await spaceRes.json();
      if (spaceRes.ok && spaceBody?.data) {
        const edges = spaceBody.data.jiraSpaceWorkItems?.edges || [];
        summary.spaceWorkItems = edges
          .map((e) => e?.node)
          .filter(Boolean)
          .map((n) => ({
            id: n.id,
            key: n.key,
            summary: n.summary,
            status: n.status?.name || 'Open',
            webUrl: n.webUrl
          }));
      } else {
        summary.diagnostics.push(`TWG space query HTTP ${spaceRes.status}`);
      }
    } catch (err) {
      summary.diagnostics.push(`TWG space query fallback: ${err?.message || String(err)}`);
    }
  }

  if (
    summary.goalsAndProjects.length === 0 &&
    summary.assignedWorkItems.length === 0 &&
    summary.reportedWorkItems.length === 0 &&
    summary.spaceWorkItems.length === 0 &&
    summary.diagnostics.length > 0
  ) {
    summary.status = 'fallback';
    summary.source = 'jira-confluence-fallback';
  }

  return correlateSummaryWithBatch(summary, batch);
}

/**
 * Correlates Teamwork Graph goals, projects, and work items with a specific cold-chain batch
 * (batch ID, linked issues, destination hubs, supplier, and product category tokens).
 */
export function extractBatchSignals(batch) {
  if (!batch) return [];
  const rawTokens = [
    batch.id,
    batch.supplier,
    batch.productName,
    batch.category?.replace(/_/g, ' '),
    ...(batch.destinationHubs || []),
    ...(batch.linkedIssues || [])
  ]
    .filter(Boolean)
    .join(' ');

  const stopWords = new Set(['and', 'the', 'cold', 'fresh', 'hub', 'units', 'mix', 'cuts', 'kit']);
  const tokens = rawTokens
    .replace(/->/g, ' ')
    .split(/[\s,/()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t.toLowerCase()));

  return [...new Set(tokens)];
}

export function correlateItemsWithBatch(items = [], batch) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const signals = extractBatchSignals(batch);
  const linkedSet = new Set((batch?.linkedIssues || []).map((k) => String(k).toUpperCase()));

  return [...items]
    .map((item) => {
      const hay = `${item.key || ''} ${item.name || ''} ${item.summary || ''} ${item.state || ''} ${item.status || ''}`.toLowerCase();
      const matchedSignals = [];

      if (item.key && linkedSet.has(String(item.key).toUpperCase())) {
        matchedSignals.push(item.key);
      }
      for (const sig of signals) {
        if (hay.includes(sig.toLowerCase()) && !matchedSignals.includes(sig)) {
          matchedSignals.push(sig);
        }
      }

      return {
        ...item,
        relevance: matchedSignals.length > 0 ? 'direct' : 'workspace',
        matchedSignals
      };
    })
    .sort((a, b) => (b.matchedSignals.length || 0) - (a.matchedSignals.length || 0));
}

function correlateSummaryWithBatch(summary, batch) {
  const goalsAndProjects = correlateItemsWithBatch(summary.goalsAndProjects, batch);
  const assignedWorkItems = correlateItemsWithBatch(summary.assignedWorkItems, batch);
  const reportedWorkItems = correlateItemsWithBatch(summary.reportedWorkItems, batch);
  const spaceWorkItems = correlateItemsWithBatch(summary.spaceWorkItems, batch);

  const directMatches = [
    ...goalsAndProjects,
    ...assignedWorkItems,
    ...reportedWorkItems,
    ...spaceWorkItems
  ].filter((item) => item.relevance === 'direct');

  return {
    ...summary,
    batchId: batch?.id || null,
    correlatedCount: directMatches.length,
    goalsAndProjects,
    assignedWorkItems,
    reportedWorkItems,
    spaceWorkItems
  };
}
