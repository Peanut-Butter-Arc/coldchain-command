import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { kvs } from '@forge/kvs';
import { buildSeedBatches, buildSmartLinkUrl, evaluateBatchRisk, normalizeBatchId } from './coldchainDomain.js';

const INDEX_KEY = 'coldchain:index';
const AUDIT_KEY = 'coldchain:audit';
const META_KEY = 'coldchain:meta';
const POLICY_KEY = 'coldchain:policies';
const batchKey = (id) => `coldchain:batch:${normalizeBatchId(id)}`;

/**
 * Ensures baseline demo batches and per-site webhook token exist in Forge KVS.
 */
export async function ensureInitialized() {
  let index = await kvs.get(INDEX_KEY);
  if (Array.isArray(index) && index.length > 0) {
    return index;
  }

  const seeds = buildSeedBatches();
  const ids = [];
  for (const batch of seeds) {
    await kvs.set(batchKey(batch.id), batch);
    ids.push(batch.id);
  }
  await kvs.set(INDEX_KEY, ids);
  await kvs.set(AUDIT_KEY, [
    {
      id: `evt-${Date.now()}`,
      timestamp: new Date().toISOString(),
      type: 'SYSTEM_INIT',
      batchId: 'ALL',
      actor: 'ColdChain Engine',
      message: 'Initialized baseline cold-chain telemetry registry (4 active shipments).'
    }
  ]);
  const existingMeta = (await kvs.get(META_KEY)) || {};
  await kvs.set(META_KEY, {
    ...existingMeta,
    initializedAt: new Date().toISOString(),
    demoSeededInAtlassian: Boolean(existingMeta.demoSeededInAtlassian),
    webhookToken: existingMeta.webhookToken || generateWebhookToken()
  });
  return ids;
}

function generateWebhookToken() {
  return `cc_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export async function getPolicyOverrides() {
  return (await kvs.get(POLICY_KEY)) || null;
}

export async function clearPolicyOverrides() {
  await kvs.delete(POLICY_KEY).catch(() => {});
}

export async function savePolicyOverrides(overrides) {
  if (!overrides) return null;
  const hasCategories = overrides.categories && Object.keys(overrides.categories).length > 0;
  const hasSla =
    Number.isFinite(overrides.slaPenaltyRate) ||
    Object.keys(overrides.supplierSlaRates || {}).length > 0 ||
    (overrides.priorityHubs || []).length > 0;
  if (!hasCategories && !hasSla) {
    return getPolicyOverrides();
  }
  await kvs.set(POLICY_KEY, overrides);
  return overrides;
}

export async function getOrCreateWebhookToken() {
  const meta = await getMeta();
  if (meta.webhookToken) {
    return meta.webhookToken;
  }
  const token = generateWebhookToken();
  await updateMeta({ webhookToken: token });
  return token;
}

/**
 * Derives a batch-scoped QR webhook token from the site secret so printed QR labels
 * cannot be used to mutate other shipments.
 */
export async function getBatchQrToken(batchId) {
  const normalized = normalizeBatchId(batchId);
  if (!normalized) return null;
  const siteSecret = await getOrCreateWebhookToken();
  const digest = createHmac('sha256', siteSecret).update(normalized).digest('hex').slice(0, 20);
  return `ccb_${digest}`;
}

function safeEqual(aStr, bStr) {
  const a = Buffer.from(String(aStr || '').trim(), 'utf8');
  const b = Buffer.from(String(bStr || '').trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function verifyWebhookToken(candidate, batchId = null) {
  if (!candidate || typeof candidate !== 'string') return false;
  const expectedMaster = await getOrCreateWebhookToken();
  if (safeEqual(candidate, expectedMaster)) {
    return true;
  }
  if (batchId) {
    const expectedBatchToken = await getBatchQrToken(batchId);
    if (expectedBatchToken && safeEqual(candidate, expectedBatchToken)) {
      return true;
    }
  }
  return false;
}

export async function listBatches() {
  const [ids, policyOverrides] = await Promise.all([ensureInitialized(), getPolicyOverrides()]);
  const records = await Promise.all(ids.map((id) => kvs.get(batchKey(id))));
  return records
    .filter(Boolean)
    .map((b) => ({ ...b, risk: evaluateBatchRisk(b, policyOverrides) }));
}

export async function getBatch(batchId) {
  await ensureInitialized();
  const normalized = normalizeBatchId(batchId);
  if (!normalized) return null;
  const [batch, policyOverrides] = await Promise.all([kvs.get(batchKey(normalized)), getPolicyOverrides()]);
  if (!batch) return null;
  return { ...batch, risk: evaluateBatchRisk(batch, policyOverrides) };
}

export async function upsertBatch(batch) {
  const [ids, policyOverrides] = await Promise.all([ensureInitialized(), getPolicyOverrides()]);
  const normalized = normalizeBatchId(batch.id);
  const record = {
    ...batch,
    id: normalized,
    qrUri: batch.qrUri || `coldchain://lot/${normalized}`,
    smartLinkUrl: batch.smartLinkUrl || buildSmartLinkUrl(normalized)
  };
  await kvs.set(batchKey(normalized), record);

  if (!ids.includes(normalized)) {
    await kvs.set(INDEX_KEY, [normalized, ...ids]);
  }
  return { ...record, risk: evaluateBatchRisk(record, policyOverrides) };
}

