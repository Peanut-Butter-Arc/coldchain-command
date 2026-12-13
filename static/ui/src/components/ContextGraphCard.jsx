import React, { useState } from 'react';
import { router } from '@forge/bridge';

export default function ContextGraphCard({ batch, connectedContext, onAskRovo }) {
  const [selectedNode, setSelectedNode] = useState('twg');

  const twg = connectedContext?.teamworkGraph || {};
  const protocols = connectedContext?.confluenceProtocols || [];
  const issues = connectedContext?.recentIssues || [];
  const goals = twg.goalsAndProjects || [];
  const twgWork = [
    ...(twg.assignedWorkItems || []),
    ...(twg.reportedWorkItems || []),
    ...(twg.spaceWorkItems || [])
  ];
  const uniqueTwgItems = Array.from(new Map(twgWork.map((w) => [w.key || w.id, w])).values()).sort(
    (a, b) => (b.matchedSignals?.length || 0) - (a.matchedSignals?.length || 0)
  );
  const directTwgCount = twg.correlatedCount ?? uniqueTwgItems.filter((i) => i.relevance === 'direct').length;
  const hubs = batch?.destinationHubs || [];
  const priorityHubSet = new Set((connectedContext?.priorityHubs || []).map((h) => h.toLowerCase()));

  const riskColor =
    batch?.risk?.riskLevel === 'CRITICAL'
      ? '#c9372c'
      : batch?.risk?.riskLevel === 'WARNING'
        ? '#d97706'
        : '#1f845a';

  const nodes = [
    {
      id: 'confluence',
      x: 105,
      y: 60,
      title: 'Confluence Docs',
      sub: `${protocols.length} HACCP / SLA`,
      accent: '#0c66e4'
    },
    {
      id: 'twg',
      x: 105,
      y: 190,
      title: 'Teamwork Graph',
      sub: `${goals.length} goals • ${directTwgCount} direct / ${uniqueTwgItems.length} items`,
      accent: '#5e4db2'
    },
    {
      id: 'batch',
      x: 340,
      y: 125,
      title: batch?.id || 'Batch QR',
      sub: `${batch?.risk?.currentTempC?.toFixed(1) ?? '--'}°C • ${batch?.risk?.riskLevel || 'OK'}`,
      accent: riskColor
    },
    {
      id: 'jira',
      x: 565,
      y: 60,
      title: 'Jira Dispatches',
      sub: `${batch?.linkedIssues?.length || 0} linked • ${issues.length} recent`,
      accent: '#0c66e4'
    },
    {
      id: 'hubs',
      x: 565,
      y: 190,
      title: 'Affected Hubs',
      sub: `${hubs.length} downstream sites`,
      accent: '#1f845a'
    },
    {
      id: 'rovo',
      x: 725,
      y: 125,
      title: 'Rovo & MCP',
      sub: '5 Actions Ready',
      accent: '#5e4db2'
    }
  ];

  const edges = [
    ['confluence', 'batch'],
    ['twg', 'batch'],
    ['batch', 'jira'],
    ['batch', 'hubs'],
    ['jira', 'rovo'],
    ['hubs', 'rovo']
  ];

  const nodeMap = Object.fromEntries(nodes.map((n) => [n.id, n]));

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h3 className="card-title">Interactive Teamwork Graph &amp; Cross-Product Context</h3>
          <div style={{ fontSize: 11.5, color: '#5e6c84' }}>
            Click any node to inspect live Atlassian organizational connections
          </div>
        </div>
        <span className={`pill ${twg.status === 'connected' ? 'pill-NOMINAL' : 'pill-INFO'}`}>
          TWG: {twg.status === 'connected' ? 'Live GraphQL' : 'Jira/Confluence + TWG Bridge'}
        </span>
      </div>

      <div className="svg-graph-wrap">
        <svg viewBox="0 0 820 250" style={{ width: '100%', height: 'auto', display: 'block' }}>
          <defs>
            <marker id="cc-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#8993a4" />
            </marker>
          </defs>

          {edges.map(([fromId, toId]) => {
            const a = nodeMap[fromId];
            const b = nodeMap[toId];
            const active = selectedNode === fromId || selectedNode === toId;
            return (
              <line
                key={`${fromId}-${toId}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={active ? '#0c66e4' : '#c1c7d0'}
                strokeWidth={active ? '2.4' : '1.6'}
                strokeDasharray={fromId === 'twg' ? '5 3' : undefined}
                markerEnd="url(#cc-arrow)"
              />
            );
          })}

          {nodes.map((n) => {
            const isSelected = selectedNode === n.id;
            const w = n.id === 'batch' ? 148 : 138;
            const h = 54;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x - w / 2}, ${n.y - h / 2})`}
                style={{ cursor: 'pointer' }}
                onClick={() => setSelectedNode(n.id)}
              >
                <rect
                  width={w}
                  height={h}
                  rx="10"
                  fill={isSelected ? '#e9f2ff' : '#ffffff'}
                  stroke={isSelected ? '#0c66e4' : n.accent}
                  strokeWidth={isSelected ? '2.5' : '1.6'}
                />
                <rect x="0" y="0" width="6" height={h} rx="3" fill={n.accent} />
                <text x="14" y="23" fontSize="12" fontWeight="700" fill="#172b4d">
                  {n.title}
                </text>
                <text x="14" y="40" fontSize="10.5" fill="#5e6c84">
                  {n.sub}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      <div className="graph-inspector">
        {selectedNode === 'confluence' && (
          <div>
            <strong>Confluence HACCP &amp; Supplier SLA Protocols</strong>
            {protocols.length > 0 ? (
              <ul className="mini-list" style={{ marginTop: 6 }}>
                {protocols.slice(0, 5).map((p) => (
                  <li key={p.id}>
                    {p.webUrl ? (
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '2px 8px', fontSize: 11.5, marginRight: 6 }}
                        onClick={() => router.open(p.webUrl)}
                      >
                        {p.title} ↗
                      </button>
                    ) : (
                      <strong>{p.title}</strong>
                    )}{' '}
                    — <span style={{ color: '#5e6c84' }}>{p.excerpt.slice(0, 120)}...</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ color: '#5e6c84', marginTop: 4 }}>
                Click &ldquo;Provision Demo Scenario&rdquo; to create live HACCP &amp; SLA pages in Confluence.
              </div>
            )}
          </div>
        )}

        {selectedNode === 'twg' && (
          <div>
            <strong>
              Teamwork Graph API Signals ({twg.source || 'teamwork-graph-api'}) — {directTwgCount} matched to {batch?.id}
            </strong>
            {goals.length > 0 || uniqueTwgItems.length > 0 ? (
              <ul className="mini-list" style={{ marginTop: 6 }}>
                {goals.slice(0, 4).map((g) => (
                  <li key={g.id}>
                    Goal/Project: <strong>{g.name}</strong> ({g.state})
                    {g.relevance === 'direct' && (
                      <>
                        {' '}
                        <span className="pill pill-NOMINAL">MATCHED</span>
                      </>
                    )}
                  </li>
                ))}
                {uniqueTwgItems.slice(0, 5).map((wi) => (
                  <li key={wi.id}>
                    <span className="code-chip">{wi.key}</span> {wi.summary} ({wi.status})
                    {wi.matchedSignals?.length > 0 && (
                      <>
                        {' '}
                        <span className="pill pill-INFO">Linked: {wi.matchedSignals.join(', ')}</span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div style={{ color: '#5e6c84', marginTop: 4 }}>
                Curated queries executed (`atlassianUserGoalsAndProjects`, `atlassianUserAssignedJiraWorkItems`,
                `atlassianUserReportedJiraWorkItems`, `jiraSpaceWorkItems`). Live Jira &amp; Confluence data is bridged automatically.
              </div>
            )}
          </div>
        )}

        {selectedNode === 'batch' && (
          <div>
            <strong>Batch Traceability Node: {batch?.id}</strong>
            <ul className="mini-list" style={{ marginTop: 6 }}>
              <li>Product: {batch?.productName} • Supplier: {batch?.supplier}</li>
              <li>Route: {batch?.route} • Vehicle: {batch?.vehicleId}</li>
              <li>Smart Link URI: <span className="code-chip">{batch?.smartLinkUrl || `https://coldchain-command.app/lot/${batch?.id}`}</span></li>
            </ul>
          </div>
        )}

        {selectedNode === 'jira' && (
          <div>
            <strong>Linked &amp; Recent Jira Dispatches</strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              {issues.slice(0, 6).map((iss) => (
                <button
                  key={iss.key}
                  type="button"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: 11.5 }}
                  onClick={() => router.open(iss.webUrl || `/browse/${iss.key}`)}
                >
                  <span className="code-chip">{iss.key}</span> {iss.summary?.slice(0, 42)} ({iss.status})
                </button>
              ))}
              {issues.length === 0 && (
                <span style={{ color: '#5e6c84' }}>No Jira tickets created yet.</span>
              )}
            </div>
          </div>
        )}

        {selectedNode === 'hubs' && (
          <div>
            <strong>Downstream Receiving Hubs Affected by {batch?.id}</strong>
            <ul className="mini-list" style={{ marginTop: 6 }}>
              {hubs.map((hub) => {
                const isSlaPriority = priorityHubSet.has(hub.toLowerCase());
                return (
                  <li key={hub}>
                    <strong>{hub}</strong> —{' '}
                    {isSlaPriority
                      ? 'SLA PRIORITY (Flagged in Confluence SLA Matrix)'
                      : 'Downstream cold intake hub'}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {selectedNode === 'rovo' && (
          <div>
            <strong>ColdChain Commander (Rovo Agent) &amp; ColdChain Ops MCP</strong>
            <ul className="mini-list" style={{ marginTop: 6 }}>
              <li>Tools exposed: <span className="code-chip">inspect-batch-context</span>, <span className="code-chip">evaluate-thermal-risk</span>, <span className="code-chip">log-qr-telemetry</span>, <span className="code-chip">execute-contingency</span>, <span className="code-chip">publish-haccp-report</span></li>
              <li>
                Ask Rovo: <span className="code-chip">Assess cold-chain batch {batch?.id} and publish Confluence QA report</span>
                {onAskRovo && batch?.id && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '2px 8px', fontSize: 11, marginLeft: 8 }}
                    onClick={() => onAskRovo(`Assess cold-chain batch ${batch.id} and publish Confluence QA report`)}
                  >
                    Open in Rovo ↗
                  </button>
                )}
              </li>
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
