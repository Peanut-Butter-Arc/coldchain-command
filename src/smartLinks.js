import { evaluateBatchRisk } from './services/coldchainDomain.js';
import { getBatch, getPolicyOverrides } from './services/storageService.js';

/**
 * Resolves ColdChain lot URLs into Teamwork Graph Smart Link entities (schema v2.0)
 * when pasted inside Jira issues, Confluence pages, or Atlassian search.
 */
export async function resolveColdChainSmartLink(request) {
  const payload = request?.payload || {};
  const urls = Array.isArray(payload.urls)
    ? payload.urls
    : payload.url
      ? [payload.url]
      : [];
  const policyOverrides = await getPolicyOverrides();
  const entities = await Promise.all(urls.map((url) => resolveSingleUrl(url, policyOverrides)));
  return { entities };
}

async function resolveSingleUrl(url, policyOverrides) {
  const match = String(url || '').match(/\/lot\/([A-Za-z0-9_-]+)/i);
  const batchId = match?.[1];

  if (!batchId) {
    return {
      identifier: { url },
      meta: { access: 'forbidden', visibility: 'not_found' }
    };
  }

  const batch = await getBatch(batchId);
  if (!batch) {
    return {
      identifier: { url },
      meta: { access: 'forbidden', visibility: 'not_found' }
    };
  }

  const risk = batch.risk || evaluateBatchRisk(batch, policyOverrides);
  const lastReading = batch.telemetry?.[batch.telemetry.length - 1];
  const updatedAt = lastReading?.timestamp || new Date().toISOString();

  return {
    identifier: { url },
    meta: { access: 'granted', visibility: 'public' },
    entity: {
      schemaVersion: '2.0',
      id: batch.id,
      updateSequenceNumber: Date.now(),
      displayName: `${batch.id} [${risk.riskLevel}] ${batch.productName}`,
      description: `Live ${risk.currentTempC?.toFixed(1) ?? '--'}C (${risk.minTempC}C-${risk.maxTempC}C) | ${risk.excursionMinutes}m excursion | ${risk.remainingShelfLifeHours}h shelf life | $${risk.roi?.cargoValueUsd?.toLocaleString()} cargo (${risk.policyPageTitle || risk.protocolTag}) -> ${risk.recommendedAction}`,
      url,
      'atlassian:remote-link': {
        type: 'document'
      },
      createdAt: batch.telemetry?.[0]?.timestamp || updatedAt,
      lastUpdatedAt: updatedAt
    }
  };
}
