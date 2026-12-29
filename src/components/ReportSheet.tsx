import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  X,
  Waves,
  Ban,
  ShieldCheck,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  MapPin,
  Camera,
  MessageSquare,
  Copy,
  Send
} from 'lucide-react';
import type { FloodReport, Language, ReportType, UserRole, WaterSeverity } from '../types';
import { t } from '../lib/i18n';
import { buildSmsUri, encodeSmsCode, isSmsGatewayConfigured } from '../lib/smsProtocol';
import { getWaterSeverityStatus } from '../lib/waterLevels';
import { findDistrictByLatLng } from '../lib/districtUtils';
import { isSupabaseConfigured, uploadReportPhoto } from '../lib/supabase';
import { DistrictPicker } from './DistrictPicker';

interface ReportSheetProps {
  open: boolean;
  lang: Language;
  role: UserRole;
  defaultType: ReportType;
  defaultLat: number | null;
  defaultLng: number | null;
  locationPickedFromMap?: boolean;
  districtsGeoJson: GeoJSON.FeatureCollection | null;
  isOffline: boolean;
  onClose: () => void;
  onRequestMapPick: (currentType: ReportType) => void;
  onSubmit: (report: FloodReport) => void;
  onOpenSmsSim: (prefill: string) => void;
}

export function ReportSheet({
  open,
  lang,
  role,
  defaultType,
  defaultLat,
  defaultLng,
  locationPickedFromMap = false,
  districtsGeoJson,
  isOffline,
  onClose,
  onRequestMapPick,
  onSubmit,
  onOpenSmsSim
}: ReportSheetProps) {
  const [type, setType] = useState<ReportType>(defaultType);
  const [waterSeverity, setWaterSeverity] = useState<WaterSeverity>('waist');
  const [roadBlockedLevel, setRoadBlockedLevel] = useState<'partial' | 'full'>('full');
  const [peopleCount, setPeopleCount] = useState<number>(4);

  // Never pre-populate default coords for SOS — require GPS or explicit map pick.
  const [lat, setLat] = useState<number | null>(
    defaultType === 'sos' && !locationPickedFromMap ? null : defaultLat
  );
  const [lng, setLng] = useState<number | null>(
    defaultType === 'sos' && !locationPickedFromMap ? null : defaultLng
  );
  const [locationConfirmed, setLocationConfirmed] = useState<boolean>(
    locationPickedFromMap || (defaultType !== 'sos' && defaultLat !== null && defaultLng !== null)
  );
  const [district, setDistrict] = useState<string>(() => {
    if (defaultLat !== null && defaultLng !== null && (defaultType !== 'sos' || locationPickedFromMap)) {
      return findDistrictByLatLng(districtsGeoJson, defaultLat, defaultLng) ?? 'Unknown';
    }
    return 'Unknown';
  });

  const [locationLabel, setLocationLabel] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [phoneNumber, setPhoneNumber] = useState<string>('');
  const [contactName, setContactName] = useState<string>('');
  const [medicalNeeds, setMedicalNeeds] = useState<string>('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string>(
    locationPickedFromMap ? 'Pin chosen on map' : ''
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const requestGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('GPS unavailable — tap "Pick on Map".');
      setLocError('GPS is unavailable on this device. Tap "Pick on Map" to choose your location.');
      return;
    }
    setGpsLoading(true);
    setLocError(null);
    setGpsStatus('Requesting GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLoading(false);
        const nextLat = Number(pos.coords.latitude.toFixed(5));
        const nextLng = Number(pos.coords.longitude.toFixed(5));
        const detected = findDistrictByLatLng(districtsGeoJson, nextLat, nextLng) ?? 'Unknown';
        setLat(nextLat);
        setLng(nextLng);
        setDistrict(detected);
        setLocationConfirmed(true);
        setLocError(null);
        setGpsStatus(`GPS locked · ${detected}`);
      },
      () => {
        setGpsLoading(false);
        setGpsStatus('GPS denied/unavailable');
        setLocError('GPS permission denied or unavailable. Tap "Pick on Map" to set your exact pin.');
      },
      { enableHighAccuracy: true, timeout: 9000 }
    );
  }, [districtsGeoJson]);

  // Automatically request GPS when opening SOS without a chosen map pin
  useEffect(() => {
    if (!open) return;
    if (defaultType === 'sos' && !locationPickedFromMap) {
      requestGps();
    }
  }, [open, defaultType, locationPickedFromMap, requestGps]);

  if (!open) return null;

  const hasValidCoords = lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng);
  const canSubmit = type === 'sos' ? locationConfirmed && hasValidCoords : hasValidCoords;

  const smsCode =
    hasValidCoords && isSmsGatewayConfigured
      ? encodeSmsCode({
          type,
          waterSeverity,
          roadBlockedLevel,
          peopleCount,
          lat,
          lng,
          note
        })
      : '';

  const handleTypeChange = (nextType: ReportType) => {
    setType(nextType);
    if (nextType === 'sos' && !locationPickedFromMap && !gpsStatus.startsWith('GPS locked')) {
      setLat(null);
      setLng(null);
      setDistrict('Unknown');
      setLocationConfirmed(false);
      requestGps();
    }
  };

  const handlePhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopySms = async () => {
    if (!smsCode) return;
    try {
      await navigator.clipboard.writeText(smsCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback omitted
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit || lat === null || lng === null) {
      setLocError('Location is required. Allow GPS or tap "Pick on Map" before submitting.');
      return;
    }

    const now = new Date();
    const reportId = `${type === 'sos' ? 'sos' : 'rep'}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    let photoPath: string | undefined;
    let finalPhotoUrl = photoDataUrl;

    if (photoFile && isSupabaseConfigured && !isOffline) {
      setUploading(true);
      const uploaded = await uploadReportPhoto(photoFile, reportId);
      setUploading(false);
      if (uploaded) {
        photoPath = uploaded.path;
        finalPhotoUrl = uploaded.publicUrl;
      }
    }

    const resolvedDistrict = district || findDistrictByLatLng(districtsGeoJson, lat, lng) || 'Unknown';

    const report: FloodReport = {
      id: reportId,
      type,
      waterSeverity: type === 'water_level' ? waterSeverity : undefined,
      roadBlockedLevel: type === 'blocked_road' ? roadBlockedLevel : undefined,
      peopleCount: type === 'sos' || type === 'safe_zone' ? peopleCount : undefined,
      contactName: type === 'sos' && contactName.trim() ? contactName.trim() : undefined,
      phoneNumber: phoneNumber.trim() || undefined,
      medicalNeeds: type === 'sos' && medicalNeeds.trim() ? medicalNeeds.trim() : undefined,
      note:
        note.trim() ||
        (type === 'sos'
          ? `SOS request for ${peopleCount} people`
          : type === 'water_level'
            ? `Water level reported: ${waterSeverity.replace('_', ' ')}`
            : type === 'blocked_road'
              ? `Road ${roadBlockedLevel} blocked`
              : `Safe zone open (capacity ${peopleCount})`),
      lat,
      lng,
      district: resolvedDistrict,
      locationLabel: locationLabel.trim() || `${resolvedDistrict} (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
      photoPath,
      photoDataUrl: finalPhotoUrl,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + (type === 'safe_zone' ? 48 : 18) * 3600 * 1000).toISOString(),
      confirmations: 1,
      disputes: 0,
      duplicateCount: 0,
      source: isOffline ? 'offline_sync' : 'app',
      status: 'active',
      reporterRole: role,
      synced: !isOffline
    };
    onSubmit(report);
    onClose();
  };

  return (
    <div className="panel-backdrop" role="dialog" aria-modal="true" aria-label={t(lang, 'report')}>
      <div className="panel-sheet">
        <div className="panel-header">
          <h3>
            <MapPin size={20} /> {type === 'sos' ? t(lang, 'needHelp') : t(lang, 'report')}
          </h3>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label={t(lang, 'close')}>
            <X size={20} />
          </button>
        </div>

        <div className="panel-body">
          {/* Type Selector */}
          <div>
            <span className="field-label">Pin Type</span>
            <div className="choice-grid">
              <button
                type="button"
                className={`choice-btn ${type === 'water_level' ? 'selected' : ''}`}
                onClick={() => handleTypeChange('water_level')}
              >
                <Waves size={18} /> {t(lang, 'typeWater')}
              </button>
              <button
                type="button"
                className={`choice-btn ${type === 'blocked_road' ? 'selected' : ''}`}
                onClick={() => handleTypeChange('blocked_road')}
              >
                <Ban size={18} /> {t(lang, 'typeBlocked')}
              </button>
              <button
                type="button"
                className={`choice-btn ${type === 'safe_zone' ? 'selected' : ''}`}
                onClick={() => handleTypeChange('safe_zone')}
              >
                <ShieldCheck size={18} /> {t(lang, 'typeSafe')}
              </button>
              <button
                type="button"
                className={`choice-btn ${type === 'sos' ? 'selected' : ''}`}
                onClick={() => handleTypeChange('sos')}
              >
                <AlertTriangle size={18} /> {t(lang, 'typeSos')}
              </button>
            </div>
          </div>

          {/* Conditional Fields */}
          {type === 'water_level' && (
            <div>
              <span className="field-label">Water Depth</span>
              <div className="choice-grid-4">
                {(
                  [
                    ['ankle', 'sevAnkle'],
                    ['knee', 'sevKnee'],
                    ['waist', 'sevWaist'],
                    ['above_head', 'sevAboveHead']
                  ] as [WaterSeverity, string][]
                ).map(([key, labelKey]) => {
                  const wlStatus = getWaterSeverityStatus(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`choice-btn ${waterSeverity === key ? 'selected' : ''}`}
                      onClick={() => setWaterSeverity(key)}
                    >
                      <span>{t(lang, labelKey)}</span>
                      <span
                        className={`wl-badge wl-badge-${wlStatus}`}
                        style={{ fontSize: '0.62rem', padding: '1px 6px' }}
                      >
                        {wlStatus === 'danger' && <AlertOctagon size={10} aria-hidden="true" />}
                        {wlStatus === 'warning' && <AlertTriangle size={10} aria-hidden="true" />}
                        {wlStatus === 'safe' && <CheckCircle2 size={10} aria-hidden="true" />}
                        {t(lang, wlStatus)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {type === 'blocked_road' && (
            <div>
              <span className="field-label">Blockage Severity</span>
              <div className="choice-grid">
                <button
                  type="button"
                  className={`choice-btn ${roadBlockedLevel === 'partial' ? 'selected' : ''}`}
                  onClick={() => setRoadBlockedLevel('partial')}
                >
                  {t(lang, 'blockedPartial')}
                </button>
                <button
                  type="button"
                  className={`choice-btn ${roadBlockedLevel === 'full' ? 'selected' : ''}`}
                  onClick={() => setRoadBlockedLevel('full')}
                >
                  {t(lang, 'blockedFull')}
                </button>
              </div>
            </div>
          )}

          {(type === 'sos' || type === 'safe_zone') && (
            <div>
              <label className="field-label" htmlFor="people-count">
                {t(lang, 'peopleCount')}
              </label>
              <input
                id="people-count"
                type="number"
                min={1}
                max={2000}
                value={peopleCount}
                onChange={(e) => setPeopleCount(Math.max(1, Number(e.target.value) || 1))}
                className="input"
              />
            </div>
          )}

          {/* Location & GPS (SOS never defaults — requires GPS or explicit map pin) */}
          {type === 'sos' && !locationConfirmed && (
            <div className="callout" role="alert">
              <strong>Location required for SOS:</strong> Wait for GPS to lock or tap{' '}
              <strong>Pick on Map</strong> to mark your exact position. No default location is used.
            </div>
          )}

          <div className="choice-grid">
            <div>
              <label className="field-label" htmlFor="rep-lat">
                Latitude
              </label>
              <input
                id="rep-lat"
                type="text"
                readOnly
                value={lat !== null ? String(lat) : ''}
                placeholder={gpsLoading ? 'Locating...' : 'Not set'}
                className="input"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="rep-lng">
                Longitude
              </label>
              <input
                id="rep-lng"
                type="text"
                readOnly
                value={lng !== null ? String(lng) : ''}
                placeholder={gpsLoading ? 'Locating...' : 'Not set'}
                className="input"
              />
            </div>
          </div>

          <div className="row-between">
            <div className="row-gap">
              <button
                type="button"
                className="pill-btn pill-btn-cyan"
                onClick={requestGps}
                disabled={gpsLoading}
              >
                <MapPin size={15} /> {gpsLoading ? 'Locating...' : t(lang, 'useGps')}
              </button>
              <button
                type="button"
                className="pill-btn"
                onClick={() => onRequestMapPick(type)}
              >
                <MapPin size={15} /> Pick on Map
              </button>
            </div>
            <span style={{ fontSize: '0.78rem', opacity: 0.85 }}>
              {gpsStatus || (hasValidCoords ? `District: ${district}` : 'No location yet')}
            </span>
          </div>

          {locError && (
            <div className="callout callout-white" style={{ fontSize: '0.8rem' }}>
              {locError}
            </div>
          )}

          <div className="choice-grid">
            <DistrictPicker
              id="rep-dist"
              label={t(lang, 'district')}
              value={district}
              lang={lang}
              districtsGeoJson={districtsGeoJson}
              onChange={(picked, coords) => {
                setDistrict(picked);
                if (coords) {
                  setLat(coords.lat);
                  setLng(coords.lng);
                  setLocationConfirmed(true);
                  setLocError(null);
                  setGpsStatus(`GPS locked · ${picked}`);
                }
              }}
            />
            <div>
              <label className="field-label" htmlFor="rep-lbl">
                Landmark / Area
              </label>
              <input
                id="rep-lbl"
                type="text"
                value={locationLabel}
                placeholder="e.g. Graham Bazar"
                onChange={(e) => setLocationLabel(e.target.value)}
                className="input"
              />
            </div>
          </div>

          {/* Private Contact Info (visible ONLY to responders via RLS) */}
          <div className="choice-grid">
            <div>
              <label className="field-label" htmlFor="rep-phone">
                Phone (Responder-only)
              </label>
              <input
                id="rep-phone"
                type="tel"
                value={phoneNumber}
                placeholder="+91 98640 XXXXX"
                onChange={(e) => setPhoneNumber(e.target.value)}
                className="input"
              />
            </div>
            {type === 'sos' && (
              <div>
                <label className="field-label" htmlFor="rep-contact-name">
                  Contact Name (Private)
                </label>
                <input
                  id="rep-contact-name"
                  type="text"
                  value={contactName}
                  placeholder="Optional name"
                  onChange={(e) => setContactName(e.target.value)}
                  className="input"
                />
              </div>
            )}
          </div>

          {type === 'sos' && (
            <div>
              <label className="field-label" htmlFor="rep-medical">
                Medical Needs (Responder-only)
              </label>
              <input
                id="rep-medical"
                type="text"
                value={medicalNeeds}
                placeholder="Insulin, elderly, infants, oxygen..."
                onChange={(e) => setMedicalNeeds(e.target.value)}
                className="input"
              />
            </div>
          )}

          {/* Note */}
          <div>
            <label className="field-label" htmlFor="rep-note">
              Details
            </label>
            <textarea
              id="rep-note"
              value={note}
              placeholder={t(lang, 'notePlaceholder')}
              onChange={(e) => setNote(e.target.value)}
              className="textarea"
            />
          </div>

          {/* Optional Photo */}
          <div>
            <span className="field-label">{t(lang, 'optionalPhoto')}</span>
            <label className="pill-btn" style={{ display: 'inline-flex', width: 'fit-content' }}>
              <Camera size={16} /> {photoDataUrl ? 'Photo Attached' : t(lang, 'attachPhoto')}
              <input type="file" accept="image/*" onChange={handlePhoto} style={{ display: 'none' }} />
            </label>
            {photoDataUrl && (
              <img
                src={photoDataUrl}
                alt="Preview"
                style={{
                  display: 'block',
                  marginTop: 8,
                  maxHeight: 130,
                  borderRadius: 10,
                  border: '2px solid #00E5FF'
                }}
              />
            )}
          </div>

          {/* Primary Submit */}
          <button
            type="button"
            className="cta-btn cta-primary"
            disabled={uploading || !canSubmit}
            onClick={() => void handleSubmit()}
            style={{ width: '100%', opacity: uploading || !canSubmit ? 0.55 : 1 }}
          >
            <Send size={18} />{' '}
            {uploading
              ? 'Uploading Photo...'
              : !canSubmit
                ? 'Set Location First'
                : isOffline
                  ? 'Queue Offline (IndexedDB)'
                  : t(lang, 'submitReport')}
          </button>

          {/* Offline SMS Fallback Box — hidden completely if VITE_SMS_GATEWAY_NUMBER is not set */}
          {isSmsGatewayConfigured && smsCode && (
            <div className="callout">
              <div className="row-between" style={{ marginBottom: 6 }}>
                <strong style={{ color: '#00E5FF', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <MessageSquare size={15} /> {t(lang, 'smsFallbackTitle')}
                </strong>
                {isOffline && <span className="badge badge-cyan">OFFLINE</span>}
              </div>
              <div className="code-block">{smsCode}</div>
              <div className="row-gap" style={{ marginTop: 8 }}>
                <a
                  href={buildSmsUri(smsCode)}
                  className="pill-btn pill-btn-cyan"
                  style={{ textDecoration: 'none' }}
                >
                  <MessageSquare size={14} /> {t(lang, 'openSmsApp')}
                </a>
                <button type="button" className="pill-btn" onClick={handleCopySms}>
                  <Copy size={14} /> {copied ? 'Copied!' : t(lang, 'copyCode')}
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    onClose();
                    onOpenSmsSim(smsCode);
                  }}
                >
                  Test in Simulator
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
