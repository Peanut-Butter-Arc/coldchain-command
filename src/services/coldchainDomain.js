/**
 * Pure domain rules for cold-chain HACCP risk evaluation, ROI / spoilage window math,
 * QR payload parsing, and baseline operational batch scenarios.
 */

export const CATEGORY_SPECS = {
  DAIRY_FRESH: {
    code: 'DAIRY_FRESH',
    label: 'Fresh Dairy & Creamery',
    minTempC: 0.0,
    maxTempC: 4.0,
    criticalTempC: 7.5,
    maxExcursionMinutes: 45,
    baseShelfLifeHours: 72,
    protocolTag: 'HACCP-DAIRY-01'
  },
  PROTEIN_CHILLED: {
    code: 'PROTEIN_CHILLED',
    label: 'Chilled Protein & Poultry',
    minTempC: -1.5,
    maxTempC: 3.0,
    criticalTempC: 6.0,
    maxExcursionMinutes: 30,
    baseShelfLifeHours: 48,
    protocolTag: 'HACCP-PROTEIN-02'
  },
  PRODUCE_CRISPY: {
    code: 'PRODUCE_CRISPY',
    label: 'Fresh Produce & Greens',
    minTempC: 1.0,
    maxTempC: 6.0,
    criticalTempC: 10.0,
    maxExcursionMinutes: 90,
    baseShelfLifeHours: 96,
    protocolTag: 'HACCP-PRODUCE-03'
  },
  COLD_PHARMA: {
    code: 'COLD_PHARMA',
    label: 'Biologics & Cold Pharma (2-8C)',
    minTempC: 2.0,
    maxTempC: 8.0,
    criticalTempC: 10.5,
    maxExcursionMinutes: 20,
    baseShelfLifeHours: 36,
    protocolTag: 'GDP-PHARMA-04'
  }
};

export function getCategorySpec(categoryCode, policyOverrides = null) {
  const base = CATEGORY_SPECS[categoryCode] || CATEGORY_SPECS.DAIRY_FRESH;
  const override = policyOverrides?.categories?.[base.code];
  if (!override) {
    return { ...base, policySource: 'built-in-defaults', policyPageTitle: null };
  }
  return {
    ...base,
    minTempC: Number.isFinite(override.minTempC) ? override.minTempC : base.minTempC,
    maxTempC: Number.isFinite(override.maxTempC) ? override.maxTempC : base.maxTempC,
    criticalTempC: Number.isFinite(override.criticalTempC) ? override.criticalTempC : base.criticalTempC,
    maxExcursionMinutes:
      Number.isFinite(override.maxExcursionMinutes) && override.maxExcursionMinutes > 0
        ? override.maxExcursionMinutes
        : base.maxExcursionMinutes,
    policySource: 'confluence-live',
    policyPageTitle: override.sourceTitle || policyOverrides?.sourceTitle || null
  };
}

/**
 * Strips HTML/XHTML tags (including style/script blocks) and decodes common entities into clean plain text.
 */
export function stripHtmlAndDecode(html) {
  const withoutBlocks = String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(?:p|div|tr|li|h[1-6]|td|th|ul|ol|table)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

  const namedEntities = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&rsquo;': "'",
    '&lsquo;': "'",
    '&ldquo;': '"',
    '&rdquo;': '"',
    '&ndash;': '-',
    '&mdash;': '-',
    '&deg;': '°'
  };

  return withoutBlocks
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos|rsquo|lsquo|ldquo|rdquo|ndash|mdash|deg|#39);/gi, (m) => namedEntities[m.toLowerCase()] || ' ')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses live HACCP threshold tables and supplier SLA rules from Confluence pages (storage HTML / plain text).
 * Enables operators to adjust thermal limits directly in Confluence and see ColdChain recalculate immediately.
 */
