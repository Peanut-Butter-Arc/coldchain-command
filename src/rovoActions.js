import { evaluateBatchRisk, parseQrPayload } from './services/coldchainDomain.js';
import { getBatch, recordTelemetryReading } from './services/storageService.js';
import {
  executeJiraContingency,
  getAtlassianOverview,
  publishConfluenceHaccpReport,
  searchConfluenceProtocols
} from './services/atlassianSync.js';
import { fetchTeamworkGraphContext } from './services/teamworkGraph.js';

/**
 * Rovo & MCP Action: Fetches full cold-chain context across KVS, Teamwork Graph, Confluence, and Jira.
 */
export async function inspectBatchContext(payload, context) {
  const { batchId } = parseQrPayload(payload?.batchId || '');
  if (!batchId) {
    return { ok: false, error: 'Provide a valid batchId (for example LOT-MX-402).' };
  }

  const batch = await getBatch(batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${batchId} was not found in ColdChain registry.` };
  }

  const overview = await getAtlassianOverview();
  const twg = await fetchTeamworkGraphContext({
    accountId: overview.user?.accountId,
    cloudId: context?.cloudId || null,
    projectId: overview.projects?.[0]?.id
  });
  const protocols = await searchConfluenceProtocols(batch.category.split('_')[0].toLowerCase());

  return {
    ok: true,
    batch: {
      id: batch.id,
      qrUri: batch.qrUri,
      smartLinkUrl: batch.smartLinkUrl,
      productName: batch.productName,
      category: batch.category,
      supplier: batch.supplier,
      route: batch.route,
      destinationHubs: batch.destinationHubs,
      vehicleId: batch.vehicleId,
      etaMinutes: batch.etaMinutes,
      valueUsd: batch.valueUsd,
      disposition: batch.disposition,
      linkedIssues: batch.linkedIssues,
      recentTelemetry: (batch.telemetry || []).slice(-6)
    },
    risk: evaluateBatchRisk(batch),
    teamworkGraph: {
      status: twg.status,
      source: twg.source,
      goalsAndProjects: twg.goalsAndProjects.slice(0, 5),
      assignedWorkItems: twg.assignedWorkItems.slice(0, 5),
      reportedWorkItems: twg.reportedWorkItems.slice(0, 5),
      spaceWorkItems: twg.spaceWorkItems.slice(0, 5)
    },
    confluenceProtocols: protocols.slice(0, 4),
    availableJiraProjects: overview.projects.slice(0, 5).map((p) => p.key)
  };
}

/**
 * Rovo & MCP Action: Evaluates HACCP cumulative thermal abuse, ROI, and recommended disposition.
 */
export async function evaluateThermalRisk(payload) {
  const { batchId } = parseQrPayload(payload?.batchId || '');
  const batch = await getBatch(batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${batchId || '(missing)'} not found.` };
  }
  return {
    ok: true,
    ...evaluateBatchRisk(batch)
  };
}

/**
 * Rovo & MCP Action: Logs a new QR telemetry checkpoint scan and updates thermal status.
 */
export async function logQrTelemetry(payload) {
  const parsed = parseQrPayload(payload?.batchId || '');
  const batchId = parsed.batchId;
  const temperatureC = Number(payload?.temperatureC ?? parsed.temperatureC);
  if (!batchId || !Number.isFinite(temperatureC)) {
    return { ok: false, error: 'Both batchId and numeric temperatureC are required.' };
  }

  const updated = await recordTelemetryReading({
    batchId,
    temperatureC,
    checkpoint: payload?.checkpoint || parsed.checkpoint || 'Rovo / MCP Telemetry Input',
    notes: payload?.notes || parsed.notes || 'Recorded via Rovo / MCP action',
    actor: 'Rovo / MCP Tool'
  });

  return {
    ok: true,
    batchId: updated.id,
    disposition: updated.disposition,
    risk: updated.risk
  };
}

/**
 * Rovo & MCP Action: Dispatches or updates a Jira contingency work item with full context.
 */
export async function executeContingency(payload) {
  const { batchId } = parseQrPayload(payload?.batchId || '');
  const batch = await getBatch(batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${batchId || '(missing)'} not found.` };
  }

  return executeJiraContingency({
    batch,
    actionType: payload?.actionType,
    projectKey: payload?.projectKey,
    summaryNote: payload?.summaryNote || 'Dispatched autonomously via ColdChain Commander (Rovo / MCP).'
  });
}

/**
 * Rovo & MCP Action: Publishes a formal HACCP excursion & compliance audit report page in Confluence.
 */
export async function publishHaccpReport(payload) {
  const { batchId } = parseQrPayload(payload?.batchId || '');
  const batch = await getBatch(batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${batchId || '(missing)'} not found.` };
  }

  return publishConfluenceHaccpReport({
    batch,
    summaryNote: payload?.summaryNote || 'Published via ColdChain Commander (Rovo / MCP).'
  });
}
