import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSeedBatches,
  buildSmartLinkUrl,
  evaluateBatchRisk,
  parseConfluenceHaccpOverrides,
  parseQrPayload,
  stripHtmlAndDecode
} from '../src/services/coldchainDomain.js';
import { correlateItemsWithBatch, extractBatchSignals } from '../src/services/teamworkGraph.js';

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

test('parseConfluenceHaccpOverrides extracts live thresholds and SLA rules that recalculate risk', () => {
  const overrides = parseConfluenceHaccpOverrides([
    {
      title: 'ColdChain HACCP Protocol (HACCP-01)',
      storageHtml: `
        <table>
          <tr><th>Category</th><th>Safe Band</th><th>Critical Ceiling</th><th>Max Excursion</th><th>Mandatory Action</th></tr>
          <tr><td>Fresh Dairy (HACCP-DAIRY-01)</td><td>0.0C - 3.5C</td><td>6.2C</td><td>25 min</td><td>Quarantine immediately</td></tr>
        </table>
      `
    },
    {
      title: 'Supplier Cold-Chain SLA Matrix',
      storageHtml: `
        <ul>
          <li>Lacteos Bajio Express: 40% SLA penalty recovery if excursion breached.</li>
          <li>Always protect Kitchen-Roma-01 and Kitchen-Polanco-04 first.</li>
        </ul>
      `
    }
  ]);

  assert.equal(overrides.categories.DAIRY_FRESH.maxTempC, 3.5);
  assert.equal(overrides.categories.DAIRY_FRESH.criticalTempC, 6.2);
  assert.equal(overrides.categories.DAIRY_FRESH.maxExcursionMinutes, 25);
  assert.equal(overrides.slaPenaltyRate, 0.4);
  assert.deepEqual(overrides.priorityHubs, ['Kitchen-Roma-01', 'Kitchen-Polanco-04']);

  const now = Date.parse('2026-12-06T00:00:00Z');
  const dairy = buildSeedBatches(now).find((b) => b.id === 'LOT-MX-402');
  const liveRisk = evaluateBatchRisk(dairy, overrides);

  assert.equal(liveRisk.policySource, 'confluence-live');
  assert.equal(liveRisk.riskLevel, 'CRITICAL');
  assert.equal(liveRisk.recommendedAction, 'QUARANTINE_REPLACE');
  assert.equal(liveRisk.roi.slaPenaltyUsd, Math.round(6400 * 0.4));
});

test('correlateItemsWithBatch ranks Teamwork Graph items linked to active lot first', () => {
  const batch = {
    id: 'LOT-MX-402',
    supplier: 'Lacteos Bajio Express',
    productName: 'Artisan Dairy & Creamery Mix',
    category: 'DAIRY_FRESH',
    destinationHubs: ['Kitchen-Roma-01', 'Kitchen-Polanco-04'],
    linkedIssues: ['CLSD-6']
  };

  const signals = extractBatchSignals(batch);
  assert.ok(signals.includes('LOT-MX-402'));
  assert.ok(signals.includes('Kitchen-Roma-01'));

  const correlated = correlateItemsWithBatch(
    [
      { id: '1', key: 'OPS-1', summary: 'General office Wi-Fi maintenance', status: 'Open' },
      { id: '2', key: 'OPS-9', summary: 'Kitchen-Roma-01 peak dinner prep safeguard', status: 'In Progress' },
      { id: '3', key: 'CLSD-6', summary: 'ColdChain dispatch ticket', status: 'To Do' }
    ],
    batch
  );

  assert.equal(correlated[0].relevance, 'direct');
  assert.ok(['OPS-9', 'CLSD-6'].includes(correlated[0].key));
  assert.equal(correlated[2].key, 'OPS-1');
  assert.equal(correlated[2].relevance, 'workspace');
});

test('stripHtmlAndDecode removes style blocks and decodes HTML entities cleanly', () => {
  const dirty =
    '<style>.links-menu { color: var(--ds-background-accent-blue-subtle, #579dff); }</style>' +
    '<p>You&rsquo;re viewing &ldquo;HACCP-01&rdquo; &mdash; 4.0&deg;C &amp; SLA</p>';
  assert.equal(stripHtmlAndDecode(dirty), 'You\'re viewing "HACCP-01" - 4.0°C & SLA');
});

test('evaluateBatchRisk handles non-consecutive spikes and sub-30s rapid consecutive scans accurately', () => {
  const base = Date.parse('2026-12-06T00:00:00Z');
  const iso = (sec) => new Date(base + sec * 1000).toISOString();

  // Two isolated spikes separated by an in-band reading must NOT collapse to 0 min
  const intermittent = evaluateBatchRisk({
    id: 'LOT-INT-1',
    category: 'DAIRY_FRESH',
    valueUsd: 5000,
    telemetry: [
      { timestamp: iso(0), temperatureC: 2.5 },
      { timestamp: iso(900), temperatureC: 6.5 },
      { timestamp: iso(1800), temperatureC: 3.0 },
      { timestamp: iso(2700), temperatureC: 6.5 }
    ]
  });
  assert.equal(intermittent.excursionMinutes, 20);
  assert.equal(intermittent.degreeMinutes, 50);
  assert.equal(intermittent.riskLevel, 'WARNING');

  // Two out-of-band scans 10 seconds apart should contribute 1 min, not 15 min fallback
  const rapid = evaluateBatchRisk({
    id: 'LOT-RAPID-1',
    category: 'DAIRY_FRESH',
    valueUsd: 5000,
    telemetry: [
      { timestamp: iso(0), temperatureC: 5.0 },
      { timestamp: iso(10), temperatureC: 5.2 }
    ]
  });
  assert.equal(rapid.excursionMinutes, 1);
});

test('parseConfluenceHaccpOverrides extracts supplier-specific SLA penalty rates', () => {
  const overrides = parseConfluenceHaccpOverrides([
    {
      title: 'Supplier Cold-Chain SLA Matrix',
      storageHtml: `
        <ul>
          <li><strong>Lacteos Bajio Express:</strong> 25% SLA penalty recovery when excursion exceeds 45 min.</li>
          <li><strong>BioShield Cold Logistics:</strong> 45% SLA penalty recovery on biologics excursions.</li>
        </ul>
      `
    }
  ]);

  const dairyRisk = evaluateBatchRisk(
    { id: 'L1', category: 'DAIRY_FRESH', supplier: 'Lacteos Bajio Express', valueUsd: 4000, telemetry: [] },
    overrides
  );
  const pharmaRisk = evaluateBatchRisk(
    { id: 'L2', category: 'COLD_PHARMA', supplier: 'BioShield Cold Logistics', valueUsd: 4000, telemetry: [] },
    overrides
  );

  assert.equal(dairyRisk.roi.slaPenaltyUsd, 1000);
  assert.equal(pharmaRisk.roi.slaPenaltyUsd, 1800);
});