export function parseConfluenceHaccpOverrides(pages = []) {
  const categories = {};
  const priorityHubs = new Set();
  const supplierSlaRates = {};
  let slaPenaltyRate = null;
  let sourceTitle = null;
  let slaSourceTitle = null;

  const categoryMatchers = [
    { code: 'DAIRY_FRESH', pattern: /HACCP-DAIRY-01|Fresh Dairy/i },
    { code: 'PROTEIN_CHILLED', pattern: /HACCP-PROTEIN-02|Chilled Protein/i },
    { code: 'PRODUCE_CRISPY', pattern: /HACCP-PRODUCE-03|Fresh Produce/i },
    { code: 'COLD_PHARMA', pattern: /GDP-PHARMA-04|Cold Biologics|Cold Pharma/i }
  ];

  for (const page of pages) {
    const title = String(page?.title || '');
    const rawHtml = String(page?.storageHtml || page?.bodyHtml || page?.excerpt || '');
    if (!rawHtml) continue;

    // Extract table rows from Confluence storage XHTML
    const rowMatches = [...rawHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    for (const rowMatch of rowMatches) {
      const cells = [...rowMatch[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
        stripHtmlAndDecode(c[1])
      );
      if (cells.length < 4) continue;

      const labelCell = cells[0];
      const matchedCat = categoryMatchers.find((m) => m.pattern.test(labelCell));
      if (!matchedCat) continue;

      const bandMatch = cells[1].match(/(-?\d+(?:\.\d+)?)\s*(?:°?\s*C)?\s*(?:-|–|to)\s*(-?\d+(?:\.\d+)?)\s*(?:°?\s*C)?/i);
      const critMatch = cells[2].match(/(-?\d+(?:\.\d+)?)/);
      const excMatch = cells[3].match(/(\d+)/);

      const entry = { sourceTitle: title || 'Confluence HACCP Policy' };
      if (bandMatch) {
        const low = Number(bandMatch[1]);
        const high = Number(bandMatch[2]);
        if (Number.isFinite(low) && Number.isFinite(high) && low < high) {
          entry.minTempC = low;
          entry.maxTempC = high;
        }
      }
      if (critMatch && Number.isFinite(Number(critMatch[1]))) {
        entry.criticalTempC = Number(critMatch[1]);
      }
      if (excMatch && Number.isFinite(Number(excMatch[1])) && Number(excMatch[1]) > 0) {
        entry.maxExcursionMinutes = Number(excMatch[1]);
      }

      if (
        entry.minTempC !== undefined ||
        entry.criticalTempC !== undefined ||
        entry.maxExcursionMinutes !== undefined
      ) {
        categories[matchedCat.code] = entry;
        sourceTitle = sourceTitle || title;
      }
    }

    // Parse optional SLA penalty percentages (per-supplier and global) & priority hubs from SLA Confluence pages
    const plain = stripHtmlAndDecode(rawHtml);
    if (/\b(?:sla|supplier|replacement|priority)\b/i.test(`${title} ${plain}`)) {
      const blockMatches = [...rawHtml.matchAll(/<(?:li|p|tr)[^>]*>([\s\S]*?)<\/(?:li|p|tr)>/gi)];
      const segments = blockMatches.length > 0 ? blockMatches.map((m) => stripHtmlAndDecode(m[1])) : [plain];

      for (const seg of segments) {
        const penaltyMatch = seg.match(/(\d{1,2})\s*%\s*(?:sla\s*)?(?:penalty|credit|claim)/i);
        if (penaltyMatch) {
          const pct = Number(penaltyMatch[1]);
          if (pct >= 5 && pct <= 100) {
            const rate = pct / 100;
            const supplierPrefix = seg.split(':')[0]?.trim();
            if (supplierPrefix && supplierPrefix.length >= 3 && supplierPrefix.length <= 60 && !/\d{1,2}\s*%/.test(supplierPrefix)) {
              supplierSlaRates[supplierPrefix.toLowerCase()] = rate;
            }
            if (slaPenaltyRate === null) {
              slaPenaltyRate = rate;
            }
            slaSourceTitle = slaSourceTitle || title;
          }
        }
      }

      const hubMatches =
        plain.match(/\b(?:Kitchen|Clinic|Hub|Branch|Dock|Warehouse|Store|Lab|Depot|Monterrey|San-Pedro)-[A-Za-z0-9-]+\b/g) || [];
      for (const h of hubMatches) {
        priorityHubs.add(h);
      }
      if (!slaSourceTitle && hubMatches.length > 0) {
        slaSourceTitle = title;
      }
    }
  }

  return {
    categories,
    slaPenaltyRate,
    supplierSlaRates,
    priorityHubs: [...priorityHubs],
    sourceTitle,
    slaSourceTitle,
    syncedAt: new Date().toISOString()
  };
}

export function buildSmartLinkUrl(batchId) {
  return `https://coldchain-command.app/lot/${normalizeBatchId(batchId)}`;
}

/**
 * Parses QR payloads in coldchain:// URI, HTTPS URL, JSON, or bare batch ID formats.
 */
export function parseQrPayload(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') {
    return { batchId: '' };
  }
  const trimmed = rawInput.trim();

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        batchId: normalizeBatchId(parsed.batchId || parsed.lot || parsed.id || ''),
        temperatureC: toOptionalNumber(parsed.temperatureC ?? parsed.tempC ?? parsed.temp),
        checkpoint: toOptionalString(parsed.checkpoint ?? parsed.cp),
        notes: toOptionalString(parsed.notes)
      };
    } catch {
      // Fall through to string parsing
    }
  }

  if (trimmed.toLowerCase().startsWith('coldchain://')) {
    const cleaned = trimmed.replace(/^coldchain:\/\/(lot|batch)\//i, '');
    const [idPart, queryPart] = cleaned.split('?');
    const params = new URLSearchParams(queryPart || '');
    return {
      batchId: normalizeBatchId(idPart),
      temperatureC: toOptionalNumber(params.get('temp') ?? params.get('tempC')),
      checkpoint: toOptionalString(params.get('cp') ?? params.get('checkpoint')),
      notes: toOptionalString(params.get('notes'))
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const batchFromParam = url.searchParams.get('lot') || url.searchParams.get('batchId') || '';
      const lastSegment = url.pathname.split('/').filter(Boolean).pop() || '';
      return {
        batchId: normalizeBatchId(batchFromParam || lastSegment),
        temperatureC: toOptionalNumber(url.searchParams.get('temp') ?? url.searchParams.get('tempC')),
        checkpoint: toOptionalString(url.searchParams.get('cp') ?? url.searchParams.get('checkpoint')),
        notes: toOptionalString(url.searchParams.get('notes'))
      };
    } catch {
      // Fall through
    }
  }

  return { batchId: normalizeBatchId(trimmed) };
}

