import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

export default function QrScannerModal({ open, defaultBatchId, onClose, onSubmitScan }) {
  const [qrInput, setQrInput] = useState(`coldchain://lot/${defaultBatchId || 'LOT-MX-402'}`);
  const [temperatureC, setTemperatureC] = useState('6.8');
  const [checkpoint, setCheckpoint] = useState('CDMX Receiving Dock B');
  const [notes, setNotes] = useState('Physical QR badge scan at dock bay');
  const [scanStatus, setScanStatus] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);

  useEffect(() => {
    if (open) {
      setScanStatus('');
      if (defaultBatchId) {
        setQrInput(`coldchain://lot/${defaultBatchId}`);
      }
    }
  }, [open, defaultBatchId]);

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  if (!open) return null;

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScanStatus('Decoding QR image locally...');
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height);
      if (code?.data) {
        setQrInput(code.data);
        setScanStatus(`Decoded QR payload: ${code.data}`);
      } else {
        setScanStatus('No QR code detected in image. Try a sharper PNG/JPG or enter the batch code below.');
      }
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  };

  const startCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanStatus('Webcam API unavailable in this browser context. Upload a QR PNG or paste payload below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCameraActive(true);
      setScanStatus('Point a QR label at your camera...');
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);

      const scanFrame = () => {
        if (!streamRef.current || !videoRef.current) return;
        const video = videoRef.current;
        if (video.readyState === video.HAVE_ENOUGH_DATA) {
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(data.data, data.width, data.height);
          if (code?.data) {
            setQrInput(code.data);
            setScanStatus(`Camera captured QR: ${code.data}`);
            stopCamera();
            return;
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      setScanStatus('Camera access was blocked by iframe/browser policy. Upload the downloaded QR PNG or use manual input.');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmitScan({
        qrInput,
        temperatureC: temperatureC === '' ? undefined : Number(temperatureC),
        checkpoint,
        notes
      });
      stopCamera();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="card-header">
          <h3 className="card-title">QR Field Scanner &amp; Telemetry Checkpoint</h3>
          <button type="button" className="btn" onClick={() => { stopCamera(); onClose(); }}>
            Close
          </button>
        </div>

        <div className="action-row" style={{ marginBottom: 10 }}>
          <label className="btn btn-primary" style={{ display: 'inline-block' }}>
            Upload QR Label Image (.png/.jpg)
            <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImageUpload} />
          </label>
          {!cameraActive ? (
            <button type="button" className="btn" onClick={startCamera}>
              Use Camera
            </button>
          ) : (
            <button type="button" className="btn btn-danger" onClick={stopCamera}>
              Stop Camera
            </button>
          )}
        </div>

        {cameraActive && (
          <video ref={videoRef} style={{ width: '100%', borderRadius: 8, marginBottom: 8, background: '#000' }} muted playsInline />
        )}

        {scanStatus && (
          <div className="toast" style={{ marginBottom: 10 }}>
            {scanStatus}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>QR Payload / Batch ID</label>
            <input
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              placeholder="coldchain://lot/LOT-MX-402 or LOT-MX-402"
              required
            />
          </div>

          <div className="action-row" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setTemperatureC('2.9');
                setNotes('Nominal dock arrival check');
              }}
            >
              Preset: Nominal (2.9°C)
            </button>
            <button
              type="button"
              className="btn btn-warning"
              onClick={() => {
                setTemperatureC('6.6');
                setNotes('Elevated trailer temp at highway gate');
              }}
            >
              Preset: Warning (6.6°C)
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setTemperatureC('8.9');
                setNotes('Critical reefer failure — breach detected on arrival');
              }}
            >
              Preset: Critical Breach (8.9°C)
            </button>
          </div>

          <div className="field">
            <label>Measured Temperature (°C) — leave blank for read-only lookup</label>
            <input
              type="number"
              step="0.1"
              value={temperatureC}
              onChange={(e) => setTemperatureC(e.target.value)}
              placeholder="e.g. 6.8"
            />
          </div>

          <div className="field">
            <label>Checkpoint / Dock Location</label>
            <input value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)} />
          </div>

          <div className="field">
            <label>Inspection Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="action-row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Processing...' : 'Submit QR Scan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
