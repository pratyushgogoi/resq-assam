import { useEffect, useRef } from 'react';
import {
  Map as MapIcon,
  PlusCircle,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  X,
  TrendingUp,
  TrendingDown,
  Minus,
  Phone,
  Waves,
  ArrowDown,
  ExternalLink
} from 'lucide-react';
import type { Language, RiverStation } from '../types';
import { t } from '../lib/i18n';
import { getStationStatus } from '../lib/waterLevels';

interface StartScreenPopupProps {
  open: boolean;
  scrollToLevelsTrigger?: number;
  lang: Language;
  stations: RiverStation[];
  liveEnriched: boolean;
  onClose: () => void;
  onOpenMap: () => void;
  onReport: () => void;
  onNeedHelp: () => void;
}

/**
 * Closable Start Screen / Home page featuring the looping Skylight Fish Swarm
 * video background (with poster fallback for instant paint & offline use).
 * First screen shows title + 3 buttons + scroll hint; water levels and credit sit below.
 */
export function StartScreenPopup({
  open,
  scrollToLevelsTrigger = 0,
  lang,
  stations,
  liveEnriched,
  onClose,
  onOpenMap,
  onReport,
  onNeedHelp
}: StartScreenPopupProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const levelsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (scrollToLevelsTrigger > 0) {
      setTimeout(() => {
        levelsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else if (overlayRef.current) {
      overlayRef.current.scrollTop = 0;
    }
    const vid = videoRef.current;
    if (vid) {
      vid.play().catch(() => {
        // Autoplay may be blocked in strict environments; poster still shows cleanly.
      });
    }
  }, [open, scrollToLevelsTrigger]);

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      className="start-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="ResQ Home Screen"
    >
      <video
        ref={videoRef}
        className="bg-video"
        src="/media/skylight-fish-swarm.mp4"
        poster="/media/skylight-fish-swarm.webp"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        aria-hidden="true"
      />
      <div className="bg-video-scrim" aria-hidden="true" />

      <div className="start-scroll-shell">
        {/* First screen: Title + Water Animation + 3 Buttons + Scroll Hint */}
        <section className="start-hero-screen">
          <div className="start-card start-hero-card">
            <div className="start-hero-top">
              <div className="row-gap">
                <span className="badge badge-cyan">
                  <Waves size={12} /> {t(lang, 'pilotDistrict')}
                </span>
                <a href="tel:112" className="badge badge-white" style={{ textDecoration: 'none' }}>
                  <Phone size={12} /> 112
                </a>
              </div>
              <button
                type="button"
                className="icon-close-btn"
                onClick={onClose}
                aria-label={t(lang, 'close')}
                title={t(lang, 'close')}
              >
                <X size={22} />
              </button>
            </div>

            <div className="start-brand-center">
              <h1 className="start-title">
                Res<span>Q</span>
              </h1>
              <p className="start-subtitle">{t(lang, 'tagline')}</p>
            </div>

            {/* Level 1: Report (centred, slightly bigger) | Level 2: Open Assam Map & Need Help (side by side, equal size) */}
            <div className="start-cta-pyramid">
              <button type="button" className="cta-btn cta-primary cta-report-hero" onClick={onReport}>
                <PlusCircle size={22} /> {t(lang, 'report')}
              </button>

              <div className="start-cta-row2">
                <button type="button" className="cta-btn cta-secondary cta-pair-btn" onClick={onOpenMap}>
                  <MapIcon size={18} /> <span>{t(lang, 'openAssamMap')}</span>
                </button>
                <button type="button" className="cta-btn cta-sos cta-pair-btn" onClick={onNeedHelp}>
                  <AlertTriangle size={18} /> <span>{t(lang, 'needHelp')}</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              className="scroll-hint-btn"
              onClick={() => levelsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              <span>{t(lang, 'scrollForWaterLevels')}</span>
              <ArrowDown size={15} />
            </button>
          </div>
        </section>

        {/* Second section (below the fold): Assam River Water Levels */}
        <section ref={levelsRef} id="river-levels" className="start-levels-section">
          <div className="start-card">
            <div className="river-section-head">
              <h2>{t(lang, 'riverLevelsTitle')}</h2>
              <a
                href="https://ffs.india-water.gov.in/"
                target="_blank"
                rel="noopener noreferrer"
                className="cta-btn cta-primary"
                style={{ minHeight: 40, padding: '6px 14px', fontSize: '0.82rem' }}
              >
                <ExternalLink size={15} aria-hidden="true" /> Check official CWC levels
              </a>
            </div>

            {/* Large unambiguous banner required on the river levels section */}
            <div
              role="note"
              style={{
                margin: '6px 0 12px',
                padding: '12px 14px',
                borderRadius: 10,
                background: '#FFFFFF',
                color: '#000000',
                border: '2.5px solid #00E5FF',
                textAlign: 'center',
                fontFamily: 'var(--font-display)',
                fontSize: 'clamp(1rem, 3.8vw, 1.25rem)',
                fontWeight: 800,
                letterSpacing: '0.06em',
                textTransform: 'uppercase'
              }}
            >
              DEMO DATA, NOT REAL
            </div>

            <div className="wl-legend-row" aria-label="Water level status legend">
              <span className="wl-badge wl-badge-danger">
                <AlertOctagon size={12} aria-hidden="true" /> {t(lang, 'danger')}
              </span>
              <span className="wl-badge wl-badge-warning">
                <AlertTriangle size={12} aria-hidden="true" /> {t(lang, 'warning')}
              </span>
              <span className="wl-badge wl-badge-safe">
                <CheckCircle2 size={12} aria-hidden="true" /> {t(lang, 'safe')}
              </span>
            </div>

            <div className="river-grid">
              {stations.map((s) => {
                const status = getStationStatus(s);
                const pct = Math.min(
                  100,
                  Math.max(
                    12,
                    Math.round(
                      ((s.currentLevelM - (s.warningLevelM - 2.5)) /
                        (s.highestFloodM - (s.warningLevelM - 2.5))) *
                        100
                    )
                  )
                );
                return (
                  <div key={s.id} className={`river-card status-${status}`}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '100%',
                        marginBottom: 8,
                        padding: '4px 8px',
                        borderRadius: 6,
                        background: '#FFFFFF',
                        color: '#000000',
                        fontSize: '0.72rem',
                        fontWeight: 900,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase'
                      }}
                    >
                      DEMO DATA, NOT REAL
                    </div>
                    <div className="river-card-top">
                      <div>
                        <div className="river-name">{lang === 'as' ? s.riverAs : s.river}</div>
                        <div className="river-station">{lang === 'as' ? s.stationAs : s.station}</div>
                      </div>
                      <span className={`wl-badge wl-badge-${status}`}>
                        {status === 'danger' && <AlertOctagon size={12} aria-hidden="true" />}
                        {status === 'warning' && <AlertTriangle size={12} aria-hidden="true" />}
                        {status === 'safe' && <CheckCircle2 size={12} aria-hidden="true" />}
                        {t(lang, status)}
                      </span>
                    </div>
                    <div className="river-metrics">
                      <div className="river-level-num">{s.currentLevelM.toFixed(2)} m</div>
                      <div className="row-gap" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                        {s.trend === 'rising' && <TrendingUp size={14} />}
                        {s.trend === 'falling' && <TrendingDown size={14} />}
                        {s.trend === 'steady' && <Minus size={14} />}
                        <span>{t(lang, s.trend)}</span>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.72rem', opacity: 0.82 }}>
                      DL: {s.dangerLevelM.toFixed(2)} m · WL: {s.warningLevelM.toFixed(2)} m
                      {typeof s.dischargeCumecs === 'number' &&
                        ` · ${s.dischargeCumecs.toLocaleString()} m³/s`}
                      {s.source === 'demo' ? ' · DEMO' : ' · GloFAS'}
                    </div>
                    <div className="river-bar" aria-label={`Water level ${pct}% of highest flood`}>
                      <div className="river-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="row-between" style={{ marginTop: 14 }}>
              <p style={{ margin: 0, fontSize: '0.72rem', opacity: 0.82, lineHeight: 1.4, flex: 1 }}>
                {liveEnriched
                  ? 'River stage heights (m) above are DEMO DATA, NOT REAL. Always verify against official Central Water Commission (CWC) levels.'
                  : 'All river stage heights (m) above are DEMO DATA, NOT REAL. Always verify against official Central Water Commission (CWC) levels.'}
              </p>
              <a
                href="https://ffs.india-water.gov.in/"
                target="_blank"
                rel="noopener noreferrer"
                className="pill-btn pill-btn-cyan"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={14} aria-hidden="true" /> Check official CWC levels
              </a>
            </div>
          </div>
        </section>

        {/* Bottom Credit */}
        <footer className="start-credit">By- Pratyush Protim Gogoi</footer>
      </div>
    </div>
  );
}
