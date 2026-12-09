import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export default function QrBadgeCard({ batch, webhookUrl, batchToken, webhookToken }) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [mode, setMode] = useState('app');
  const [webhookPreset, setWebhookPreset] = useState('lookup');
  const [copiedType, setCopiedType] = useState('');

  const scopedToken = batchToken || webhookToken || '';
  const tokenParam = scopedToken ? `token=${encodeURIComponent(scopedToken)}&` : '';
  const tempParam =
    webhookPreset === 'critical'
      ? '&temp=8.6'
      : webhookPreset === 'nominal'
        ? '&temp=2.9'
        : '';
  const liveWebhookLink = webhookUrl
    ? `${webhookUrl}?${tokenParam}lot=${encodeURIComponent(batch?.id || '')}${tempParam}&cp=Mobile-QR-Scan`
    : '';
  const smartLinkUrl = batch?.smartLinkUrl || `https://coldchain-command.app/lot/${batch?.id || ''}`;
  const payloadValue = mode === 'webhook' && liveWebhookLink ? liveWebhookLink : batch?.qrUri || '';

  useEffect(() => {
    let active = true;
    if (!payloadValue) return;
    QRCode.toDataURL(payloadValue, {
      width: 240,
      margin: 1,
      color: { dark: '#172b4d', light: '#ffffff' }
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [payloadValue]);

  if (!batch) return null;

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `${batch.id}-coldchain-qr.png`;
    link.click();
  };

  const copyText = async (type, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(''), 2000);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const curlCmd = webhookUrl
    ? `curl -X POST "${webhookUrl}" -H "Content-Type: application/json" -H "x-coldchain-token: ${scopedToken}" -d "{\\"batchId\\":\\"${batch.id}\\",\\"temperatureC\\":8.6,\\"checkpoint\\":\\"IoT-Dock-Sensor\\"}"`
    : '';

  return (
    <div className="qr-box">
      <div className="kpi-label" style={{ marginBottom: 6 }}>
        Traceability QR Label
      </div>

      {webhookUrl && (
        <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
          <button
            type="button"
            className={`btn ${mode === 'app' ? 'btn-primary' : ''}`}
            style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
            onClick={() => setMode('app')}
          >
            App QR
          </button>
          <button
            type="button"
            className={`btn ${mode === 'webhook' ? 'btn-primary' : ''}`}
            style={{ flex: 1, padding: '4px 6px', fontSize: 11 }}
            onClick={() => setMode('webhook')}
          >
            Live Webhook QR
          </button>
        </div>
      )}

      {mode === 'webhook' && webhookUrl && (
        <select
          value={webhookPreset}
          onChange={(e) => setWebhookPreset(e.target.value)}
          style={{
            width: '100%',
            marginBottom: 8,
            padding: '4px 6px',
            fontSize: 11,
            borderRadius: 6,
            border: '1px solid #dfe1e6'
          }}
        >
          <option value="lookup">QR Mode: Status Ping (Safe)</option>
          <option value="nominal">QR Mode: Log Nominal (2.9°C)</option>
          <option value="critical">QR Mode: Simulate Breach (8.6°C)</option>
        </select>
      )}

      {qrDataUrl ? <img src={qrDataUrl} alt={`QR for ${batch.id}`} /> : <div>Generating QR...</div>}

      <div
        className="code-chip"
        style={{
          display: 'block',
          marginBottom: 6,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap'
        }}
        title={payloadValue}
      >
        {mode === 'webhook' ? 'Batch-Scoped HTTPS Intake QR' : batch.qrUri}
      </div>

      <div style={{ fontSize: 11, color: '#5e6c84', marginBottom: 8 }}>
        Vehicle: {batch.vehicleId} • Band: {batch.risk?.minTempC}°C to {batch.risk?.maxTempC}°C
      </div>

      <button type="button" className="btn" style={{ width: '100%', marginBottom: 6 }} onClick={handleDownload}>
        Download QR Label (.png)
      </button>

      <button
        type="button"
        className="btn"
        style={{ width: '100%', fontSize: 11, marginBottom: 6 }}
        onClick={() => copyText('smartlink', smartLinkUrl)}
      >
        {copiedType === 'smartlink' ? 'Copied Smart Link URL!' : 'Copy Teamwork Graph Smart Link'}
      </button>

      {webhookUrl && (
        <button
          type="button"
          className="btn"
          style={{ width: '100%', fontSize: 11 }}
          onClick={() => copyText('curl', curlCmd)}
        >
          {copiedType === 'curl' ? 'Copied IoT Webhook cURL!' : 'Copy Live IoT Webhook cURL'}
        </button>
      )}
    </div>
  );
}
