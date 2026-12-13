import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { route as realForgeRoute } from '../node_modules/@forge/api/out/safeUrl.js';

const store = new Map();
const apiRequests = [];
const mockState = {
  failConfluencePages: false,
  extraSpaces: [],
  failCreateSpaceIds: new Set()
};

function resetTestState() {
  store.clear();
  apiRequests.length = 0;
  mockState.failConfluencePages = false;
  mockState.extraSpaces = [];
  mockState.failCreateSpaceIds.clear();
}

await mock.module('@forge/kvs', {
  exports: {
    kvs: {
      async get(key) {
        return store.has(key) ? structuredClone(store.get(key)) : undefined;
      },
      async set(key, value) {
        store.set(key, structuredClone(value));
      },
      async delete(key) {
        store.delete(key);
      }
    }
  }
});

function createMockClient(authMode) {
  return {
    async requestJira(pathObj, init = {}) {
      const path = String(pathObj?.value ?? pathObj);
      const body = init.body ? JSON.parse(init.body) : null;
      apiRequests.push({ product: 'jira', authMode, path, method: init.method || 'GET', body });

      if (path.includes('/rest/api/3/myself')) {
        return { ok: true, status: 200, async json() { return { accountId: 'acc-1', displayName: 'QA Lead' }; } };
      }
      if (path.includes('/rest/api/3/project/search')) {
        return { ok: true, status: 200, async json() { return { values: [{ id: '10001', key: 'CLSD', name: 'ColdChain Ops' }] }; } };
      }
      if (path.includes('/rest/api/3/search/jql')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              issues: [
                {
                  id: '2001',
                  key: 'CLSD-1',
                  fields: { summary: 'Kitchen-Roma-01 dispatch', status: { name: 'Open' }, priority: { name: 'High' }, labels: [], project: { key: 'CLSD' } }
                }
              ]
            };
          }
        };
      }
      if (path.includes('/rest/api/3/issue/createmeta/')) {
        return { ok: true, status: 200, async json() { return { issueTypes: [{ name: 'Task', subtask: false }] }; } };
      }
      if (path.endsWith('/rest/api/3/issue') && init.method === 'POST') {
        return { ok: true, status: 201, async json() { return { id: '3001', key: 'CLSD-99' }; } };
      }
      if (path.includes('/rest/api/3/issue/CLSD-99?')) {
        return { ok: true, status: 200, async json() { return { key: 'CLSD-99', fields: { summary: 'Existing', status: { name: 'Open' } } }; } };
      }
      if (path.includes('/comment') && init.method === 'POST') {
        return { ok: true, status: 201, async json() { return { id: 'c-1' }; } };
      }
      return { ok: false, status: 404, async text() { return 'Not found'; } };
    },
    async requestConfluence(pathObj, init = {}) {
      const path = String(pathObj?.value ?? pathObj);
      apiRequests.push({ product: 'confluence', authMode, path, method: init.method || 'GET' });
      if (path.includes('/wiki/api/v2/spaces') && path.includes('/pages')) {
        return { ok: true, status: 200, async json() { return { results: [] }; } };
      }
      if (path.includes('/wiki/api/v2/spaces')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              _links: { base: 'https://demo.atlassian.net/wiki' },
              results: [
                { id: 'sp-1', key: 'OPS', name: 'Operations', _links: { webui: '/spaces/OPS' } },
                ...mockState.extraSpaces
              ]
            };
          }
        };
      }
      if (path.endsWith('/wiki/api/v2/pages') && init.method === 'POST') {
        const body = init.body ? JSON.parse(init.body) : {};
        if (mockState.failCreateSpaceIds.has(String(body.spaceId))) {
          return { ok: false, status: 403, async text() { return 'Read-only space'; } };
        }
        return {
          ok: true,
          status: 201,
          async json() {
            return {
              id: 'pg-new-qa',
              title: body.title,
              _links: { base: 'https://demo.atlassian.net/wiki', webui: '/spaces/OPS/pages/999/QA-Report' }
            };
          }
        };
      }
      if (path.includes('/wiki/api/v2/pages')) {
        if (mockState.failConfluencePages) {
          return { ok: false, status: 500, async text() { return 'Transient Confluence error'; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              _links: { base: 'https://demo.atlassian.net/wiki' },
              results: [
                {
                  id: 'pg-unrelated',
                  title: 'Welcome to your company hub!',
                  spaceId: 'sp-1',
                  body: {
                    storage: {
                      value: '<style>.links-menu{color:var(--ds-accent)}</style><p>Produce great work in your space!</p>'
                    }
                  }
                },
                {
                  id: 'pg-qa-report',
                  title: 'ColdChain QA Report: LOT-MX-402 (2026-12-09 12:24 UTC)',
                  spaceId: 'sp-1',
                  body: { storage: { value: '<p>HACCP audit report</p>' } }
                },
                {
                  id: 'pg-haccp',
                  title: 'ColdChain HACCP Protocol (HACCP-01)',
                  spaceId: 'sp-1',
                  _links: { webui: '/spaces/OPS/pages/101/HACCP-01' },
                  body: {
                    storage: {
                      value: '<table><tr><th>Category</th><th>Safe Band</th><th>Critical Ceiling</th><th>Max Excursion</th><th>Action</th></tr><tr><td>Fresh Dairy (HACCP-DAIRY-01)</td><td>0.0C - 3.5C</td><td>6.0C</td><td>25 min</td><td>Quarantine</td></tr></table>'
                    }
                  }
                }
              ]
            };
          }
        };
      }
      return { ok: false, status: 404, async text() { return 'Not found'; } };
    },
    async requestTeamworkGraph() {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            data: {
              atlassianUserGoalsAndProjects: { edges: [] },
              atlassianUserAssignedJiraWorkItems: { edges: [] },
              atlassianUserReportedJiraWorkItems: { edges: [] },
              jiraSpaceWorkItems: { edges: [] }
            }
          };
        }
      };
    }
  };
}

