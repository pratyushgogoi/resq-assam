import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X, Crosshair, Check, MapPin } from 'lucide-react';
import type { Language } from '../types';
import { t } from '../lib/i18n';
import {
  DISTRICT_ALIASES,
  DISTRICT_NAME_AS,
  extractDistrictNamesFromGeoJson,
  findDistrictByLatLng
} from '../lib/districtUtils';

interface DistrictPickerProps {
  id?: string;
  label?: string;
  value: string;
  lang: Language;
  districtsGeoJson: GeoJSON.FeatureCollection | null;
  onChange: (district: string, coords?: { lat: number; lng: number }) => void;
}

/**
 * Strictly constrained District Picker backed by the map's `assam-districts.geojson`.
 * No free text allowed — users pick from the alphabetical 35-district list, search
 * (e.g. "Dib" -> Dibrugarh), or auto-detect via GPS point-in-polygon.
 */
export function DistrictPicker({
  id = 'district-picker',
  label,
  value,
  lang,
  districtsGeoJson,
  onChange
}: DistrictPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [locating, setLocating] = useState(false);
  const [locMsg, setLocMsg] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const districts = useMemo(
    () => extractDistrictNamesFromGeoJson(districtsGeoJson),
    [districtsGeoJson]
  );

  // Display matched GeoJSON district, or "Unknown" when coordinates lie outside Assam / unset.
  const validValue = districts.includes(value) ? value : 'Unknown';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return districts;
    return districts.filter((name) => {
      if (name.toLowerCase().includes(q)) return true;
      const asName = DISTRICT_NAME_AS[name];
      if (asName && asName.toLowerCase().includes(q)) return true;
      const aliases = DISTRICT_ALIASES[name];
      if (aliases && aliases.some((a) => a.includes(q))) return true;
      return false;
    });
  }, [districts, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setLocMsg(null);
    const timer = setTimeout(() => searchInputRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [open]);

  const handleSelect = (district: string, coords?: { lat: number; lng: number }) => {
    onChange(district, coords);
    setOpen(false);
  };

  const handleUseLocation = () => {
    if (!navigator.geolocation) {
      setLocMsg(t(lang, 'gpsUnavailable'));
      return;
    }
    setLocating(true);
    setLocMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude } = pos.coords;
        const detected = findDistrictByLatLng(districtsGeoJson, latitude, longitude);
        if (detected) {
          setLocMsg(`${t(lang, 'detectedDistrict')}: ${detected}`);
          // Fill and select while still allowing the user to reopen & change anytime
          onChange(detected, {
            lat: Number(latitude.toFixed(5)),
            lng: Number(longitude.toFixed(5))
          });
          setOpen(false);
        } else {
          setLocMsg(t(lang, 'outsideAssam'));
        }
      },
      () => {
        setLocating(false);
        setLocMsg(t(lang, 'gpsDeniedPick'));
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <>
      <div>
        {label && (
          <label className="field-label" htmlFor={id}>
            {label}
          </label>
        )}
        <button
          id={id}
          type="button"
          className="district-trigger-btn"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <span className="district-trigger-value">
            <MapPin size={16} color="#00E5FF" aria-hidden="true" />
            <span>
              {validValue}
              {lang === 'as' && DISTRICT_NAME_AS[validValue]
                ? ` (${DISTRICT_NAME_AS[validValue]})`
                : ''}
            </span>
          </span>
          <ChevronDown size={18} color="#00E5FF" aria-hidden="true" />
        </button>
      </div>

      {open && (
        <div
          className="district-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t(lang, 'selectDistrict')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="district-modal-sheet">
            <div className="panel-header">
              <h3>
                <MapPin size={19} aria-hidden="true" /> {t(lang, 'selectDistrict')} ({districts.length})
              </h3>
              <button
                type="button"
                className="icon-close-btn"
                onClick={() => setOpen(false)}
                aria-label={t(lang, 'close')}
              >
                <X size={20} />
              </button>
            </div>

            <div className="district-modal-controls">
              <div className="search-box">
                <Search size={18} color="#00E5FF" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  placeholder={t(lang, 'searchDistrictPlaceholder')}
                  aria-label={t(lang, 'searchDistrictPlaceholder')}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear district search"
                    onClick={() => setQuery('')}
                    style={{ background: 'transparent', border: 'none', color: '#FFFFFF', padding: 4 }}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>

              <button
                type="button"
                className="district-gps-btn"
                onClick={handleUseLocation}
                disabled={locating}
              >
                <Crosshair size={16} aria-hidden="true" />
                <span>{locating ? t(lang, 'locating') : t(lang, 'useMyLocation')}</span>
              </button>

              {locMsg && (
                <div className="callout" style={{ padding: '7px 10px', fontSize: '0.8rem' }}>
                  {locMsg}
                </div>
              )}
            </div>

            <ul className="district-list" role="listbox" aria-label="Assam districts">
              {filtered.length === 0 ? (
                <li className="district-empty">{t(lang, 'noMatchingDistrict')}</li>
              ) : (
                filtered.map((name) => {
                  const isSelected = name === validValue;
                  const alias = DISTRICT_ALIASES[name]?.[0];
                  return (
                    <li key={name}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`district-option ${isSelected ? 'selected' : ''}`}
                        onClick={() => handleSelect(name)}
                      >
                        <span className="district-option-text">
                          <strong>{name}</strong>
                          {lang === 'as' && DISTRICT_NAME_AS[name] ? (
                            <span className="district-option-sub">{DISTRICT_NAME_AS[name]}</span>
                          ) : alias ? (
                            <span className="district-option-sub">
                              formerly {alias.charAt(0).toUpperCase() + alias.slice(1)}
                            </span>
                          ) : null}
                        </span>
                        {isSelected && <Check size={18} aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
