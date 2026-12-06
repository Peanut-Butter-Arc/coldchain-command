import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSeedBatches,
  buildSmartLinkUrl,
  evaluateBatchRisk,
  parseQrPayload
} from '../src/services/coldchainDomain.js';

test('parseQrPayload parses URI, URL, JSON, and raw batch identifiers', () => {
  assert.deepEqual(parseQrPayload('coldchain://lot/lot-mx-402?temp=6.9&cp=Dock-B'), {
    batchId: 'LOT-MX-402',
    temperatureC: 6.9,
    checkpoint: 'Dock-B',
    notes: undefined
  });

  assert.deepEqual(
    parseQrPayload('{"batchId":"lot-gdl-819","tempC":8.1,"checkpoint":"Gate 4"}'),
    {
      batchId: 'LOT-GDL-819',
      temperatureC: 8.1,
      checkpoint: 'Gate 4',
      notes: undefined
    }
  );

  assert.deepEqual(parseQrPayload('https://ops.example.com/scan?lot=lot-pue-115&temp=3.2'), {
    batchId: 'LOT-PUE-115',
    temperatureC: 3.2,
    checkpoint: undefined,
    notes: undefined
  });

  assert.deepEqual(
    parseQrPayload('https://webtrigger.atlassian-dev.net/x1/abc?lot=LOT-MX-402&temp=8.6&cp=Mobile-QR-Scan'),
    {
      batchId: 'LOT-MX-402',
      temperatureC: 8.6,
      checkpoint: 'Mobile-QR-Scan',
      notes: undefined
    }
  );

  assert.deepEqual(parseQrPayload(' lot-med-307 '), {
    batchId: 'LOT-MED-307'
  });
});

test('evaluateBatchRisk scores seed batches into expected operational tiers', () => {
  const seeds = buildSeedBatches(Date.parse('2026-12-06T00:00:00Z'));
  const byId = Object.fromEntries(seeds.map((b) => [b.id, evaluateBatchRisk(b)]));

  assert.equal(byId['LOT-PUE-115'].riskLevel, 'NOMINAL');
  assert.equal(byId['LOT-PUE-115'].recommendedAction, 'APPROVE_RELEASE');

  assert.equal(byId['LOT-MX-402'].riskLevel, 'WARNING');
  assert.equal(byId['LOT-MX-402'].recommendedAction, 'EXPEDITE_ROUTING');
  assert.equal(byId['LOT-MX-402'].excursionMinutes, 30);
  assert.equal(byId['LOT-MX-402'].windowToCriticalMinutes, 15);
  assert.equal(byId['LOT-MX-402'].roi.cargoValueUsd, 6400);
  assert.equal(byId['LOT-MX-402'].roi.slaPenaltyUsd, 1600);
  assert.equal(buildSmartLinkUrl('lot-mx-402'), 'https://coldchain-command.app/lot/LOT-MX-402');

  assert.equal(byId['LOT-GDL-819'].riskLevel, 'CRITICAL');
  assert.equal(byId['LOT-GDL-819'].recommendedAction, 'QUARANTINE_REPLACE');

  assert.equal(byId['LOT-MED-307'].riskLevel, 'WARNING');
});

test('evaluateBatchRisk escalates warning batch to CRITICAL upon spike scan', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  const dairy = buildSeedBatches(now).find((b) => b.id === 'LOT-MX-402');
  dairy.telemetry.push({
    timestamp: new Date(now).toISOString(),
    temperatureC: 8.4,
    checkpoint: 'CDMX Dock-A',
    notes: 'Spoilage ceiling spike'
  });

  const risk = evaluateBatchRisk(dairy);
  assert.equal(risk.riskLevel, 'CRITICAL');
  assert.equal(risk.recommendedAction, 'QUARANTINE_REPLACE');
  assert.ok(risk.degreeMinutes > 0);
  assert.ok(risk.remainingShelfLifeHours < 72);
});
