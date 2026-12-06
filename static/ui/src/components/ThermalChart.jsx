import React from 'react';

export default function ThermalChart({ batch }) {
  const readings = batch?.telemetry || [];
  const risk = batch?.risk;
  if (!risk || readings.length === 0) {
    return <div style={{ color: '#5e6c84', padding: 12 }}>No telemetry readings yet.</div>;
  }

  const w = 520;
  const h = 185;
  const padL = 38;
  const padR = 16;
  const padT = 16;
  const padB = 28;

  const temps = readings.map((r) => Number(r.temperatureC));
  const minY = Math.min(risk.minTempC - 2, ...temps) - 0.5;
  const maxY = Math.max(risk.criticalTempC + 1.5, ...temps) + 0.5;
  const spanY = Math.max(2, maxY - minY);

  const mapX = (i) => {
    if (readings.length === 1) return padL + (w - padL - padR) / 2;
    return padL + (i / (readings.length - 1)) * (w - padL - padR);
  };
  const mapY = (t) => h - padB - ((t - minY) / spanY) * (h - padT - padB);

  const ySafeTop = mapY(risk.maxTempC);
  const ySafeBottom = mapY(risk.minTempC);
  const yCritical = mapY(risk.criticalTempC);

  const points = readings.map((r, i) => `${mapX(i).toFixed(1)},${mapY(r.temperatureC).toFixed(1)}`).join(' ');

  return (
    <div>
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
        <text x={padL + 4} y={ySafeTop + 11} fontSize="9.5" fill="#1f845a" fontWeight="600">
          HACCP Safe Band ({risk.minTempC}°C – {risk.maxTempC}°C)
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
        <text x={w - padR - 4} y={yCritical - 4} textAnchor="end" fontSize="9.5" fill="#c9372c" fontWeight="600">
          Critical {risk.criticalTempC}°C
        </text>

        {/* Axes */}
        <line x1={padL} x2={padL} y1={padT} y2={h - padB} stroke="#dfe1e6" />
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
          const labelStep = readings.length <= 6 ? 1 : Math.ceil(readings.length / 5);
          const showXLabel = idx === 0 || idx === readings.length - 1 || idx % labelStep === 0;
          return (
            <g key={`${r.timestamp}-${idx}`}>
              <circle cx={cx} cy={cy} r="4.5" fill={color} stroke="#fff" strokeWidth="1.5">
                <title>{`${r.checkpoint}: ${r.temperatureC}°C (${r.notes})`}</title>
              </circle>
              <text x={cx} y={cy - 8} textAnchor="middle" fontSize="9.5" fill="#172b4d" fontWeight="600">
                {r.temperatureC.toFixed(1)}°
              </text>
              {showXLabel && (
                <text x={cx} y={h - 10} textAnchor="middle" fontSize="9" fill="#5e6c84">
                  {r.checkpoint.slice(0, 10)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