await mock.module('@forge/api', {
  exports: {
    default: {
      asUser: () => createMockClient('asUser'),
      asApp: () => createMockClient('asApp')
    },
    route: realForgeRoute,
    webTrigger: {
      async getUrl() {
        return 'https://example.atlassian-dev.net/x1/mock-trigger';
      }
    }
  }
});

const { getBatchQrToken, getOrCreateWebhookToken, getBatch, getPolicyOverrides, recordTelemetryReading } = await import('../src/services/storageService.js');
const { getAtlassianOverview, executeJiraContingency, normalizeContingencyAction, publishConfluenceHaccpReport, searchConfluenceProtocols, seedAtlassianDemoScenario } = await import('../src/services/atlassianSync.js');
const { handleQrIntakeWebhook, handleJiraIssueCreated } = await import('../src/triggers.js');
const { resolveColdChainSmartLink } = await import('../src/smartLinks.js');
const { evaluateThermalRisk, inspectBatchContext, logQrTelemetry, executeContingency, publishHaccpReport } = await import('../src/rovoActions.js');
const { handler: uiResolverHandler } = await import('../src/index.js');

test('getAtlassianOverview uses bounded JQL and filters unrelated Confluence pages', async () => {
  resetTestState();

  const overview = await getAtlassianOverview();
  const jqlCall = apiRequests.find((r) => r.path.includes('/rest/api/3/search/jql'));
  assert.ok(jqlCall, 'Expected JQL call');
  assert.match(jqlCall.body.jql, /updated\s*>=/i, 'JQL must be bounded to satisfy Jira Cloud API');

  assert.equal(overview.confluenceProtocols.length, 1);
  assert.equal(overview.confluenceProtocols[0].title, 'ColdChain HACCP Protocol (HACCP-01)');
  assert.equal(
    overview.confluenceProtocols[0].webUrl,
    'https://demo.atlassian.net/wiki/spaces/OPS/pages/101/HACCP-01'
  );

  const riskRes = await evaluateThermalRisk({ batchId: 'LOT-MX-402' });
  assert.equal(riskRes.policySource, 'confluence-live');
  assert.equal(riskRes.riskLevel, 'CRITICAL');
});

