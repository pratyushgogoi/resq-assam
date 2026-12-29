import { useEffect, useState } from 'react';
import { X, MessageSquare, Send, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { FloodReport, Language } from '../types';
import { t } from '../lib/i18n';
import { parseSmsCode } from '../lib/smsProtocol';

interface SmsSimulatorModalProps {
  open: boolean;
  lang: Language;
  districtsGeoJson: GeoJSON.FeatureCollection | null;
  prefillCode?: string;
  onClose: () => void;
  onInjectReport: (report: FloodReport) => void;
}

const EXAMPLES = [
  { label: 'Waist Water (Dibrugarh)', code: 'FLD W 3 27.4728 94.9120 Chowkidingee crossing' },
  { label: 'SOS 6 People (Maijan)', code: 'FLD SOS 6 27.4920 94.9305 Need boat near embankment' },
  { label: 'Blocked Road (Full)', code: 'FLD B 2 27.4775 94.9225 Tree blocking lane' },
  { label: 'Safe Zone (Cap 90)', code: 'FLD S 90 27.4680 94.9080 High school hall open' }
];

export function SmsSimulatorModal({
  open,
  lang,
  districtsGeoJson,
  prefillCode,
  onClose,
  onInjectReport
}: SmsSimulatorModalProps) {
  const [rawSms, setRawSms] = useState(EXAMPLES[0].code);
  const [error, setError] = useState<string | null>(null);
  const [lastParsed, setLastParsed] = useState<FloodReport | null>(null);

  useEffect(() => {
    if (prefillCode) {
      setRawSms(prefillCode);
      setError(null);
      setLastParsed(null);
    }
  }, [prefillCode]);

  if (!open) return null;

  const preview = parseSmsCode(rawSms, districtsGeoJson);

  const handleSend = () => {
    const res = parseSmsCode(rawSms, districtsGeoJson);
    if (!res.ok || !res.report) {
      setError(res.error ?? 'Failed to parse SMS.');
      setLastParsed(null);
      return;
    }
    setError(null);
    setLastParsed(res.report);
    onInjectReport(res.report);
  };

  return (
    <div className="panel-backdrop" role="dialog" aria-modal="true" aria-label={t(lang, 'smsSimTitle')}>
      <div className="panel-sheet">
        <div className="panel-header">
          <h3>
            <MessageSquare size={20} /> {t(lang, 'smsSimTitle')}
          </h3>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label={t(lang, 'close')}>
            <X size={20} />
          </button>
        </div>

        <div className="panel-body">
          <div className="callout callout-white" style={{ fontSize: '0.84rem' }}>
            {t(lang, 'smsSimHint')}
            <div style={{ marginTop: 6, opacity: 0.85, fontSize: '0.78rem' }}>
              Format: <code>FLD &lt;W|B|S|SOS&gt; &lt;VALUE&gt; &lt;LAT&gt; &lt;LNG&gt; [NOTE]</code>
              <br />W: 1=ankle, 2=knee, 3=waist, 4=above head · B: 1=partial, 2=full
            </div>
          </div>

          <div>
            <span className="field-label">Quick Presets</span>
            <div className="row-gap">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  className="pill-btn"
                  style={{ fontSize: '0.74rem' }}
                  onClick={() => {
                    setRawSms(ex.code);
                    setError(null);
                    setLastParsed(null);
                  }}
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="sms-input">
              Incoming SMS Payload
            </label>
            <textarea
              id="sms-input"
              className="textarea code-block"
              style={{ minHeight: 82 }}
              value={rawSms}
              onChange={(e) => {
                setRawSms(e.target.value);
                setError(null);
              }}
            />
          </div>

          {/* Live parse preview */}
          {preview.ok && preview.report ? (
            <div className="card card-highlight">
              <div className="row-between">
                <span className="badge badge-cyan">VALID SMS CODE</span>
                <span style={{ fontSize: '0.75rem' }}>{preview.report.district}</span>
              </div>
              <div style={{ fontSize: '0.84rem' }}>
                Type: <strong>{preview.report.type.toUpperCase()}</strong>
                {preview.report.waterSeverity && ` · Depth: ${preview.report.waterSeverity}`}
                {preview.report.roadBlockedLevel && ` · Block: ${preview.report.roadBlockedLevel}`}
                {preview.report.peopleCount && ` · People/Cap: ${preview.report.peopleCount}`}
              </div>
              <div style={{ fontSize: '0.78rem', opacity: 0.85 }}>
                GPS: {preview.report.lat.toFixed(4)}, {preview.report.lng.toFixed(4)} · Note: {preview.report.note}
              </div>
            </div>
          ) : (
            <div className="callout">
              <AlertTriangle size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
              {error || preview.error}
            </div>
          )}

          <button type="button" className="cta-btn cta-primary" onClick={handleSend} style={{ width: '100%' }}>
            <Send size={18} /> {t(lang, 'parseAndDrop')}
          </button>

          {lastParsed && (
            <div className="row-gap" style={{ color: '#00E5FF', fontSize: '0.85rem', fontWeight: 700 }}>
              <CheckCircle2 size={16} /> Pin added to map from SMS ({lastParsed.id}). Close to inspect!
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
