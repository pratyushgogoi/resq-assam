import { useState } from 'react';
import { X, Route, AlertTriangle, Clock, ShieldAlert, CheckCircle2, Eye } from 'lucide-react';
import type { ComputedRoute, FloodReport, Language, RoadGraph } from '../types';
import { t } from '../lib/i18n';
import { computeSosUrgencyScore } from '../lib/astar';

interface RoutePlannerProps {
  open: boolean;
  lang: Language;
  roadGraph: RoadGraph | null;
  reports: FloodReport[];
  activeRoute: ComputedRoute | null;
  showRoadGraph: boolean;
  onToggleRoadGraph: () => void;
  onClose: () => void;
  onCalculate: (config: {
    originLat: number;
    originLng: number;
    originLabel: string;
    mode: 'multi_sos' | 'single';
    singleTargetId?: string;
  }) => void;
  onClearRoute: () => void;
}

const DEPOTS = [
  { id: 'chowkidingee', label: 'Chowkidingee Relief Depot', lat: 27.4728, lng: 94.912 },
  { id: 'amch', label: 'AMCH Staging Hub', lat: 27.4602, lng: 94.9041 },
  { id: 'du', label: 'Dibrugarh University Camp', lat: 27.4508, lng: 94.8965 }
];

export function RoutePlanner({
  open,
  lang,
  roadGraph,
  reports,
  activeRoute,
  showRoadGraph,
  onToggleRoadGraph,
  onClose,
  onCalculate,
  onClearRoute
}: RoutePlannerProps) {
  const [depotId, setDepotId] = useState(DEPOTS[0].id);
  const [mode, setMode] = useState<'multi_sos' | 'single'>('multi_sos');
  const dibrugarhReports = reports.filter(
    (r) => r.status === 'active' && r.district === 'Dibrugarh' && (r.type === 'sos' || r.type === 'safe_zone')
  );
  const [singleTargetId, setSingleTargetId] = useState<string>(dibrugarhReports[0]?.id ?? '');

  if (!open) return null;

  const depot = DEPOTS.find((d) => d.id === depotId) ?? DEPOTS[0];
  const sosStops = reports
    .filter((r) => r.status === 'active' && r.district === 'Dibrugarh' && r.type === 'sos')
    .map((r) => ({ r, ...computeSosUrgencyScore(r, reports) }))
    .sort((a, b) => b.score - a.score);

  return (
    <div className="panel-backdrop" role="dialog" aria-modal="true" aria-label={t(lang, 'routeTitle')}>
      <div className="panel-sheet">
        <div className="panel-header">
          <h3>
            <Route size={20} /> {t(lang, 'routeTitle')}
          </h3>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label={t(lang, 'close')}>
            <X size={20} />
          </button>
        </div>

        <div className="panel-body">
          <div className="callout">
            <div className="row-gap" style={{ fontWeight: 800, color: '#00E5FF' }}>
              <ShieldAlert size={16} /> {t(lang, 'advisoryBadge')}
            </div>
            <div style={{ fontSize: '0.78rem', marginTop: 4, opacity: 0.9 }}>
              {roadGraph
                ? `Local OSM road graph loaded: ${roadGraph.nodes.length.toLocaleString()} nodes · ${roadGraph.edges.length.toLocaleString()} edges (${roadGraph.source}).`
                : 'Loading Dibrugarh OSM road graph...'}
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="origin-depot">
              {t(lang, 'originDepot')}
            </label>
            <select
              id="origin-depot"
              value={depotId}
              onChange={(e) => setDepotId(e.target.value)}
              className="select"
            >
              {DEPOTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label} ({d.lat.toFixed(4)}, {d.lng.toFixed(4)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="field-label">{t(lang, 'destinationMode')}</span>
            <div className="choice-grid">
              <button
                type="button"
                className={`choice-btn ${mode === 'multi_sos' ? 'selected' : ''}`}
                onClick={() => setMode('multi_sos')}
              >
                {t(lang, 'multiStopSos')}
              </button>
              <button
                type="button"
                className={`choice-btn ${mode === 'single' ? 'selected' : ''}`}
                onClick={() => setMode('single')}
              >
                {t(lang, 'singleDest')}
              </button>
            </div>
          </div>

          {mode === 'single' ? (
            <div>
              <label className="field-label" htmlFor="single-dest">
                Target Location (Dibrugarh)
              </label>
              <select
                id="single-dest"
                value={singleTargetId}
                onChange={(e) => setSingleTargetId(e.target.value)}
                className="select"
              >
                {dibrugarhReports.map((r) => (
                  <option key={r.id} value={r.id}>
                    [{r.type.toUpperCase()}] {r.locationLabel || r.id}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="card">
              <div className="field-label" style={{ marginBottom: 2 }}>
                Prioritised SOS Stops ({sosStops.length})
              </div>
              {sosStops.map(({ r, score }, idx) => (
                <div key={r.id} className="row-between" style={{ fontSize: '0.82rem', padding: '4px 0' }}>
                  <span>
                    <strong>#{idx + 1}</strong> {r.locationLabel || r.id} · {r.peopleCount ?? 1} people
                  </span>
                  <span className="badge badge-cyan">URG {score}</span>
                </div>
              ))}
            </div>
          )}

          <div className="row-gap">
            <button
              type="button"
              className="cta-btn cta-primary"
              style={{ flex: 1 }}
              disabled={!roadGraph}
              onClick={() => {
                onCalculate({
                  originLat: depot.lat,
                  originLng: depot.lng,
                  originLabel: depot.label,
                  mode,
                  singleTargetId: singleTargetId || dibrugarhReports[0]?.id
                });
                onClose();
              }}
            >
              <Route size={18} /> {t(lang, 'computeRoute')}
            </button>
            <button
              type="button"
              className={`pill-btn ${showRoadGraph ? 'active' : ''}`}
              style={{ minHeight: 54 }}
              onClick={onToggleRoadGraph}
              title="Toggle OSM road graph overlay"
            >
              <Eye size={16} /> Graph
            </button>
          </div>

          {activeRoute && (
            <div className="card card-highlight">
              <div className="row-between">
                <span className="badge badge-cyan">ADVISORY ROUTE</span>
                <span style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                  <Clock size={12} style={{ verticalAlign: -2 }} /> {t(lang, 'dataFreshness')}:{' '}
                  <strong>{activeRoute.dataFreshnessLabel}</strong>
                </span>
              </div>
              {activeRoute.ok ? (
                <>
                  <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                    <div className="stat-card">
                      <strong>{activeRoute.distanceKm} km</strong>
                      <span>{t(lang, 'distance')}</span>
                    </div>
                    <div className="stat-card">
                      <strong>~{activeRoute.estimatedMinutes} min</strong>
                      <span>{t(lang, 'estTime')}</span>
                    </div>
                    <div className="stat-card">
                      <strong>{activeRoute.hazardsAvoided.length}</strong>
                      <span>{t(lang, 'avoidedHazards')}</span>
                    </div>
                    <div className="stat-card">
                      <strong>{activeRoute.hazardsCrossedRisky.length}</strong>
                      <span>{t(lang, 'riskySegments')}</span>
                    </div>
                  </div>
                  <div className="row-between">
                    <span style={{ fontSize: '0.78rem', color: '#00E5FF', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <CheckCircle2 size={14} /> {t(lang, 'recalcNote')}
                    </span>
                    <button type="button" className="pill-btn" onClick={onClearRoute}>
                      Clear
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ fontSize: '0.86rem' }}>
                  <AlertTriangle size={15} style={{ verticalAlign: -2, marginRight: 5 }} />
                  {activeRoute.reason}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