test('handleQrIntakeWebhook enforces per-site and batch-scoped tokens', async () => {
  store.clear();
  apiRequests.length = 0;

  const unauth = await handleQrIntakeWebhook({
    queryParameters: { lot: ['LOT-MX-402'], temp: ['8.9'] }
  });
  assert.deepEqual(unauth, { outputKey: 'unauthorized' });

  const token = await getOrCreateWebhookToken();
  const okRes = await handleQrIntakeWebhook({
    headers: { 'x-coldchain-token': [token] },
    body: JSON.stringify({ batchId: 'LOT-PUE-115', temperatureC: 3.1, checkpoint: 'Gate-2' })
  });
  assert.deepEqual(okRes, { outputKey: 'ok' });

  // Batch-scoped QR token succeeds only for its assigned batch
  const pueToken = await getBatchQrToken('LOT-PUE-115');
  const scopedOk = await handleQrIntakeWebhook({
    queryParameters: { token: [pueToken], lot: ['LOT-PUE-115'], temp: ['3.3'] }
  });
  assert.deepEqual(scopedOk, { outputKey: 'ok' });

  const crossLotRejected = await handleQrIntakeWebhook({
    queryParameters: { token: [pueToken], lot: ['LOT-MX-402'], temp: ['8.9'] }
  });
  assert.deepEqual(crossLotRejected, { outputKey: 'unauthorized' });

  // Batch-scoped token also works via x-coldchain-token header for POST IoT payloads
  const headerScopedOk = await handleQrIntakeWebhook({
    headers: { 'x-coldchain-token': [pueToken] },
    body: JSON.stringify({ batchId: 'LOT-PUE-115', temperatureC: 3.4, checkpoint: 'Header-IoT' })
  });
  assert.deepEqual(headerScopedOk, { outputKey: 'ok' });
});

test('executeJiraContingency updates existing linked issue with inlineCard and prevents trigger self-loop', async () => {
  store.clear();
  apiRequests.length = 0;

  const batch = await getBatch('LOT-MX-402');
  const first = await executeJiraContingency({ batch, actionType: 'EXPEDITE_ROUTING' });
  assert.equal(first.ok, true);
  assert.equal(first.issueKey, 'CLSD-99');
  assert.equal(first.updatedExisting, false);

  const createReq = apiRequests.find((r) => r.path.endsWith('/rest/api/3/issue') && r.method === 'POST');
  const hasInlineCard = createReq.body.fields.description.content.some((block) =>
    (block.content || []).some((node) => node.type === 'inlineCard')
  );
  assert.equal(hasInlineCard, true, 'Jira ADF must embed Teamwork Graph Smart Link as inlineCard');

  // Second contingency updates CLSD-99 instead of creating duplicate ticket
  const updatedBatch = await getBatch('LOT-MX-402');
  const second = await executeJiraContingency({ batch: updatedBatch, actionType: 'QUARANTINE_REPLACE' });
  assert.equal(second.ok, true);
  assert.equal(second.issueKey, 'CLSD-99');
  assert.equal(second.updatedExisting, true);

  // Trigger must skip ColdChain's own created issue
  apiRequests.length = 0;
  await handleJiraIssueCreated({
    issue: {
      key: 'CLSD-99',
      fields: {
        summary: '[COLDCHAIN CRITICAL] Quarantine & Immediate Replacement: LOT-MX-402',
        labels: ['coldchain-command', 'lot-mx-402']
      }
    }
  });
  assert.equal(apiRequests.length, 0, 'Trigger must ignore ColdChain-created issues to prevent self-loop');

  // Trigger must respond to genuine external user Jira ticket
  await handleJiraIssueCreated({
    issue: {
      key: 'CLSD-105',
      fields: {
        summary: 'Driver reported warm trailer for LOT-PUE-115',
        labels: []
      }
    }
  });
  const autoComment = apiRequests.find((r) => r.path.includes('/issue/CLSD-105/comment'));
  assert.ok(autoComment, 'Trigger should auto-triage external Jira issues mentioning a lot ID');
});

test('resolveColdChainSmartLink resolves valid lot URLs and rejects invalid ones', async () => {
  store.clear();
  const res = await resolveColdChainSmartLink({
    payload: {
      urls: [
        'https://coldchain-command.app/lot/LOT-MX-402',
        'https://coldchain-command.app/lot/DOES-NOT-EXIST'
      ]
    }
  });

  assert.equal(res.entities.length, 2);
  assert.deepEqual(res.entities[0].identifier, { url: 'https://coldchain-command.app/lot/LOT-MX-402' });
  assert.equal(res.entities[0].meta.access, 'granted');
  assert.equal(res.entities[0].entity.schemaVersion, '2.0');
  assert.match(res.entities[0].entity.displayName, /LOT-MX-402/);
  assert.equal(res.entities[1].meta.access, 'forbidden');

  const singleRes = await resolveColdChainSmartLink({
    payload: { url: 'https://coldchain-command.app/lot/LOT-PUE-115' }
  });
  assert.equal(singleRes.entities.length, 1);
  assert.equal(singleRes.entities[0].meta.access, 'granted');
});

