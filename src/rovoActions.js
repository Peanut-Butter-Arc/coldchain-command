import { evaluateBatchRisk, parseQrPayload, buildSmartLinkUrl } from './services/coldchainDomain.js';
import { getBatch, getPolicyOverrides, recordTelemetryReading } from './services/storageService.js';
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

  const initialBatch = await getBatch(batchId);
  if (!initialBatch) {
    return { ok: false, error: `Batch ${batchId} was not found in ColdChain registry.` };
  }

  const overview = await getAtlassianOverview();
  const categoryPrefix = (initialBatch.category || 'DAIRY_FRESH').split('_')[0].toLowerCase();
  const protocols = await searchConfluenceProtocols(categoryPrefix);
  const [policyOverrides, batch] = await Promise.all([getPolicyOverrides(), getBatch(batchId)]);
  const activeBatch = batch || initialBatch;
  const twg = await fetchTeamworkGraphContext({
    accountId: overview.user?.accountId,
    cloudId: context?.cloudId || null,
    projectId: overview.projects?.[0]?.id,
    batch: activeBatch
  });

  return {
    ok: true,
    batch: {
      id: activeBatch.id,
      qrUri: activeBatch.qrUri,
      smartLinkUrl: activeBatch.smartLinkUrl || buildSmartLinkUrl(activeBatch.id),
      productName: activeBatch.productName,
      category: activeBatch.category,
      supplier: activeBatch.supplier,
      route: activeBatch.route,
      destinationHubs: activeBatch.destinationHubs,
      vehicleId: activeBatch.vehicleId,
      etaMinutes: activeBatch.etaMinutes,
      valueUsd: activeBatch.valueUsd,
      disposition: activeBatch.disposition,
      linkedIssues: activeBatch.linkedIssues,
      recentTelemetry: (activeBatch.telemetry || []).slice(-6)
    },
    risk: evaluateBatchRisk(activeBatch, policyOverrides),
    teamworkGraph: {
      status: twg.status,
      source: twg.source,
      correlatedCount: twg.correlatedCount,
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
  let policyOverrides = await getPolicyOverrides();
  if (!policyOverrides) {
    await searchConfluenceProtocols('');
    policyOverrides = await getPolicyOverrides();
  }
  return {
    ok: true,
    ...evaluateBatchRisk(batch, policyOverrides)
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