export function normalizeBatchId(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 128);
}

function toOptionalNumber(val) {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

function toOptionalString(val) {
  if (val === undefined || val === null) return undefined;
  const s = String(val).trim();
  return s.length > 0 ? s : undefined;
}

function isOutOfBand(temp, spec) {
  return temp > spec.maxTempC || temp < spec.minTempC;
}

function resolveSlaPenaltyRate(batch, policyOverrides) {
  const supplierName = String(batch?.supplier || '').trim().toLowerCase();
  const bySupplier = policyOverrides?.supplierSlaRates || {};
  if (supplierName) {
    for (const [key, rate] of Object.entries(bySupplier)) {
      if ((supplierName.includes(key) || key.includes(supplierName)) && Number.isFinite(rate) && rate >= 0.05 && rate <= 1) {
        return rate;
      }
    }
  }
  if (
    Number.isFinite(policyOverrides?.slaPenaltyRate) &&
    policyOverrides.slaPenaltyRate >= 0.05 &&
    policyOverrides.slaPenaltyRate <= 1
  ) {
    return policyOverrides.slaPenaltyRate;
  }
  return 0.25;
}

/**
 * Evaluates cumulative thermal excursion (exact consecutive interval duration & degree-minutes),
 * remaining shelf life, spoilage window margin, financial ROI, and recommended disposition.
 */
export function evaluateBatchRisk(batch, policyOverrides = null) {
  const spec = getCategorySpec(batch?.category, policyOverrides);
  const cargoValueUsd = Number(batch?.valueUsd) || 0;
  const penaltyRate = resolveSlaPenaltyRate(batch, policyOverrides);
  const slaPenaltyUsd = Math.round(cargoValueUsd * penaltyRate);

  const readings = Array.isArray(batch?.telemetry)
    ? [...batch.telemetry]
        .filter((r) => Number.isFinite(Number(r?.temperatureC)))
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    : [];

  if (readings.length === 0) {
    return {
      batchId: batch?.id || 'UNKNOWN',
      protocolTag: spec.protocolTag,
      categoryLabel: spec.label,
      policySource: spec.policySource,
      policyPageTitle: spec.policyPageTitle,
      minTempC: spec.minTempC,
      maxTempC: spec.maxTempC,
      criticalTempC: spec.criticalTempC,
      maxExcursionMinutes: spec.maxExcursionMinutes,
      currentTempC: null,
      peakTempC: null,
      minObservedTempC: null,
      excursionMinutes: 0,
      degreeMinutes: 0,
      remainingShelfLifeHours: spec.baseShelfLifeHours,
      windowToCriticalMinutes: spec.maxExcursionMinutes,
      excursionBudgetUsedPct: 0,
      riskScore: 0,
      riskLevel: 'NOMINAL',
      recommendedAction: 'APPROVE_RELEASE',
      roi: {
        cargoValueUsd,
        slaPenaltyUsd,
        estimatedSavedUsd: cargoValueUsd,
        netRiskExposureUsd: 0
      },
      headline: 'No telemetry samples recorded yet.',
      reasons: ['Awaiting first QR checkpoint reading.']
    };
  }

  let peakTempC = -Infinity;
  let minObservedTempC = Infinity;
  let excursionMinutes = 0;
  let degreeMinutes = 0;

  for (let i = 0; i < readings.length; i++) {
    const temp = Number(readings[i].temperatureC);

    if (temp > peakTempC) peakTempC = temp;
    if (temp < minObservedTempC) minObservedTempC = temp;

    if (!isOutOfBand(temp, spec)) continue;

    const prevOut = i > 0 && isOutOfBand(Number(readings[i - 1].temperatureC), spec);
    const nextOut = i < readings.length - 1 && isOutOfBand(Number(readings[i + 1].temperatureC), spec);

    let intervalMinutes = 0;
    if (prevOut) {
      const prevMs = new Date(readings[i - 1].timestamp).getTime();
      const currMs = new Date(readings[i].timestamp).getTime();
      const diffMs = currMs - prevMs;
      if (!Number.isFinite(diffMs) || diffMs < 0) {
        intervalMinutes = 15;
      } else {
        const rawDelta = Math.round(diffMs / 60000);
        intervalMinutes = rawDelta <= 0 ? 1 : Math.min(60, rawDelta);
      }
    } else if (!nextOut) {
      // Isolated single-reading excursion episode carries a 10-minute alert footprint.
      intervalMinutes = 10;
    }

    const deviation = temp > spec.maxTempC ? temp - spec.maxTempC : spec.minTempC - temp;
    excursionMinutes += intervalMinutes;
    degreeMinutes += deviation * intervalMinutes;
  }

  const latest = readings[readings.length - 1];
  const currentTempC = Number(latest.temperatureC);
  const roundedDegreeMinutes = Math.round(degreeMinutes * 10) / 10;

  const degradationHours = Math.round((degreeMinutes / 15) * 4.5 * 10) / 10;
  const remainingShelfLifeHours = Math.max(
    0,
    Math.round((spec.baseShelfLifeHours - degradationHours) * 10) / 10
  );

  const windowToCriticalMinutes = Math.max(0, spec.maxExcursionMinutes - excursionMinutes);
  const excursionBudgetUsedPct = Math.min(
    100,
    Math.round((excursionMinutes / spec.maxExcursionMinutes) * 100)
  );

  const reasons = [];
  let riskLevel = 'NOMINAL';
  let recommendedAction = 'APPROVE_RELEASE';
  let riskScore = Math.min(
    100,
    Math.round((excursionMinutes / spec.maxExcursionMinutes) * 55 + (degreeMinutes / 120) * 45)
  );

  const hardSpike = peakTempC >= spec.criticalTempC;
  const durationBreach = excursionMinutes >= spec.maxExcursionMinutes;
  const activeWarning = isOutOfBand(currentTempC, spec) || excursionMinutes > 0;

  if (hardSpike || durationBreach || riskScore >= 75) {
    riskLevel = 'CRITICAL';
    recommendedAction = 'QUARANTINE_REPLACE';
    riskScore = Math.max(riskScore, 84);
    if (hardSpike) {
      reasons.push(`Peak temperature ${peakTempC.toFixed(1)}C breached critical ceiling (${spec.criticalTempC.toFixed(1)}C).`);
    }
    if (durationBreach) {
      reasons.push(`Cumulative excursion ${excursionMinutes} min met/exceeded HACCP limit (${spec.maxExcursionMinutes} min).`);
    }
    reasons.push(`Protocol ${spec.protocolTag} mandates immediate quarantine and supplier SLA replacement claim ($${slaPenaltyUsd.toLocaleString()} penalty recovery).`);
  } else if (activeWarning || riskScore >= 30) {
    riskLevel = 'WARNING';
    recommendedAction = 'EXPEDITE_ROUTING';
    riskScore = Math.max(riskScore, 42);
    if (currentTempC > spec.maxTempC) {
      reasons.push(`Live temp ${currentTempC.toFixed(1)}C is ${(currentTempC - spec.maxTempC).toFixed(1)}C above max band (${spec.maxTempC.toFixed(1)}C).`);
    }
    reasons.push(`Verified ${excursionMinutes} min excursion (${roundedDegreeMinutes} degree-min); ${windowToCriticalMinutes} min thermal margin remaining.`);
    reasons.push(`Expedite cold transfer immediately to save $${cargoValueUsd.toLocaleString()} cargo and avoid $${slaPenaltyUsd.toLocaleString()} SLA breach.`);
  } else {
    reasons.push(`All ${readings.length} scans stayed within ${spec.minTempC.toFixed(1)}C to ${spec.maxTempC.toFixed(1)}C.`);
    reasons.push(`Estimated remaining shelf life: ${remainingShelfLifeHours}h; 100% cargo value ($${cargoValueUsd.toLocaleString()}) intact.`);
  }

  const estimatedSavedUsd =
    riskLevel === 'CRITICAL'
      ? Math.round(cargoValueUsd * 0.85 + slaPenaltyUsd)
      : cargoValueUsd + (riskLevel === 'WARNING' ? slaPenaltyUsd : 0);

  const netRiskExposureUsd =
    riskLevel === 'CRITICAL' ? cargoValueUsd + slaPenaltyUsd : riskLevel === 'WARNING' ? Math.round(cargoValueUsd * 0.45) : 0;

  const headline =
    riskLevel === 'CRITICAL'
      ? `CRITICAL BREACH: ${peakTempC.toFixed(1)}C peak (${excursionMinutes}m excursion) -> Quarantine & Replace`
      : riskLevel === 'WARNING'
        ? `THERMAL WARNING: ${currentTempC.toFixed(1)}C live (${excursionMinutes}m excursion, ${windowToCriticalMinutes}m left) -> Expedite`
        : `NOMINAL: ${currentTempC.toFixed(1)}C within ${spec.protocolTag} band -> Cleared for Delivery`;

  return {
    batchId: batch.id,
    protocolTag: spec.protocolTag,
    categoryLabel: spec.label,
    policySource: spec.policySource,
    policyPageTitle: spec.policyPageTitle,
    minTempC: spec.minTempC,
    maxTempC: spec.maxTempC,
    criticalTempC: spec.criticalTempC,
    maxExcursionMinutes: spec.maxExcursionMinutes,
    currentTempC,
    peakTempC: Number.isFinite(peakTempC) ? peakTempC : null,
    minObservedTempC: Number.isFinite(minObservedTempC) ? minObservedTempC : null,
    excursionMinutes,
    degreeMinutes: roundedDegreeMinutes,
    remainingShelfLifeHours,
    windowToCriticalMinutes,
    excursionBudgetUsedPct,
    riskScore,
    riskLevel,
    recommendedAction,
    roi: {
      cargoValueUsd,
      slaPenaltyUsd,
      estimatedSavedUsd,
      netRiskExposureUsd
    },
    headline,
    reasons
  };
}

/**
 * Generates realistic multi-batch operational data across dairy, protein, produce, and biologics.
 */
export function buildSeedBatches(nowMs = Date.now()) {
  const minsAgo = (m) => new Date(nowMs - m * 60000).toISOString();

  return [
    {
      id: 'LOT-MX-402',
      qrUri: 'coldchain://lot/LOT-MX-402',
      smartLinkUrl: buildSmartLinkUrl('LOT-MX-402'),
      productName: 'Artisan Dairy & Creamery Mix (1,200 kg)',
      category: 'DAIRY_FRESH',
      supplier: 'Lacteos Bajio Express',
      route: 'Queretaro Hub -> CDMX Central Kitchens (Roma / Polanco)',
      destinationHubs: ['Kitchen-Roma-01', 'Kitchen-Polanco-04', 'Kitchen-Condesa-02'],
      vehicleId: 'REEFER-TRUCK-14',
      etaMinutes: 28,
      valueUsd: 6400,
      disposition: 'MONITORING',
      linkedIssues: [],
      telemetry: [
        { timestamp: minsAgo(90), temperatureC: 2.3, checkpoint: 'Queretaro Cold Dock', notes: 'Pre-cooled trailer verified' },
        { timestamp: minsAgo(75), temperatureC: 2.8, checkpoint: 'Highway Gate KM-42', notes: 'Nominal reefer cycle' },
        { timestamp: minsAgo(60), temperatureC: 3.4, checkpoint: 'San Juan Checkpoint', notes: 'Ambient 31C outside' },
        { timestamp: minsAgo(45), temperatureC: 4.5, checkpoint: 'Tula Junction', notes: 'Initial seal draft detected (+0.5C)' },
        { timestamp: minsAgo(30), temperatureC: 5.4, checkpoint: 'Toll-Booth Tepotzotlan', notes: 'Door seal check confirmed warm draft' },
        { timestamp: minsAgo(15), temperatureC: 6.4, checkpoint: 'CDMX North Entry', notes: 'Awaiting fast-track dock bay assignment' }
      ]
    },
    {
      id: 'LOT-GDL-819',
      qrUri: 'coldchain://lot/LOT-GDL-819',
      smartLinkUrl: buildSmartLinkUrl('LOT-GDL-819'),
      productName: 'Prime Beef & Poultry Cuts (850 kg)',
      category: 'PROTEIN_CHILLED',
      supplier: 'Carnicos Occidente ColdLink',
      route: 'Guadalajara Plant -> Monterrey Central Hub',
      destinationHubs: ['Monterrey-Hub-A', 'San-Pedro-Branch-03'],
      vehicleId: 'REEFER-TRUCK-07',
      etaMinutes: 45,
      valueUsd: 11200,
      disposition: 'ACTION_REQUIRED',
      linkedIssues: [],
      telemetry: [
        { timestamp: minsAgo(90), temperatureC: 1.4, checkpoint: 'GDL Packing Bay 3', notes: 'Sealed at 1.4C' },
        { timestamp: minsAgo(75), temperatureC: 1.9, checkpoint: 'Lagos de Moreno', notes: 'Nominal' },
        { timestamp: minsAgo(60), temperatureC: 4.1, checkpoint: 'Aguascalientes Relay', notes: 'Compressor voltage drop alert' },
        { timestamp: minsAgo(45), temperatureC: 6.3, checkpoint: 'Zacatecas Corridor', notes: 'Backup evaporator engaged' },
        { timestamp: minsAgo(30), temperatureC: 8.2, checkpoint: 'Saltillo Transfer', notes: 'Peak excursion above 6.0C protein ceiling' },
        { timestamp: minsAgo(15), temperatureC: 7.4, checkpoint: 'Monterrey West Gate', notes: 'Requires quarantine inspection & backup lot' }
      ]
    },
    {
      id: 'LOT-PUE-115',
      qrUri: 'coldchain://lot/LOT-PUE-115',
      smartLinkUrl: buildSmartLinkUrl('LOT-PUE-115'),
      productName: 'Hydroponic Greens & Avocado Pulp (940 kg)',
      category: 'PRODUCE_CRISPY',
      supplier: 'AgroVerde Cold Transport',
      route: 'Puebla Packing House -> CDMX Dock B',
      destinationHubs: ['CDMX-Dock-B', 'Santa-Fe-Hub-05'],
      vehicleId: 'REEFER-VAN-22',
      etaMinutes: 12,
      valueUsd: 3800,
      disposition: 'CLEARED',
      linkedIssues: [],
      telemetry: [
        { timestamp: minsAgo(75), temperatureC: 3.1, checkpoint: 'Puebla Hydro Farm', notes: 'Vacuum hydro-cooled' },
        { timestamp: minsAgo(60), temperatureC: 3.3, checkpoint: 'Rio Frio Pass', notes: 'Steady band' },
        { timestamp: minsAgo(45), temperatureC: 3.5, checkpoint: 'Chalco Checkpoint', notes: 'Nominal' },
        { timestamp: minsAgo(30), temperatureC: 3.4, checkpoint: 'Iztapalapa Inbound', notes: 'On-time arrival window' },
        { timestamp: minsAgo(15), temperatureC: 3.2, checkpoint: 'CDMX Dock B Apron', notes: 'QR verified at receiving bay' }
      ]
    },
    {
      id: 'LOT-MED-307',
      qrUri: 'coldchain://lot/LOT-MED-307',
      smartLinkUrl: buildSmartLinkUrl('LOT-MED-307'),
      productName: 'Temperature-Sensitive Biologics Kit (240 units)',
      category: 'COLD_PHARMA',
      supplier: 'BioShield Cold Logistics',
      route: 'Toluca Lab -> Regional Clinic Network',
      destinationHubs: ['Clinic-South-01', 'Clinic-East-02'],
      vehicleId: 'CRYO-COURIER-03',
      etaMinutes: 19,
      valueUsd: 18500,
      disposition: 'MONITORING',
      linkedIssues: [],
      telemetry: [
        { timestamp: minsAgo(60), temperatureC: 4.5, checkpoint: 'Toluca Cleanroom Vault', notes: 'PCM gel packs validated' },
        { timestamp: minsAgo(45), temperatureC: 5.1, checkpoint: 'Airport Tarmac Transfer', notes: 'Direct sun delay 8 min' },
        { timestamp: minsAgo(30), temperatureC: 7.8, checkpoint: 'Courier Sorting Cage', notes: 'Approaching 8.0C upper GDP boundary' },
        { timestamp: minsAgo(15), temperatureC: 8.6, checkpoint: 'Metro Hub Staging', notes: 'Priority immediate cold-vault transfer needed' }
      ]
    }
  ];
}
