import Resolver from '@forge/resolver';
import { webTrigger } from '@forge/api';
import {
  evaluateBatchRisk,
  normalizeBatchId,
  parseQrPayload
} from './services/coldchainDomain.js';
import {
  getAuditLog,
  getBatch,
  getBatchQrToken,
  getMeta,
  getPolicyOverrides,
  listBatches,
  recordTelemetryReading,
  resetAndReseedBatches,
  upsertBatch,
  appendAudit,
  findBatchByIssueKey
} from './services/storageService.js';
import {
  executeJiraContingency,
  getAtlassianOverview,
  publishConfluenceHaccpReport,
  rankConfluenceProtocols,
  searchConfluenceProtocols,
  seedAtlassianDemoScenario
} from './services/atlassianSync.js';
import { fetchTeamworkGraphContext } from './services/teamworkGraph.js';

const ResolverCtor = Resolver?.default || Resolver;
const resolver = new ResolverCtor();

async function buildContextSnapshot({ cloudId, batch, overview }) {
  const targetOverview = overview || (await getAtlassianOverview());
  const firstProjectId = targetOverview.projects?.[0]?.id;
  const twg = await fetchTeamworkGraphContext({
    accountId: targetOverview.user?.accountId,
    cloudId,
    projectId: firstProjectId,
    batch
  });

  const batchKeyword = batch?.category?.split('_')?.[0]?.toLowerCase() || 'haccp';
  const [protocols, policyOverrides] = await Promise.all([
    overview?.confluenceProtocols
      ? Promise.resolve(rankConfluenceProtocols(overview.confluenceProtocols, batchKeyword))
      : searchConfluenceProtocols(batchKeyword, { siteOrigin: targetOverview.siteOrigin }),
    getPolicyOverrides()
  ]);

  return {
    teamworkGraph: twg,
    confluenceProtocols: protocols.length ? protocols : targetOverview.confluenceProtocols,
    priorityHubs: policyOverrides?.priorityHubs || [],
    policySource: policyOverrides?.sourceTitle || null,
    jiraProjects: targetOverview.projects,
    recentIssues: targetOverview.recentIssues,
    confluenceSpaces: targetOverview.confluenceSpaces,
    user: targetOverview.user
      ? { displayName: targetOverview.user.displayName, accountId: targetOverview.user.accountId }
      : null
  };
}

async function resolveWebhookUrl() {
  try {
    return await webTrigger.getUrl('coldchain-qr-intake');
  } catch {
    return null;
  }
}

async function buildBatchTokenMap(batches) {
  const entries = await Promise.all(
    (batches || []).map(async (b) => [b.id, await getBatchQrToken(b.id)])
  );
  return Object.fromEntries(entries);
}

resolver.define('getDashboardState', async ({ payload, context }) => {
  const issueKey = context?.extension?.issue?.key || null;
  const configuredBatchId = context?.extension?.config?.batchId || payload?.configuredBatchId || null;
  const cloudId = context?.cloudId || null;

  // Sync overview/Confluence policies first so batches immediately reflect live Confluence edits.
  const [overview, webhookUrl] = await Promise.all([
    getAtlassianOverview(),
    resolveWebhookUrl()
  ]);

  const [batches, auditLog, meta] = await Promise.all([
    listBatches(),
    getAuditLog(),
    getMeta()
  ]);

  let matchedBatch = configuredBatchId
    ? batches.find((b) => b.id === normalizeBatchId(configuredBatchId)) || null
    : null;
  if (!matchedBatch && issueKey) {
    matchedBatch = await findBatchByIssueKey(issueKey);
  }
  if (!matchedBatch && batches.length > 0) {
    matchedBatch = batches[0];
  }

  const [connectedContext, batchTokens] = await Promise.all([
    buildContextSnapshot({ cloudId, batch: matchedBatch, overview }),
    buildBatchTokenMap(batches)
  ]);

  return {
    moduleKey: context?.moduleKey || 'coldchain-command-hub',
    issueKey,
    configuredBatchId,
    webhookUrl,
    batchTokens,
    batches,
    matchedBatchId: matchedBatch?.id || null,
    auditLog,
    meta,
    connectedContext
  };
});