export async function recordTelemetryReading({ batchId, temperatureC, checkpoint, notes, actor = 'Operator QR Scan' }) {
  const [, policyOverrides] = await Promise.all([ensureInitialized(), getPolicyOverrides()]);
  const normalized = normalizeBatchId(batchId);
  let batch = await kvs.get(batchKey(normalized));

  if (!batch) {
    // Allow instant onboarding of any newly scanned physical QR label.
    batch = {
      id: normalized,
      qrUri: `coldchain://lot/${normalized}`,
      smartLinkUrl: buildSmartLinkUrl(normalized),
      productName: `Field-Scanned Cold Lot (${normalized})`,
      category: 'DAIRY_FRESH',
      supplier: 'Field QR Onboarding',
      route: `${checkpoint || 'Field Origin'} -> Central Distribution Hub`,
      destinationHubs: ['Central-Hub-01'],
      vehicleId: 'SCANNER-MOBILE-01',
      etaMinutes: 35,
      valueUsd: 4500,
      disposition: 'MONITORING',
      linkedIssues: [],
      telemetry: []
    };
  }

  const entry = {
    timestamp: new Date().toISOString(),
    temperatureC: Number(temperatureC),
    checkpoint: checkpoint || 'QR Dock Checkpoint',
    notes: notes || 'QR scan telemetry captured'
  };

  batch.telemetry = [...(batch.telemetry || []), entry].slice(-30);
  const risk = evaluateBatchRisk(batch, policyOverrides);
  if (risk.riskLevel === 'CRITICAL') {
    batch.disposition = 'ACTION_REQUIRED';
  }

  const saved = await upsertBatch(batch);
  await appendAudit({
    type: 'QR_SCAN_TELEMETRY',
    batchId: normalized,
    actor,
    message: `Scanned at ${entry.checkpoint}: ${entry.temperatureC.toFixed(1)}C (${risk.riskLevel})`
  });
  return saved;
}

export async function linkJiraIssueToBatch(batchId, issueKey, disposition) {
  const normalized = normalizeBatchId(batchId);
  const batch = await kvs.get(batchKey(normalized));
  if (!batch) return null;

  const existing = Array.isArray(batch.linkedIssues) ? batch.linkedIssues : [];
  if (issueKey && !existing.includes(issueKey)) {
    batch.linkedIssues = [issueKey, ...existing];
  }
  if (disposition) {
    batch.disposition = disposition;
  }
  return upsertBatch(batch);
}

export async function findBatchByIssueKey(issueKey) {
  if (!issueKey) return null;
  const batches = await listBatches();
  return batches.find((b) => Array.isArray(b.linkedIssues) && b.linkedIssues.includes(issueKey)) || null;
}

export async function findMentionedBatchId(text) {
  if (!text || typeof text !== 'string') return null;
  const ids = await ensureInitialized();
  const upperText = text.toUpperCase();
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRe = new RegExp(`(^|[^A-Z0-9_-])${escaped}([^A-Z0-9_-]|$)`);
    if (boundaryRe.test(upperText)) {
      return id;
    }
  }
  return null;
}

export async function resetAndReseedBatches() {
  const existingIds = (await kvs.get(INDEX_KEY)) || [];
  const seeds = buildSeedBatches();
  const seedIdSet = new Set(seeds.map((s) => s.id));
  const staleIds = existingIds.filter((id) => !seedIdSet.has(id));
  await Promise.all([
    ...staleIds.map((id) => kvs.delete(batchKey(id)).catch(() => {})),
    clearPolicyOverrides()
  ]);

  const ids = [];
  for (const batch of seeds) {
    await kvs.set(batchKey(batch.id), batch);
    ids.push(batch.id);
  }
  await kvs.set(INDEX_KEY, ids);
  await appendAudit({
    type: 'SCENARIO_RESET',
    batchId: 'ALL',
    actor: 'System Demo',
    message: 'Reset baseline telemetry batches for live demo.'
  });
  return listBatches();
}

export async function appendAudit({ type, batchId, actor, message }) {
  const current = (await kvs.get(AUDIT_KEY)) || [];
  const next = [
    {
      id: `evt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      type,
      batchId,
      actor,
      message
    },
    ...current
  ].slice(0, 40);
  await kvs.set(AUDIT_KEY, next);
  return next;
}

export async function getAuditLog() {
  await ensureInitialized();
  return (await kvs.get(AUDIT_KEY)) || [];
}

export async function getMeta() {
  await ensureInitialized();
  return (await kvs.get(META_KEY)) || {};
}

export async function updateMeta(patch) {
  const current = await getMeta();
  const next = { ...current, ...patch };
  await kvs.set(META_KEY, next);
  return next;
}