test('getDashboardState respects configuredBatchId, hides master webhookToken, and avoids duplicate Confluence fetches', async () => {
  store.clear();
  apiRequests.length = 0;

  const state = await uiResolverHandler({
    call: { functionKey: 'getDashboardState', payload: { configuredBatchId: 'LOT-PUE-115' } },
    context: { moduleKey: 'coldchain-live-macro' }
  });

  assert.equal(state.matchedBatchId, 'LOT-PUE-115');
  assert.equal('webhookToken' in state, false, 'Master webhookToken must not be exposed to frontend UI');
  assert.match(state.batchTokens['LOT-PUE-115'], /^ccb_/);
  const confluencePagesCalls = apiRequests.filter((r) => r.path.includes('/wiki/api/v2/pages'));
  assert.equal(confluencePagesCalls.length, 1, 'Expected single Confluence page sync on initial dashboard load');
});

test('publishConfluenceHaccpReport returns webUrl, cross-comments Jira, and auto-onboarded lots store smartLinkUrl', async () => {
  resetTestState();

  const onboarded = await recordTelemetryReading({
    batchId: 'LOT-NEW-777',
    temperatureC: 3.1,
    checkpoint: 'Mobile-Gate-1'
  });
  assert.equal(onboarded.smartLinkUrl, 'https://coldchain-command.app/lot/LOT-NEW-777');

  const batch = await getBatch('LOT-MX-402');
  await executeJiraContingency({ batch, actionType: 'QUARANTINE_REPLACE' });
  const updatedBatch = await getBatch('LOT-MX-402');
  apiRequests.length = 0;

  const report = await publishConfluenceHaccpReport({ batch: updatedBatch, summaryNote: 'QA signed off' });
  assert.equal(report.ok, true);
  assert.equal(report.webUrl, 'https://demo.atlassian.net/wiki/spaces/OPS/pages/999/QA-Report');

  const jiraCrossRef = apiRequests.find((r) => r.path.includes('/issue/CLSD-99/comment'));
  assert.ok(jiraCrossRef, 'Expected Confluence QA report to post cross-reference comment on linked Jira issue');
});

test('searchConfluenceProtocols preserves cached policyOverrides on transient Confluence failure', async () => {
  resetTestState();

  await searchConfluenceProtocols('');
  const cached = await getPolicyOverrides();
  assert.equal(cached?.categories?.DAIRY_FRESH?.maxExcursionMinutes, 25);

  mockState.failConfluencePages = true;
  await searchConfluenceProtocols('');
  const afterFailure = await getPolicyOverrides();
  assert.equal(afterFailure?.categories?.DAIRY_FRESH?.maxExcursionMinutes, 25);
});

test('executeJiraContingency syncs live Confluence policy before evaluating risk and publishConfluenceHaccpReport falls back to writable space', async () => {
  resetTestState();

  // Call executeJiraContingency on a fresh store (policyOverrides not yet cached)
  const freshBatch = await getBatch('LOT-MX-402');
  const dispatch = await executeJiraContingency({ batch: freshBatch });
  assert.equal(dispatch.ok, true);

  const createReq = apiRequests.find((r) => r.path.endsWith('/rest/api/3/issue') && r.method === 'POST');
  const descText = JSON.stringify(createReq.body.fields.description);
  assert.match(descText, /ColdChain HACCP Protocol \(HACCP-01\)/);

  // Primary space sp-1 fails with 403; report should fall back to writable sp-2
  mockState.extraSpaces = [{ id: 'sp-2', key: 'QA', name: 'QA Compliance', _links: { webui: '/spaces/QA' } }];
  mockState.failCreateSpaceIds.add('sp-1');
  const updatedBatch = await getBatch('LOT-MX-402');
  const fallbackReport = await publishConfluenceHaccpReport({ batch: updatedBatch });
  assert.equal(fallbackReport.ok, true);
  assert.equal(fallbackReport.spaceKey, 'QA');
});

