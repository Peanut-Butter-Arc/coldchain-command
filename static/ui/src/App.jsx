import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke, router, rovo, view } from '@forge/bridge';
import ThermalChart from './components/ThermalChart.jsx';
import QrBadgeCard from './components/QrBadgeCard.jsx';
import QrScannerModal from './components/QrScannerModal.jsx';
import CreateBatchModal from './components/CreateBatchModal.jsx';
import ContextGraphCard from './components/ContextGraphCard.jsx';

const RISK_ORDER = { CRITICAL: 0, WARNING: 1, NOMINAL: 2 };
const DISPOSITION_LABELS = {
  QUARANTINED_REPLACED: 'Quarantined & Replaced',
  EXPEDITED: 'Expedited Transfer',
  CLEARED: 'Cleared for Release',
  ACTION_REQUIRED: 'Action Required',
  MONITORING: 'Monitoring',
  DISPATCHED: 'Dispatched'
};

function formatDisposition(value) {
  return DISPOSITION_LABELS[value] || String(value || 'Monitoring').replace(/_/g, ' ');
}

export default function App() {
  const [state, setState] = useState(null);
  const [bridgeModuleKey, setBridgeModuleKey] = useState(null);
  const [isConfiguringMacro, setIsConfiguringMacro] = useState(false);
  const [macroConfigBatchId, setMacroConfigBatchId] = useState('LOT-MX-402');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedContext, setSelectedContext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [toast, setToast] = useState(null);
  const [lastReport, setLastReport] = useState(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [projectKeyOverride, setProjectKeyOverride] = useState('');
  const [queueFilter, setQueueFilter] = useState('ALL');
  const [queueQuery, setQueueQuery] = useState('');

  const showToast = (text, isError = false) => {
    setToast({ text, isError });
  };

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const ctx = await view.getContext().catch(() => null);
      if (ctx?.moduleKey) {
        setBridgeModuleKey(ctx.moduleKey);
      }
      if (ctx?.extension?.isConfiguring) {
        setIsConfiguringMacro(true);
      }
      const ctxConfiguredId = ctx?.extension?.config?.batchId || null;
      const data = await invoke('getDashboardState', { configuredBatchId: ctxConfiguredId });
      setState(data);
      setSelectedContext(data.connectedContext);

      const configuredId = ctxConfiguredId || data.configuredBatchId;
      if (configuredId) {
        setMacroConfigBatchId(configuredId);
      }
      const matchedConfigured =
        configuredId && data.batches?.find((b) => b.id === configuredId.toUpperCase())?.id;
      const defaultBatch = matchedConfigured || data.matchedBatchId || data.batches?.[0]?.id || null;
      setSelectedId((prev) =>
        prev && data.batches?.some((b) => b.id === prev) ? prev : defaultBatch
      );
      if (data.connectedContext?.jiraProjects?.[0]?.key) {
        setProjectKeyOverride((prev) => prev || data.connectedContext.jiraProjects[0].key);
      }
    } catch (err) {
      showToast(`Failed to load ColdChain state: ${err?.message || String(err)}`, true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const sortedBatches = useMemo(() => {
    const list = state?.batches || [];
    return [...list].sort(
      (a, b) => (RISK_ORDER[a.risk?.riskLevel] ?? 9) - (RISK_ORDER[b.risk?.riskLevel] ?? 9)
    );
  }, [state?.batches]);

  const filteredBatches = useMemo(() => {
    const q = queueQuery.trim().toLowerCase();
    return sortedBatches.filter((b) => {
      if (queueFilter !== 'ALL' && b.risk?.riskLevel !== queueFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${b.id} ${b.productName} ${b.supplier} ${(b.destinationHubs || []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [sortedBatches, queueFilter, queueQuery]);

  const activeBatch = useMemo(
    () => sortedBatches.find((b) => b.id === selectedId) || sortedBatches[0] || null,
    [sortedBatches, selectedId]
  );

  const refreshBatchContext = useCallback(async (batchId) => {
    if (!batchId) return;
    try {
      const res = await invoke('getBatchContext', { batchId });
      if (res?.ok && res.connectedContext) {
        setSelectedContext(res.connectedContext);
      }
      if (res?.ok && res.batch) {
        setState((prev) =>
          prev
            ? {
                ...prev,
                batches: (prev.batches || []).map((b) => (b.id === res.batch.id ? res.batch : b))
              }
            : prev
        );
      }
    } catch {
      // Keep existing context snapshot on transient failure
    }
  }, []);

  const handleSelectBatch = async (batchId) => {
    setSelectedId(batchId);
    await refreshBatchContext(batchId);
  };

  const handleCreateBatch = async (payload) => {
    setBusyAction('create');
    try {
      const res = await invoke('createBatch', payload);
      if (!res?.ok) {
        showToast(res?.error || 'Could not register batch.', true);
        return;
      }
      setState((prev) => ({
        ...prev,
        batches: res.batches || prev.batches,
        batchTokens: res.batchTokens || prev.batchTokens,
        auditLog: res.auditLog || prev.auditLog
      }));
      if (res.batch?.id) {
        setSelectedId(res.batch.id);
        await refreshBatchContext(res.batch.id);
      }
      showToast(`Registered ${res.batch.id} and generated traceable QR label.`);
    } catch (err) {
      showToast(`Create error: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handleScanSubmit = async (scanPayload) => {
    setBusyAction('scan');
    try {
      const res = await invoke('scanQrTelemetry', scanPayload);
      if (!res?.ok) {
        showToast(res?.error || 'QR scan failed.', true);
        return;
      }
      setState((prev) => ({
        ...prev,
        batches: res.batches || prev.batches,
        batchTokens: res.batchTokens || prev.batchTokens,
        auditLog: res.auditLog || prev.auditLog
      }));
      if (res.batch?.id) {
        setSelectedId(res.batch.id);
        await refreshBatchContext(res.batch.id);
      }
      showToast(
        res.mode === 'lookup'
          ? `QR lookup loaded batch ${res.batch.id} (${res.batch.risk?.riskLevel}).`
          : `Logged QR telemetry for ${res.batch.id}: ${res.batch.risk?.headline}`
      );
    } catch (err) {
      showToast(`Scan error: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handleDispatch = async (actionType) => {
    if (!activeBatch) return;
    setBusyAction(actionType);
    try {
      const res = await invoke('dispatchContingency', {
        batchId: activeBatch.id,
        actionType,
        projectKey: projectKeyOverride || undefined
      });
      if (!res?.ok) {
        showToast(res?.error || 'Dispatch failed.', true);
        return;
      }
      setState((prev) => ({
        ...prev,
        batches: res.batches || prev.batches,
        batchTokens: res.batchTokens || prev.batchTokens,
        auditLog: res.auditLog || prev.auditLog
      }));
      await refreshBatchContext(res.batch?.id || activeBatch.id);
      showToast(
        `${res.updatedExisting ? 'Updated existing' : 'Created'} Jira issue ${res.issueKey} (${res.actionType}) for ${activeBatch.id}.`
      );
    } catch (err) {
      showToast(`Dispatch error: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handlePublishReport = async () => {
    if (!activeBatch) return;
    setBusyAction('report');
    try {
      const res = await invoke('publishReport', { batchId: activeBatch.id });
      if (!res?.ok) {
        showToast(res?.error || 'Could not publish Confluence QA report.', true);
        return;
      }
      setState((prev) => ({
        ...prev,
        auditLog: res.auditLog || prev.auditLog
      }));
      setLastReport({
        batchId: activeBatch.id,
        title: res.title,
        webUrl: res.webUrl || null,
        spaceKey: res.spaceKey
      });
      showToast(
        res.created === false
          ? `Confluence QA report "${res.title}" already exists in space ${res.spaceKey}.`
          : `Published Confluence QA report "${res.title}" in space ${res.spaceKey}.`
      );
      await loadDashboard();
    } catch (err) {
      showToast(`Publish report error: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handleSeedDemo = async () => {
    setBusyAction('seed');
    try {
      const res = await invoke('seedDemoScenario');
      if (res?.ok) {
        const { report } = res;
        showToast(
          `Demo seeded! Confluence space: ${report.confluenceSpaceKey || 'n/a'} | Jira issues: ${(report.createdIssues || []).join(', ') || 'already linked'}${report.warnings?.length ? ` | Note: ${report.warnings[0]}` : ''}`
        );
        await loadDashboard();
      }
    } catch (err) {
      showToast(`Demo seed failed: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handleResetDemo = async () => {
    setBusyAction('reset');
    try {
      const res = await invoke('resetDemoData');
      if (res?.ok) {
        showToast('Baseline telemetry batches reset for fresh demo.');
        await loadDashboard();
      }
    } catch (err) {
      showToast(`Reset failed: ${err?.message || String(err)}`, true);
    } finally {
      setBusyAction('');
    }
  };

  const handleOpenRovo = async (promptText) => {
    try {
      const enabled = await rovo.isEnabled().catch(() => true);
      if (!enabled) {
        showToast('Rovo Chat is not enabled on this Atlassian site.', true);
        return;
      }
      await rovo.open({
        type: 'forge',
        agentKey: 'coldchain-commander',
        agentName: 'ColdChain Commander',
        prompt: promptText
      });
    } catch {
      showToast('Open "Ask Rovo" in the top Atlassian bar and select ColdChain Commander.');
    }
  };

  const resolvedModuleKey = bridgeModuleKey || state?.moduleKey;
  const isMacroView = resolvedModuleKey === 'coldchain-live-macro';
  const isCompactPanel =
    resolvedModuleKey === 'coldchain-issue-panel' ||
    isMacroView ||
    Boolean(state?.issueKey);

  if (loading && !state) {
    return (
      <div className="app-shell">
        <div className="card">Loading ColdChain Command &amp; Teamwork Graph context...</div>
      </div>
    );
  }

  if (isConfiguringMacro) {
    return (
      <div className="app-shell compact">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Configure ColdChain Live Status Macro</h3>
          </div>
          <p style={{ color: '#5e6c84', marginTop: 0 }}>
            Select which refrigerated lot this Confluence macro should track live on the page:
          </p>
          <div className="field">
            <label>Pinned Cold-Chain Lot</label>
            <select value={macroConfigBatchId} onChange={(e) => setMacroConfigBatchId(e.target.value)}>
              {sortedBatches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.id} — {b.productName} ({b.risk?.riskLevel})
                </option>
              ))}
            </select>
          </div>
          <div className="action-row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => view.close()}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => view.submit({ config: { batchId: macroConfigBatchId } })}
            >
              Save Macro
            </button>
          </div>
        </div>
      </div>
    );
  }

  const criticalCount = sortedBatches.filter((b) => b.risk?.riskLevel === 'CRITICAL').length;
  const warningCount = sortedBatches.filter((b) => b.risk?.riskLevel === 'WARNING').length;
  const totalValue = sortedBatches.reduce((sum, b) => sum + (Number(b.valueUsd) || 0), 0);
  const projects = selectedContext?.jiraProjects || [];

  return (
    <div className={`app-shell ${isCompactPanel ? 'compact' : ''}`}>
      <div className="topbar">
        <div className="brand">
          <div className="brand-mark">CC</div>
          <div>
            <h1 className="brand-title">
              ColdChain Command {state?.issueKey ? `• ${state.issueKey}` : ''}
            </h1>
            <p className="brand-sub">
              QR Cold-Chain Traceability • Teamwork Graph • Rovo &amp; Atlassian MCP Dispatcher
            </p>
          </div>
        </div>

        <div className="toolbar">
          <span className="pill pill-MCP">Rovo + MCP Ready</span>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setScannerOpen(true)}
            disabled={Boolean(busyAction)}
          >
            Scan QR / Log Telemetry
          </button>
          {!isCompactPanel && (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => setCreateOpen(true)}
                disabled={Boolean(busyAction)}
              >
                + New Cold Lot
              </button>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  handleOpenRovo(
                    `Assess cold-chain batch ${activeBatch?.id || 'LOT-MX-402'} and check affected Jira hubs`
                  )
                }
                disabled={Boolean(busyAction)}
              >
                Ask ColdChain Commander ↗
              </button>
              <button
                type="button"
                className="btn"
                onClick={loadDashboard}
                disabled={Boolean(busyAction)}
              >
                Refresh
              </button>
            </>
          )}
        </div>
      </div>

      {!isCompactPanel && (
        <div className="sandbox-strip">
          <span className="sandbox-label">
            <strong>Judge Sandbox:</strong> Seed Confluence HACCP/SLA protocols &amp; Jira dispatches in 1 click or restore baseline lots.
          </span>
          <div className="toolbar">
            <button
              type="button"
              className="btn btn-subtle"
              onClick={handleSeedDemo}
              disabled={Boolean(busyAction)}
            >
              {busyAction === 'seed' ? 'Seeding...' : 'Provision Demo Scenario'}
            </button>
            <button
              type="button"
              className="btn btn-subtle"
              onClick={handleResetDemo}
              disabled={Boolean(busyAction)}
            >
              Reset Telemetry
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.isError ? 'error' : ''}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
          <span>{toast.text}</span>
          {!toast.isError && lastReport?.webUrl && (
            <button
              type="button"
              className="btn"
              style={{ padding: '3px 9px', fontSize: 11.5, whiteSpace: 'nowrap' }}
              onClick={() => router.open(lastReport.webUrl)}
            >
              Open QA Report in Confluence ↗
            </button>
          )}
        </div>
      )}

      {!isCompactPanel && (
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-label">Active Cold Lots</div>
            <div className="kpi-value">{sortedBatches.length}</div>
            <div className="kpi-meta">QR-tracked refrigerated shipments</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Critical Breaches</div>
            <div className="kpi-value" style={{ color: criticalCount > 0 ? '#c9372c' : '#1f845a' }}>
              {criticalCount}
            </div>
            <div className="kpi-meta">Immediate quarantine &amp; replacement</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Thermal Warnings</div>
            <div className="kpi-value" style={{ color: warningCount > 0 ? '#a54800' : '#1f845a' }}>
              {warningCount}
            </div>
            <div className="kpi-meta">Requires priority dock transfer</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-label">Inventory Protected</div>
            <div className="kpi-value">${totalValue.toLocaleString()}</div>
            <div className="kpi-meta">Perishable cargo under HACCP watch</div>
          </div>
        </div>
      )}

      {isCompactPanel && !isMacroView && sortedBatches.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {sortedBatches.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`btn ${activeBatch?.id === b.id ? 'btn-primary' : ''}`}
              style={{ padding: '4px 10px', fontSize: 11.5 }}
              onClick={() => handleSelectBatch(b.id)}
            >
              {b.id} ({b.risk?.riskLevel})
            </button>
          ))}
        </div>
      )}

      <div className={isCompactPanel ? '' : 'main-grid'}>
        {!isCompactPanel && (
          <div>
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Live Shipment Queue</h3>
                <span className="pill pill-INFO">Sorted by Risk</span>
              </div>
              {sortedBatches.length > 1 && (
                <div className="queue-controls">
                  <input
                    className="queue-search"
                    type="search"
                    value={queueQuery}
                    onChange={(e) => setQueueQuery(e.target.value)}
                    placeholder="Filter by lot, product, supplier, hub..."
                  />
                  <div className="filter-pills">
                    {['ALL', 'CRITICAL', 'WARNING', 'NOMINAL'].map((tier) => (
                      <button
                        key={tier}
                        type="button"
                        className={`filter-chip ${queueFilter === tier ? 'active' : ''}`}
                        onClick={() => setQueueFilter(tier)}
                      >
                        {tier === 'ALL' ? `All (${sortedBatches.length})` : tier}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {filteredBatches.map((b) => (
                <div
                  key={b.id}
                  className={`batch-item ${activeBatch?.id === b.id ? 'active' : ''}`}
                  onClick={() => handleSelectBatch(b.id)}
                >
                  <div className="batch-top">
                    <span className="batch-id">{b.id}</span>
                    <span className={`pill pill-${b.risk?.riskLevel || 'NOMINAL'}`}>
                      {b.risk?.riskLevel}
                    </span>
                  </div>
                  <div className="batch-name">{b.productName}</div>
                  <div className="batch-meta">
                    <span>{b.risk?.currentTempC?.toFixed(1)}°C live</span>
                    <span>{b.risk?.remainingShelfLifeHours}h shelf life</span>
                  </div>
                </div>
              ))}
              {filteredBatches.length === 0 && (
                <div style={{ color: '#5e6c84', fontSize: 12, padding: '8px 2px' }}>
                  No lots match current filter.
                </div>
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Audit Trail</h3>
              </div>
              {(state?.auditLog || []).slice(0, 7).map((evt) => (
                <div key={evt.id} className="audit-row">
                  <div>
                    <strong>{evt.batchId}</strong> • <span className="code-chip">{evt.type}</span>
                  </div>
                  <div style={{ color: '#5e6c84' }}>{evt.message}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          {activeBatch && (
            <>
              <div className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title" style={{ fontSize: 16 }}>
                      {activeBatch.id} — {activeBatch.productName}
                    </h2>
                    <div style={{ color: '#5e6c84', fontSize: 12, marginTop: 2 }}>
                      {activeBatch.route} • ETA {activeBatch.etaMinutes} min • Value ${activeBatch.valueUsd?.toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                    <span className={`pill ${activeBatch.risk?.policySource === 'confluence-live' ? 'pill-INFO' : 'pill-MCP'}`}>
                      {activeBatch.risk?.policySource === 'confluence-live'
                        ? `Live Policy: ${activeBatch.risk?.policyPageTitle || 'Confluence'}`
                        : 'Built-in HACCP Rules'}
                    </span>
                    <span className={`pill pill-${activeBatch.risk?.riskLevel}`}>
                      {activeBatch.risk?.riskLevel} ({activeBatch.risk?.riskScore}/100)
                    </span>
                  </div>
                </div>

                <div className={`alert-banner alert-${activeBatch.risk?.riskLevel}`}>
                  <strong>{activeBatch.risk?.headline}</strong>
                  <ul className="mini-list" style={{ marginTop: 6 }}>
                    {(activeBatch.risk?.reasons || []).map((reason, i) => (
                      <li key={i}>{reason}</li>
                    ))}
                  </ul>
                </div>

                <div className="roi-strip">
                  <div className="roi-box">
                    <div className="roi-label">Cargo Value Protected</div>
                    <div className="roi-val" style={{ color: '#1f845a' }}>
                      ${(activeBatch.risk?.roi?.cargoValueUsd ?? activeBatch.valueUsd ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="roi-box">
                    <div className="roi-label">SLA Penalty Avoided</div>
                    <div className="roi-val" style={{ color: '#0c66e4' }}>
                      ${(activeBatch.risk?.roi?.slaPenaltyUsd ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="roi-box">
                    <div className="roi-label">Spoilage Margin Left</div>
                    <div className="roi-val">
                      {activeBatch.risk?.windowToCriticalMinutes ?? 0} min
                    </div>
                    <div className="meter-track">
                      <div
                        className="meter-fill"
                        style={{
                          width: `${activeBatch.risk?.excursionBudgetUsedPct ?? 0}%`,
                          background:
                            activeBatch.risk?.riskLevel === 'CRITICAL'
                              ? '#c9372c'
                              : activeBatch.risk?.riskLevel === 'WARNING'
                                ? '#d97706'
                                : '#1f845a'
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="detail-split">
                  <div>
                    <ThermalChart batch={activeBatch} />
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 8, fontSize: 12 }}>
                      <span>
                        <strong>Peak:</strong> {activeBatch.risk?.peakTempC?.toFixed(1)}°C
                      </span>
                      <span>
                        <strong>Excursion:</strong> {activeBatch.risk?.excursionMinutes} min
                      </span>
                      <span>
                        <strong>Degree-Min:</strong> {activeBatch.risk?.degreeMinutes}
                      </span>
                      <span>
                        <strong>Shelf Life Left:</strong> {activeBatch.risk?.remainingShelfLifeHours}h
                      </span>
                      <span>
                        <strong>Disposition:</strong> {formatDisposition(activeBatch.disposition)}
                      </span>
                    </div>

                    {activeBatch.linkedIssues?.length > 0 && (
                      <div style={{ marginTop: 10, fontSize: 12 }}>
                        <strong>Linked Jira Dispatches:</strong>{' '}
                        {activeBatch.linkedIssues.map((k) => {
                          const matchedUrl = selectedContext?.recentIssues?.find((i) => i.key === k)?.webUrl;
                          return (
                            <button
                              key={k}
                              type="button"
                              className="btn"
                              style={{ padding: '2px 8px', marginRight: 6 }}
                              onClick={() => router.open(matchedUrl || `/browse/${k}`)}
                            >
                              {k}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="action-row" style={{ marginTop: 14, alignItems: 'center' }}>
                      {!isMacroView && projects.length > 0 && (
                        <select
                          value={projectKeyOverride}
                          onChange={(e) => setProjectKeyOverride(e.target.value)}
                          style={{
                            border: '1px solid #dfe1e6',
                            borderRadius: 6,
                            padding: '6px 8px',
                            fontSize: 12.5
                          }}
                        >
                          {projects.map((p) => (
                            <option key={p.key} value={p.key}>
                              Jira Project: {p.key} ({p.name})
                            </option>
                          ))}
                        </select>
                      )}
                      {!isMacroView && (
                        <>
                          <button
                            type="button"
                            className="btn btn-success"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleDispatch('APPROVE_RELEASE')}
                          >
                            Approve Release
                          </button>
                          <button
                            type="button"
                            className="btn btn-warning"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleDispatch('EXPEDITE_ROUTING')}
                          >
                            Expedite Dock Transfer
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleDispatch('QUARANTINE_REPLACE')}
                          >
                            Quarantine &amp; Replace
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn"
                        disabled={Boolean(busyAction)}
                        onClick={handlePublishReport}
                      >
                        {busyAction === 'report' ? 'Publishing...' : 'Publish Confluence QA Report'}
                      </button>
                      {lastReport?.batchId === activeBatch.id && lastReport?.webUrl && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => router.open(lastReport.webUrl)}
                        >
                          Open QA Report ↗
                        </button>
                      )}
                    </div>
                  </div>

                  <QrBadgeCard
                    batch={activeBatch}
                    webhookUrl={state?.webhookUrl}
                    batchToken={state?.batchTokens?.[activeBatch.id]}
                  />
                </div>
              </div>

              <ContextGraphCard
                batch={activeBatch}
                connectedContext={selectedContext}
                onAskRovo={!isMacroView ? handleOpenRovo : undefined}
              />

              {!isCompactPanel && (
                <div className="card">
                  <div className="card-header">
                    <h3 className="card-title">Rovo Agent &amp; Atlassian MCP Commands</h3>
                    <span className="pill pill-MCP">coldchain-commander • coldchain-mcp</span>
                  </div>
                  <p style={{ margin: '0 0 8px', color: '#5e6c84' }}>
                    Launch <strong>ColdChain Commander</strong> directly in Rovo Chat or invoke <strong>ColdChain Ops MCP</strong> tools in Rovo Studio:
                  </p>
                  <ul className="mini-list">
                    <li>
                      <span className="code-chip">
                        Assess cold-chain batch {activeBatch.id} and check affected Jira hubs
                      </span>{' '}
                      <button
                        type="button"
                        className="btn btn-subtle"
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        onClick={() =>
                          handleOpenRovo(
                            `Assess cold-chain batch ${activeBatch.id} and check affected Jira hubs`
                          )
                        }
                      >
                        Run in Rovo ↗
                      </button>
                    </li>
                    <li>
                      <span className="code-chip">
                        Evaluate thermal risk for {activeBatch.id} and publish Confluence QA report
                      </span>{' '}
                      <button
                        type="button"
                        className="btn btn-subtle"
                        style={{ padding: '2px 8px', fontSize: 11 }}
                        onClick={() =>
                          handleOpenRovo(
                            `Evaluate thermal risk for ${activeBatch.id} and publish Confluence QA report`
                          )
                        }
                      >
                        Run in Rovo ↗
                      </button>
                    </li>
                  </ul>
                  {state?.webhookUrl && (
                    <div style={{ marginTop: 8, fontSize: 11.5, color: '#5e6c84' }}>
                      Authenticated QR/IoT Intake Endpoint (header <span className="code-chip">x-coldchain-token</span>):{' '}
                      <span className="code-chip">{state.webhookUrl}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        defaultBatchId={activeBatch?.id}
        onClose={() => setScannerOpen(false)}
        onSubmitScan={handleScanSubmit}
      />

      <CreateBatchModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreateBatch}
      />
    </div>
  );
}
