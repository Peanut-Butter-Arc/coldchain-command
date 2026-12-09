import React, { useEffect, useState } from 'react';

const nextLotId = () => `LOT-NEW-${Math.floor(100 + Math.random() * 899)}`;

export default function CreateBatchModal({ open, onClose, onCreate }) {
  const [id, setId] = useState(nextLotId);
  const [productName, setProductName] = useState('Fresh Mozzarella & Cream Cases (600 kg)');
  const [category, setCategory] = useState('DAIRY_FRESH');
  const [supplier, setSupplier] = useState('ColdLink Express');
  const [route, setRoute] = useState('Puebla Cold Hub -> CDMX Central Kitchen');
  const [destinationHubs, setDestinationHubs] = useState('Kitchen-Roma-01, Kitchen-SantaFe-02');
  const [vehicleId, setVehicleId] = useState('REEFER-TRUCK-18');
  const [valueUsd, setValueUsd] = useState('6500');
  const [initialTempC, setInitialTempC] = useState('2.6');
  const [checkpoint, setCheckpoint] = useState('Origin Loading Bay');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setId(nextLotId());
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onCreate({
        id,
        productName,
        category,
        supplier,
        route,
        destinationHubs,
        vehicleId,
        valueUsd: Number(valueUsd),
        initialTempC: Number(initialTempC),
        checkpoint
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="card-header">
          <h3 className="card-title">Register New Cold-Chain Lot &amp; Generate QR</h3>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Batch ID</label>
            <input value={id} onChange={(e) => setId(e.target.value)} required />
          </div>
          <div className="field">
            <label>Product &amp; Quantity</label>
            <input value={productName} onChange={(e) => setProductName(e.target.value)} required />
          </div>
          <div className="field">
            <label>HACCP / GDP Category</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="DAIRY_FRESH">Fresh Dairy &amp; Creamery (0.0°C – 4.0°C)</option>
              <option value="PROTEIN_CHILLED">Chilled Protein &amp; Poultry (-1.5°C – 3.0°C)</option>
              <option value="PRODUCE_CRISPY">Fresh Produce &amp; Greens (1.0°C – 6.0°C)</option>
              <option value="COLD_PHARMA">Biologics &amp; Cold Pharma (2.0°C – 8.0°C)</option>
            </select>
          </div>
          <div className="field">
            <label>Supplier</label>
            <input value={supplier} onChange={(e) => setSupplier(e.target.value)} />
          </div>
          <div className="field">
            <label>Route</label>
            <input value={route} onChange={(e) => setRoute(e.target.value)} />
          </div>
          <div className="field">
            <label>Affected Destination Hubs (comma-separated)</label>
            <input value={destinationHubs} onChange={(e) => setDestinationHubs(e.target.value)} />
          </div>
          <div className="field-row-2">
            <div className="field">
              <label>Vehicle / Reefer Unit</label>
              <input value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} />
            </div>
            <div className="field">
              <label>Cargo Value (USD)</label>
              <input
                type="number"
                min="100"
                step="50"
                value={valueUsd}
                onChange={(e) => setValueUsd(e.target.value)}
                required
              />
            </div>
          </div>
          <div className="field-row-2">
            <div className="field">
              <label>Initial Temperature (°C)</label>
              <input
                type="number"
                step="0.1"
                value={initialTempC}
                onChange={(e) => setInitialTempC(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Origin Checkpoint</label>
              <input value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)} />
            </div>
          </div>
          <div className="action-row" style={{ justifyContent: 'flex-end' }}>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating...' : 'Register Lot & Generate QR'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
