import { evaluateBatchRisk, parseQrPayload } from './services/coldchainDomain.js';
import {
  appendAudit,
  findMentionedBatchId,
  getBatch,
  getPolicyOverrides,
  linkJiraIssueToBatch,
  recordTelemetryReading,
  verifyWebhookToken
} from './services/storageService.js';
import { addJiraComment, executeJiraContingency } from './services/atlassianSync.js';

/**
 * Forge WebTrigger (v2): Authenticated mobile QR scan & IoT thermal webhook intake.
 * Supports GET (?token=...&lot=LOT-MX-402&temp=8.5&cp=Dock-B) and POST JSON payloads.
 */
export async function handleQrIntakeWebhook(request) {
  try {
    const query = request?.queryParameters || {};
    const headers = request?.headers || {};
    let bodyObj = {};
    if (request?.body) {
      try {
        bodyObj = JSON.parse(request.body);
      } catch {
        // Ignore non-JSON body on GET
      }
    }

    const token =
      bodyObj.token ||
      query.token?.[0] ||
      headers['x-coldchain-token']?.[0] ||
      headers['X-ColdChain-Token']?.[0] ||
      '';

    const rawLot =
      bodyObj.batchId ||
      bodyObj.lot ||
      query.lot?.[0] ||
      query.batchId?.[0] ||
      '';
    const parsed = parseQrPayload(rawLot);
    const batchId = parsed.batchId;

    const authorized = await verifyWebhookToken(token, batchId);
    if (!authorized) {
      return { outputKey: 'unauthorized' };
    }

    if (!batchId) {
      return { outputKey: 'bad-request' };
    }

    const tempRaw =
      bodyObj.temperatureC ??
      bodyObj.tempC ??
      bodyObj.temp ??
      query.temp?.[0] ??
      query.tempC?.[0] ??
      parsed.temperatureC;

    const checkpoint =
      bodyObj.checkpoint ||
      query.cp?.[0] ||
      query.checkpoint?.[0] ||
      parsed.checkpoint ||
      'Mobile / IoT QR Webhook';

    const notes =
      bodyObj.notes ||
      query.notes?.[0] ||
      parsed.notes ||
      'Ingested via ColdChain Forge WebTrigger';

    let batch;

    if (tempRaw !== undefined && tempRaw !== '' && Number.isFinite(Number(tempRaw))) {
      batch = await recordTelemetryReading({
        batchId,
        temperatureC: Number(tempRaw),
        checkpoint,
        notes,
        actor: 'QR / IoT Webhook'
      });

      if (batch.risk?.riskLevel === 'CRITICAL' && batch.disposition !== 'QUARANTINED_REPLACED') {
        await executeJiraContingency({
          batch,
          actionType: 'QUARANTINE_REPLACE',
          summaryNote: `Auto-dispatched by Forge QR/IoT WebTrigger from ${checkpoint} at ${Number(tempRaw).toFixed(1)}C.`,
          useAppAuth: true
        });
      }
    } else {
      batch = await getBatch(batchId);
      if (!batch) {
        return { outputKey: 'bad-request' };
      }
    }

    return { outputKey: 'ok' };
  } catch (err) {
    console.error('QR intake webtrigger error:', err);
    return { outputKey: 'bad-request' };
  }
}

/**
 * Forge Event Trigger (avi:jira:created:issue):
 * Automatically links external Jira tickets referencing a ColdChain LOT ID and posts HACCP triage context.
 */
export async function handleJiraIssueCreated(event) {
  const issue = event?.issue;
  const issueKey = issue?.key;
  if (!issueKey) return;

  const summary = String(issue.fields?.summary || '');
  const labels = Array.isArray(issue.fields?.labels) ? issue.fields.labels : [];
  if (labels.includes('coldchain-command') || /^\[COLDCHAIN\b/i.test(summary)) {
    return;
  }

  const descriptionText = JSON.stringify(issue.fields?.description || '');
  const combined = `${summary} ${descriptionText}`;

  const match = combined.match(
    /coldchain:\/\/lot\/([A-Z0-9_-]+)|coldchain-command\.app\/lot\/([A-Z0-9_-]+)|\b(LOT-[A-Z0-9_-]+)\b/i
  );
  const rawId = match?.[1] || match?.[2] || match?.[3];
  const parsedBatchId = rawId ? parseQrPayload(rawId).batchId : await findMentionedBatchId(combined);
  if (!parsedBatchId) return;

  const batch = await getBatch(parsedBatchId);
  if (!batch) return;
  if (Array.isArray(batch.linkedIssues) && batch.linkedIssues.includes(issueKey)) {
    return;
  }

  const policyOverrides = await getPolicyOverrides();
  const risk = batch.risk || evaluateBatchRisk(batch, policyOverrides);
  await linkJiraIssueToBatch(batch.id, issueKey);
  await appendAudit({
    type: 'AUTO_TRIAGE_TRIGGER',
    batchId: batch.id,
    actor: 'Forge Issue Trigger',
    message: `Auto-linked Jira ${issueKey} and posted HACCP risk triage (${risk.riskLevel}).`
  });

  const commentText =
    `ColdChain Auto-Triage linked batch ${batch.id} (${batch.productName}) | ` +
    `Risk: ${risk.riskLevel} (${risk.riskScore}/100) | ` +
    `Live Temp: ${risk.currentTempC?.toFixed(1)}C (Band ${risk.minTempC}C..${risk.maxTempC}C) | ` +
    `Excursion: ${risk.excursionMinutes} min (${risk.degreeMinutes} degree-min) | ` +
    `Shelf Life Remaining: ${risk.remainingShelfLifeHours}h | ` +
    `Recommended Action: ${risk.recommendedAction}`;

  await addJiraComment({ issueKey, text: commentText, useAppAuth: true });
}
