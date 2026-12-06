import { kvs } from '@forge/kvs';
import { buildSeedBatches, evaluateBatchRisk, normalizeBatchId } from './coldchainDomain.js';

const INDEX_KEY = 'coldchain:index';
const AUDIT_KEY = 'coldchain:audit';
const META_KEY = 'coldchain:meta';
const batchKey = (id) => `coldchain:batch:${normalizeBatchId(id)}`;

/**
 * Ensures baseline demo batches exist in Forge KVS so first-load views are always rich.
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
  await kvs.set(META_KEY, { initializedAt: new Date().toISOString(), demoSeededInAtlassian: false });
  return ids;
}

export async function listBatches() {
  const ids = await ensureInitialized();
  const batches = [];
  for (const id of ids) {
    const b = await kvs.get(batchKey(id));
    if (b) {
      batches.push({ ...b, risk: evaluateBatchRisk(b) });
    }
  }
  return batches;
}

export async function getBatch(batchId) {
  await ensureInitialized();
  const normalized = normalizeBatchId(batchId);
  if (!normalized) return null;
  const batch = await kvs.get(batchKey(normalized));
  if (!batch) return null;
  return { ...batch, risk: evaluateBatchRisk(batch) };
}

export async function upsertBatch(batch) {
  const ids = await ensureInitialized();
  const normalized = normalizeBatchId(batch.id);
  const record = { ...batch, id: normalized, qrUri: batch.qrUri || `coldchain://lot/${normalized}` };
  await kvs.set(batchKey(normalized), record);

  if (!ids.includes(normalized)) {
    await kvs.set(INDEX_KEY, [normalized, ...ids]);
  }
  return { ...record, risk: evaluateBatchRisk(record) };
}

export async function recordTelemetryReading({ batchId, temperatureC, checkpoint, notes, actor = 'Operator QR Scan' }) {
  await ensureInitialized();
  const normalized = normalizeBatchId(batchId);
  let batch = await kvs.get(batchKey(normalized));

  if (!batch) {
    // Allow instant onboarding of any newly scanned physical QR label.
    batch = {
      id: normalized,
      qrUri: `coldchain://lot/${normalized}`,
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
  const risk = evaluateBatchRisk(batch);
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

export async function resetAndReseedBatches() {
  const seeds = buildSeedBatches();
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