test('createBatch sanitizes non-numeric initialTempC and Rovo actions execute end-to-end', async () => {
  resetTestState();

  const created = await uiResolverHandler({
    call: {
      functionKey: 'createBatch',
      payload: { id: 'lot-qa-500', productName: 'Cold Test Lot', initialTempC: 'not-a-number', valueUsd: 7000 }
    },
    context: {}
  });
  assert.equal(created.ok, true);
  assert.equal(created.batch.telemetry[0].temperatureC, 2.8);
  assert.doesNotMatch(created.auditLog[0].message, /NaN/);

  const ctx = await inspectBatchContext({ batchId: 'coldchain://lot/LOT-QA-500' }, { cloudId: 'cloud-1' });
  assert.equal(ctx.ok, true);
  assert.equal(ctx.batch.id, 'LOT-QA-500');

  const logged = await logQrTelemetry({ batchId: 'LOT-QA-500', temperatureC: 9.2, checkpoint: 'QA-Dock' });
  assert.equal(logged.ok, true);
  assert.equal(logged.risk.riskLevel, 'CRITICAL');

  const acted = await executeContingency({ batchId: 'LOT-QA-500', actionType: 'QUARANTINE_REPLACE' });
  assert.equal(acted.ok, true);

  const qaPage = await publishHaccpReport({ batchId: 'LOT-QA-500' });
  assert.equal(qaPage.ok, true);
});

test('executeJiraContingency normalizes shorthand Rovo aliases and rejects silent CLEARED fallback', async () => {
  resetTestState();

  assert.equal(normalizeContingencyAction('EXPEDITE', 'APPROVE_RELEASE'), 'EXPEDITE_ROUTING');
  assert.equal(normalizeContingencyAction('RELEASE', 'QUARANTINE_REPLACE'), 'APPROVE_RELEASE');
  assert.equal(normalizeContingencyAction('UNKNOWN_ACTION', 'QUARANTINE_REPLACE'), 'QUARANTINE_REPLACE');

  const mxBatch = await getBatch('LOT-MX-402');
  const expediteRes = await executeJiraContingency({ batch: mxBatch, actionType: 'EXPEDITE' });
  assert.equal(expediteRes.ok, true);
  assert.equal(expediteRes.actionType, 'EXPEDITE_ROUTING');
  assert.equal(expediteRes.batch.disposition, 'EXPEDITED');

  const createReq = apiRequests.find((r) => r.path.endsWith('/rest/api/3/issue') && r.method === 'POST');
  assert.match(createReq.body.fields.summary, /^\[COLDCHAIN EXPEDITE\]/);
});

test('seedAtlassianDemoScenario falls back to writable Confluence space and trigger matches Smart Link & custom batch IDs', async () => {
  resetTestState();

  mockState.extraSpaces = [{ id: 'sp-2', key: 'QA', name: 'QA Compliance', _links: { webui: '/spaces/QA' } }];
  mockState.failCreateSpaceIds.add('sp-1');

  const seedReport = await seedAtlassianDemoScenario();
  assert.equal(seedReport.confluenceSpaceKey, 'QA');
  assert.equal(seedReport.createdPages.length, 2);

  // Trigger matches Smart Link URL for LOT-PUE-115
  apiRequests.length = 0;
  await handleJiraIssueCreated({
    issue: {
      key: 'CLSD-111',
      fields: {
        summary: 'Check shipment https://coldchain-command.app/lot/LOT-PUE-115',
        labels: []
      }
    }
  });
  assert.ok(apiRequests.find((r) => r.path.includes('/issue/CLSD-111/comment')));

  // Trigger also matches custom non-LOT- batch ID registered in KVS
  await uiResolverHandler({
    call: {
      functionKey: 'createBatch',
      payload: { id: 'DAIRY-900', productName: 'Custom Yogurt Batch', initialTempC: 3.0, valueUsd: 4000 }
    },
    context: {}
  });
  apiRequests.length = 0;
  await handleJiraIssueCreated({
    issue: {
      key: 'CLSD-112',
      fields: {
        summary: 'Temperature spike reported on DAIRY-900 at dock',
        labels: []
      }
    }
  });
  assert.ok(
    apiRequests.find((r) => r.path.includes('/issue/CLSD-112/comment')),
    'Trigger should auto-triage registered custom batch IDs mentioned in Jira issues'
  );
});
