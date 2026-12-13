import React from 'react';

function shortenCheckpoint(label, maxLen = 13) {
  const raw = String(label || '').trim();
  if (raw.length <= maxLen) return raw;
  const words = raw.split(/\s+/);
  if (words.length >= 2 && `${words[0]} ${words[1]}`.length <= maxLen) {
    return `${words[0]} ${words[1]}`;
  }
  return `${raw.slice(0, maxLen - 1)}…`;
}

export default function ThermalChart({ batch }) {
  const readings = batch?.telemetry || [];
  const risk = batch?.risk;
  if (!risk || readings.length === 0) {
    return <div style={{ color: '#5e6c84', padding: 12 }}>No telemetry readings yet.</div>;
  }

  const w = 520;
  const h = 200;
  const padL = 42;
  const padR = 26;
  const padT = 24;
  const padB = 34;

  const temps = readings.map((r) => Number(r.temperatureC));
  const minY = Math.min(risk.minTempC - 1.5, ...temps) - 0.5;
  const maxY = Math.max(risk.criticalTempC + 1.8, ...temps) + 0.8;
  const spanY = Math.max(2, maxY - minY);

  const mapX = (i) => {
    if (readings.length === 1) return padL + (w - padL - padR) / 2;
    return padL + (i / (readings.length - 1)) * (w - padL - padR);
  };
  const mapY = (t) => h - padB - ((t - minY) / spanY) * (h - padT - padB);

  const ySafeTop = mapY(risk.maxTempC);
  const ySafeBottom = mapY(risk.minTempC);
  const yCritical = mapY(risk.criticalTempC);
  const safeTopTickY = Math.abs(ySafeTop - yCritical) < 12 ? ySafeTop + 6 : ySafeTop + 3;
  const safeBottomTickY = Math.abs(ySafeBottom - ySafeTop) < 12 ? ySafeBottom + 8 : ySafeBottom + 3;

  const points = readings.map((r, i) => `${mapX(i).toFixed(1)},${mapY(r.temperatureC).toFixed(1)}`).join(' ');

  return (
    <div>
      <div className="chart-legend">
        <span className="legend-item">
          <span className="legend-swatch" style={{ background: '#dcfff1', borderColor: '#1f845a' }} />
          HACCP Safe Band ({risk.minTempC}°C – {risk.maxTempC}°C)
        </span>
        <span className="legend-item">
          <span className="legend-dash" />
          Critical Ceiling ({risk.criticalTempC}°C)
        </span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {/* Safe HACCP temperature band */}
        <rect
          x={padL}
          y={ySafeTop}
          width={w - padL - padR}
          height={Math.max(4, ySafeBottom - ySafeTop)}
          fill="#dcfff1"
          opacity="0.85"
        />

        {/* Y-axis reference ticks */}
        <text x={padL - 6} y={safeBottomTickY} textAnchor="end" fontSize="9" fill="#5e6c84">
          {risk.minTempC}°
        </text>
        <text x={padL - 6} y={safeTopTickY} textAnchor="end" fontSize="9" fill="#1f845a" fontWeight="600">
          {risk.maxTempC}°
        </text>
        <text x={padL - 6} y={yCritical + 3} textAnchor="end" fontSize="9" fill="#c9372c" fontWeight="600">
          {risk.criticalTempC}°
        </text>

        {/* Critical ceiling line */}
        <line
          x1={padL}
          x2={w - padR}
          y1={yCritical}
          y2={yCritical}
          stroke="#c9372c"
          strokeDasharray="4 3"
          strokeWidth="1.2"
        />
        <text
          x={padL + 6}
          y={Math.max(12, yCritical - 6)}
          textAnchor="start"
          fontSize="9.5"
          fill="#c9372c"
          fontWeight="600"
          style={{ paintOrder: 'stroke', stroke: '#ffffff', strokeWidth: 3, strokeLinejoin: 'round' }}
        >
          Critical {risk.criticalTempC}°C
        </text>

        {/* Axes */}
        <line x1={padL} x2={padL} y1={padT - 8} y2={h - padB} stroke="#dfe1e6" />
        <line x1={padL} x2={w - padR} y1={h - padB} y2={h - padB} stroke="#dfe1e6" />

        {/* Temperature curve */}
        {readings.length > 1 && (
          <polyline fill="none" stroke="#0c66e4" strokeWidth="2.5" strokeLinejoin="round" points={points} />
        )}

        {/* Data points */}
        {readings.map((r, idx) => {
          const cx = mapX(idx);
          const cy = mapY(r.temperatureC);
          const isCritical = r.temperatureC >= risk.criticalTempC;
          const isWarn = r.temperatureC > risk.maxTempC || r.temperatureC < risk.minTempC;
          const color = isCritical ? '#c9372c' : isWarn ? '#d97706' : '#1f845a';
          const labelStep = readings.length <= 5 ? 1 : Math.ceil(readings.length / 4);
          const showXLabel = idx === 0 || idx === readings.length - 1 || idx % labelStep === 0;
          const xAnchor =
            readings.length > 1
              ? idx === 0
                ? 'start'
                : idx === readings.length - 1
                  ? 'end'
                  : 'middle'
              : 'middle';
          const placeBelow = cy - 12 < padT + 4 || (Math.abs(cy - yCritical) <= 10 && r.temperatureC < risk.criticalTempC);
          const labelY = placeBelow ? cy + 14 : cy - 8;
          const tempAnchor =
            readings.length > 1 && idx === readings.length - 1 ? 'end' : readings.length > 1 && idx === 0 ? 'start' : 'middle';
          const tempX =
            tempAnchor === 'end' ? cx + 6 : tempAnchor === 'start' ? cx - 6 : cx;
          return (
            <g key={`${r.timestamp}-${idx}`}>
              <circle cx={cx} cy={cy} r="4.5" fill={color} stroke="#fff" strokeWidth="1.5">
                <title>{`${r.checkpoint}: ${r.temperatureC}°C (${r.notes})`}</title>
              </circle>
              <text
                x={tempX}
                y={labelY}
                textAnchor={tempAnchor}
                fontSize="9.5"
                fill="#172b4d"
                fontWeight="600"
                style={{ paintOrder: 'stroke', stroke: '#ffffff', strokeWidth: 3, strokeLinejoin: 'round' }}
              >
                {r.temperatureC.toFixed(1)}°
              </text>
              {showXLabel && (
                <text x={cx} y={h - 12} textAnchor={xAnchor} fontSize="9" fill="#5e6c84">
                  <title>{r.checkpoint}</title>
                  {shortenCheckpoint(r.checkpoint)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
