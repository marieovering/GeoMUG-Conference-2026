'use client';

import { useCallback, useEffect, useState } from 'react';
import { THEME, tileStyle } from '../../config/theme';
import * as api from '../../config/api';

const { colors } = THEME;

const HOME_TOP = { label: 'Add Operator', view: 'operator', bg: colors.color3, fg: colors.tile };
const HOME_BOTTOM = { label: 'Add Vehicle', view: 'vehicle', bg: colors.color1, fg: '#ffffff' };

const CAPABILITIES = [
  { key: 'has_plow', label: 'Plow' },
  { key: 'has_rock_salt', label: 'Rock salt' },
  { key: 'has_salt_brine', label: 'Salt brine' },
  { key: 'has_chlorides', label: 'Chlorides' },
];

const NO_CAPS = { has_plow: false, has_rock_salt: false, has_salt_brine: false, has_chlorides: false };

export default function DispatchWidget({ refreshKey, onChanged }) {
  const [view, setView] = useState('home'); // 'home', 'vehicle' or 'operator'

  const [vehicleName, setVehicleName] = useState('');
  const [caps, setCaps] = useState(NO_CAPS);

  const [operatorName, setOperatorName] = useState('');
  const [operatorCode, setOperatorCode] = useState('');
  const [assignedTo, setAssignedTo] = useState(''); // '' means any vehicle

  const [vehicles, setVehicles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { kind: 'ok' | 'error', text }

  const loadVehicles = useCallback(async () => {
    try {
      setVehicles(await api.getAllVehicles());
    } catch (e) {
      setMessage({ kind: 'error', text: `Couldn't load vehicles: ${e.message}` });
    }
  }, []);

  useEffect(() => {
    loadVehicles();
  }, [loadVehicles, refreshKey]);

  const canSubmit = view === 'vehicle' ? vehicleName.trim() : operatorName.trim() && operatorCode.trim();

  // The "Added ..." note on the Home screen goes away by itself after a few seconds.
  useEffect(() => {
    if (view !== 'home' || !message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [view, message]);

  function open(next) {
    setMessage(null);
    setView(next);
  }

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      let text;
      if (view === 'vehicle') {
        const v = await api.addVehicle({ vehicle_name: vehicleName.trim(), ...caps });
        text = `Added ${v.vehicle_name}`;
        setVehicleName('');
        setCaps(NO_CAPS);
      } else {
        const o = await api.addOperator({
          name: operatorName.trim(),
          operator_code: operatorCode.trim(),
          assigned_to: assignedTo === '' ? null : Number(assignedTo),
        });
        text = `Added ${o.name}`;
        setOperatorName('');
        setOperatorCode('');
        setAssignedTo('');
      }
      setMessage({ kind: 'ok', text });
      setView('home');
      onChanged?.(); 
    } catch (e) {
      setMessage({ kind: 'error', text: e.message }); 
    } finally {
      setBusy(false);
    }
  }

  if (view === 'home') {
    return (
      <div style={styles.home}>
        {[HOME_TOP, HOME_BOTTOM].map((h) => (
          <button key={h.view} onClick={() => open(h.view)} style={{ ...styles.half, background: h.bg, color: h.fg }}>
            <span style={styles.halfLabel}>{h.label}</span>
            <span style={styles.halfArrow}>→</span>
          </button>
        ))}
        {message && (
          <div style={{ ...styles.toast, color: message.kind === 'error' ? colors.error : colors.textOnDark }}>
            {message.text}
          </div>
        )}
      </div>
    );
  }

  // Vehicle or Operator form
  return (
    <div style={styles.root}>
      <style>{textNameStyle}</style>
      <div style={styles.fields}>
        {view === 'vehicle' && (
          <>
            <input
              value={vehicleName}
              onChange={(e) => setVehicleName(e.target.value)}
              placeholder="Name"
              style={styles.control}
            />
            <div style={styles.toggleGrid}>
              {CAPABILITIES.map((c) => (
                <Toggle
                  key={c.key}
                  label={c.label}
                  on={caps[c.key]}
                  onChange={(on) => setCaps({ ...caps, [c.key]: on })}
                />
              ))}
            </div>
          </>
        )}

        {view === 'operator' && (
          <>
            <input
              value={operatorName}
              onChange={(e) => setOperatorName(e.target.value)}
              placeholder="Name"
              style={styles.control}
            />
            <input
              value={operatorCode}
              onChange={(e) => setOperatorCode(e.target.value)}
              placeholder="Operator code"
              style={styles.control}
            />
            <label style={styles.inline}>
              <span style={styles.inlineLabel}>Assigned to</span>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                style={{ ...styles.control, ...styles.select }}
              >
                <option value="">Any</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    {v.vehicle_name}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      {message?.kind === 'error' && <div style={styles.error}>{message.text}</div>}

      <div style={styles.footerRow}>
        <button type="button" onClick={() => open('home')} aria-label="Back" style={styles.back}>
          ←
        </button>
        <button
          onClick={submit}
          disabled={!canSubmit || busy}
          style={{ ...styles.submit, opacity: !canSubmit || busy ? 0.6 : 1 }}
        >
          {busy ? 'Working…' : view === 'vehicle' ? 'Add vehicle' : 'Add operator'}
        </button>
      </div>
    </div>
  );
}
function Toggle({ label, on, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} style={styles.toggle}>
      <span style={{ ...styles.track, background: on ? colors.color7 : colors.tile }}>
        <span style={{ ...styles.knob, left: on ? 14 : 2 }} />
      </span>
      {label}
    </button>
  );
}

const chevron =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'><path d='M1 1l5 5 5-5' stroke='%23A9B0AC' stroke-width='2' fill='none' stroke-linecap='round'/></svg>\")";


const textNameStyle = `
  input::placeholder {
    color: #FFFFFF;
    opacity: 1;
  }
`;

const styles = {
  root: {
    ...tileStyle,
    background: colors.tile,
    color: colors.textOnDark,
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    overflow: 'auto', // scrolls instead of clipping when the tile is short
  },
  fields: { flex: 1, display: 'flex', flexDirection: 'column', gap: 8 },
  control: {
    width: '100%',
    boxSizing: 'border-box',
    height: 34,
    background: colors.darkRaised,
    color: colors.textOnDark,
    border: 'none',
    borderRadius: 14,
    padding: '0 14px',
    fontSize: 13,
  },
  select: {
    appearance: 'none',
    WebkitAppearance: 'none',
    background: `${colors.darkRaised} ${chevron} no-repeat right 14px center`,
    paddingRight: 34,
    cursor: 'pointer',
  },
  inline: { 
    display: 'flex', 
    alignItems: 'center', 
    gap: 8 
  },
  inlineLabel: { 
    fontSize: 12, 
    color: colors.mutedOnDark, 
    whiteSpace: 'nowrap', 
    paddingLeft: 4 
  },
  toggleGrid: { 
    display: 'grid', 
    gridTemplateColumns: '1fr 1fr', 
    gap: 6 
  },
  toggle: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    height: 30,
    padding: '0 10px',
    background: colors.darkRaised,
    color: colors.textOnDark,
    border: 'none',
    borderRadius: 999,
    fontSize: 12.5,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  track: { position: 'relative', width: 26, height: 14, borderRadius: 7, flexShrink: 0 },
  knob: { position: 'absolute', top: 2, width: 10, height: 10, borderRadius: 5, background: colors.color2 },
  home: { ...tileStyle, display: 'flex', flexDirection: 'column' },
  half: {
    flex: 1,
    border: 'none',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  halfLabel: { fontSize: 22, fontWeight: 700 },
  halfArrow: { fontSize: 18 },
  toast: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    background: colors.tile,
    padding: '6px 14px',
    borderRadius: 999,
    fontSize: 12,
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
  },
  footerRow: { display: 'flex', gap: 8, flexShrink: 0 },
  back: {
    width: 36,
    height: 36,
    flexShrink: 0,
    border: 'none',
    borderRadius: '50%',
    background: colors.darkRaised,
    color: colors.textOnDark,
    fontSize: 16,
    cursor: 'pointer',
  },
  error: { fontSize: 12, color: colors.error, paddingLeft: 4 },
  submit: {
    border: 'none',
    borderRadius: 999,
    background: colors.color3,
    color: colors.text,
    height: 36,
    flex: 1,
    flexShrink: 0,
    fontSize: 14,
    fontWeight: 700,
    cursor: 'pointer',
  },
};