resolver.define('getBatchContext', async ({ payload, context }) => {
  const { batchId } = payload || {};
  const batch = await getBatch(batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${batchId} not found.` };
  }
  const connectedContext = await buildContextSnapshot({
    cloudId: context?.cloudId || null,
    batch
  });
  const policyOverrides = await getPolicyOverrides();
  const refreshedBatch = await getBatch(batchId);
  return {
    ok: true,
    batch: refreshedBatch || batch,
    risk: evaluateBatchRisk(refreshedBatch || batch, policyOverrides),
    connectedContext
  };
});

resolver.define('createBatch', async ({ payload }) => {
  const id = normalizeBatchId(payload?.id);
  if (!id) {
    return { ok: false, error: 'Please provide a valid batch ID (e.g. LOT-NYC-501).' };
  }
  const existing = await getBatch(id);
  if (existing) {
    return { ok: false, error: `Batch ${id} already exists.` };
  }

  const parsedInitialTemp = Number(payload?.initialTempC ?? 2.8);
  const initialTemp = Number.isFinite(parsedInitialTemp) ? parsedInitialTemp : 2.8;
  const parsedValueUsd = Number(payload?.valueUsd);
  const valueUsd = Number.isFinite(parsedValueUsd) && parsedValueUsd > 0 ? Math.round(parsedValueUsd) : 5000;
  const hubs = String(payload?.destinationHubs || 'Central-Kitchen-01')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const created = await upsertBatch({
    id,
    qrUri: `coldchain://lot/${id}`,
    smartLinkUrl: `https://coldchain-command.app/lot/${id}`,
    productName: payload?.productName?.trim() || `Refrigerated Shipment (${id})`,
    category: payload?.category || 'DAIRY_FRESH',
    supplier: payload?.supplier?.trim() || 'ColdLink Partner',
    route: payload?.route?.trim() || 'Origin Plant -> Regional Distribution Hub',
    destinationHubs: hubs.length ? hubs : ['Central-Kitchen-01'],
    vehicleId: payload?.vehicleId?.trim() || 'REEFER-UNIT-99',
    etaMinutes: Number(payload?.etaMinutes || 30),
    valueUsd,
    disposition: 'MONITORING',
    linkedIssues: [],
    telemetry: [
      {
        timestamp: new Date().toISOString(),
        temperatureC: initialTemp,
        checkpoint: payload?.checkpoint?.trim() || 'Origin Cold Dock',
        notes: 'Initial QR lot registration'
      }
    ]
  });

  await appendAudit({
    type: 'BATCH_REGISTERED',
    batchId: created.id,
    actor: 'Operations Lead',
    message: `Registered ${created.productName} (${created.risk.protocolTag}) at ${initialTemp.toFixed(1)}C.`
  });

  const batches = await listBatches();
  return {
    ok: true,
    batch: created,
    batches,
    batchTokens: await buildBatchTokenMap(batches),
    auditLog: await getAuditLog()
  };
});

resolver.define('scanQrTelemetry', async ({ payload }) => {
  const parsed = parseQrPayload(payload?.qrInput || payload?.batchId || '');
  const batchId = parsed.batchId;
  if (!batchId) {
    return { ok: false, error: 'Invalid or empty QR / Batch ID.' };
  }

  const tempInput =
    payload?.temperatureC !== undefined && payload?.temperatureC !== ''
      ? Number(payload.temperatureC)
      : parsed.temperatureC;

  if (tempInput === undefined || !Number.isFinite(tempInput)) {
    const existing = await getBatch(batchId);
    if (!existing) {
      return {
        ok: false,
        error: `Scanned QR '${batchId}' is not registered yet. Enter an initial temperature (C) to onboard it.`
      };
    }
    return {
      ok: true,
      mode: 'lookup',
      batch: existing,
      batches: await listBatches(),
      auditLog: await getAuditLog()
    };
  }

  const updated = await recordTelemetryReading({
    batchId,
    temperatureC: tempInput,
    checkpoint: payload?.checkpoint || parsed.checkpoint || 'QR Dock Scanner',
    notes: payload?.notes || parsed.notes || 'Scanned via ColdChain QR Scanner',
    actor: payload?.actor || 'Dock Operator (QR)'
  });

  const batches = await listBatches();
  return {
    ok: true,
    mode: 'telemetry_logged',
    batch: updated,
    batches,
    batchTokens: await buildBatchTokenMap(batches),
    auditLog: await getAuditLog()
  };
});

resolver.define('dispatchContingency', async ({ payload }) => {
  const batch = await getBatch(payload?.batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${payload?.batchId} not found.` };
  }
  const res = await executeJiraContingency({
    batch,
    actionType: payload?.actionType,
    projectKey: payload?.projectKey,
    summaryNote: payload?.summaryNote
  });
  return {
    ...res,
    batches: await listBatches(),
    auditLog: await getAuditLog()
  };
});

resolver.define('publishReport', async ({ payload }) => {
  const batch = await getBatch(payload?.batchId);
  if (!batch) {
    return { ok: false, error: `Batch ${payload?.batchId} not found.` };
  }
  const res = await publishConfluenceHaccpReport({
    batch,
    summaryNote: payload?.summaryNote
  });
  return {
    ...res,
    auditLog: await getAuditLog()
  };
});

resolver.define('seedDemoScenario', async () => {
  const report = await seedAtlassianDemoScenario();
  const batches = await listBatches();
  return {
    ok: true,
    report,
    batches,
    batchTokens: await buildBatchTokenMap(batches),
    auditLog: await getAuditLog(),
    meta: await getMeta()
  };
});

resolver.define('resetDemoData', async () => {
  const batches = await resetAndReseedBatches();
  return {
    ok: true,
    batches,
    batchTokens: await buildBatchTokenMap(batches),
    auditLog: await getAuditLog()
  };
});

export const handler = resolver.getDefinitions();
