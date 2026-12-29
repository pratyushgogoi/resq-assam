import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Search,
  Crosshair,
  RotateCcw,
  X,
  PlusCircle,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  Waves,
  Ban,
  ShieldCheck
} from 'lucide-react';
import type { ComputedRoute, FloodReport, Language, PlaceEntry, ReportType, RoadGraph } from '../types';
import { t } from '../lib/i18n';
import { ASSAM_PLACES } from '../data/places';
import { formatRelativeAge, getReportFreshness, SEVERITY_LABELS } from '../lib/geoUtils';
import { normalizeDistrictName } from '../lib/districtUtils';
import { getWaterSeverityStatus, type WaterStatus } from '../lib/waterLevels';
import {
  evaluateReportVerification,
  getIndependentReporterCount,
  VERIFICATION_LABELS
} from '../lib/verification';

interface AssamMapProps {
  lang: Language;
  reports: FloodReport[];
  geoJsonData: GeoJSON.FeatureCollection | null;
  boundaryGeoJson?: GeoJSON.FeatureCollection | null;
  riversGeoJson?: GeoJSON.FeatureCollection | null;
  selectedDistrict: string | null;
  onSelectDistrict: (district: string | null) => void;
  activeRoute: ComputedRoute | null;
  roadGraph: RoadGraph | null;
  showRoadGraph: boolean;
  focusTarget: { lat: number; lng: number; zoom: number; ts: number } | null;
  onCenterChange: (lat: number, lng: number) => void;
  onConfirmReport: (id: string) => void;
  onDisputeReport: (id: string) => void;
  onMarkRoadOpen: (id: string) => void;
  onQuickReportAt: (lat: number, lng: number) => void;
  pickLocationMode?: boolean;
  onPickLocation?: (lat: number, lng: number) => void;
  onCancelPickLocation?: () => void;
  resetTrigger: number;
  simulateOffline: boolean;
}

const ASSAM_CENTER: [number, number] = [26.2006, 92.9376];
const ASSAM_ZOOM = 7;

// Neighbouring states and countries around Assam (strictly outside IN-AS border)
const ASSAM_NEIGHBORS: { name: string; lat: number; lng: number; kind: 'state' | 'country' }[] = [
  { name: 'Arunachal Pradesh', lat: 27.95, lng: 93.85, kind: 'state' },
  { name: 'Nagaland', lat: 26.15, lng: 94.82, kind: 'state' },
  { name: 'Manipur', lat: 24.78, lng: 93.92, kind: 'state' },
  { name: 'Mizoram', lat: 23.62, lng: 92.84, kind: 'state' },
  { name: 'Tripura', lat: 23.82, lng: 91.74, kind: 'state' },
  { name: 'Meghalaya', lat: 25.56, lng: 91.32, kind: 'state' },
  { name: 'West Bengal', lat: 26.62, lng: 89.18, kind: 'state' },
  { name: 'Bhutan', lat: 27.36, lng: 90.62, kind: 'country' },
  { name: 'Bangladesh', lat: 24.72, lng: 90.45, kind: 'country' }
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function pinSvgIcon(type: ReportType, waterStatus?: WaterStatus): string {
  if (type === 'sos') {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>`;
  }
  if (type === 'water_level') {
    if (waterStatus === 'danger') {
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
    }
    if (waterStatus === 'warning') {
      return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
    }
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`;
  }
  if (type === 'blocked_road') {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>`;
  }
  return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>`;
}

function pinShortLabel(r: FloodReport, waterStatus?: WaterStatus): string {
  if (r.type === 'sos') return `SOS ${r.peopleCount ?? 1}`;
  if (r.type === 'water_level') {
    const statusWord = waterStatus ? waterStatus.toUpperCase() : 'WATER';
    const depth = r.waterSeverity ? SEVERITY_LABELS[r.waterSeverity] : '';
    return depth ? `${statusWord} · ${depth}` : statusWord;
  }
  if (r.type === 'blocked_road') return r.roadBlockedLevel === 'partial' ? 'PARTIAL' : 'BLOCKED';
  return 'SAFE ZONE';
}

export function AssamMap({
  lang,
  reports,
  geoJsonData,
  boundaryGeoJson = null,
  riversGeoJson = null,
  selectedDistrict,
  onSelectDistrict,
  activeRoute,
  roadGraph,
  showRoadGraph,
  focusTarget,
  onCenterChange,
  onConfirmReport,
  onDisputeReport,
  onMarkRoadOpen,
  onQuickReportAt,
  pickLocationMode = false,
  onPickLocation,
  onCancelPickLocation,
  resetTrigger,
  simulateOffline
}: AssamMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const districtsLayerRef = useRef<L.GeoJSON | null>(null);
  const outsideMaskLayerRef = useRef<L.GeoJSON | null>(null);
  const assamBorderLayerRef = useRef<L.LayerGroup | null>(null);
  const neighborLabelsLayerRef = useRef<L.LayerGroup | null>(null);
  const riversLayerRef = useRef<L.GeoJSON | null>(null);
  const riverLabelsLayerRef = useRef<L.LayerGroup | null>(null);
  const pinsLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const roadGraphLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocLayerRef = useRef<L.LayerGroup | null>(null);
  const districtBoundsRef = useRef<Map<string, L.LatLngBounds>>(new Map());

  const [searchQuery, setSearchQuery] = useState('');
  const [mapZoom, setMapZoom] = useState<number>(ASSAM_ZOOM);
  const [remoteResults, setRemoteResults] = useState<PlaceEntry[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [visibleTypes, setVisibleTypes] = useState<Record<ReportType, boolean>>({
    sos: true,
    water_level: true,
    blocked_road: true,
    safe_zone: true
  });

  // Store latest callbacks in refs so Leaflet popup buttons always fire fresh handlers
  const handlersRef = useRef({
    onConfirmReport,
    onDisputeReport,
    onMarkRoadOpen,
    onQuickReportAt,
    onSelectDistrict,
    pickLocationMode,
    onPickLocation
  });
  handlersRef.current = {
    onConfirmReport,
    onDisputeReport,
    onMarkRoadOpen,
    onQuickReportAt,
    onSelectDistrict,
    pickLocationMode,
    onPickLocation
  };

  // Initialise Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: ASSAM_CENTER,
      zoom: ASSAM_ZOOM,
      minZoom: 6,
      maxZoom: 18,
      zoomControl: false,
      preferCanvas: true
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Standard OSM tiles — respect provider policy (no bulk offline pre-fetching).
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      crossOrigin: true
    }).addTo(map);

    // Dedicated panes: district fill -> outside shade -> rivers -> Assam purple border -> labels -> pins -> popups
    const districtsPane = map.createPane('districtsPane');
    districtsPane.style.zIndex = '350';
    const outsideShadePane = map.createPane('outsideShadePane');
    outsideShadePane.style.zIndex = '370';
    outsideShadePane.style.pointerEvents = 'none';
    const riversPane = map.createPane('riversPane');
    riversPane.style.zIndex = '410';
    const assamBorderPane = map.createPane('assamBorderPane');
    assamBorderPane.style.zIndex = '425';
    assamBorderPane.style.pointerEvents = 'none';
    const riverLabelsPane = map.createPane('riverLabelsPane');
    riverLabelsPane.style.zIndex = '430';
    riverLabelsPane.style.pointerEvents = 'none';
    const neighborLabelsPane = map.createPane('neighborLabelsPane');
    neighborLabelsPane.style.zIndex = '440';
    neighborLabelsPane.style.pointerEvents = 'none';

    assamBorderLayerRef.current = L.layerGroup().addTo(map);
    neighborLabelsLayerRef.current = L.layerGroup().addTo(map);
    roadGraphLayerRef.current = L.layerGroup().addTo(map);
    riverLabelsLayerRef.current = L.layerGroup().addTo(map);
    pinsLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    userLocLayerRef.current = L.layerGroup().addTo(map);

    map.on('moveend', () => {
      const c = map.getCenter();
      onCenterChange(c.lat, c.lng);
      setMapZoom(map.getZoom());
    });

    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      handlersRef.current.onQuickReportAt(e.latlng.lat, e.latlng.lng);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (handlersRef.current.pickLocationMode && handlersRef.current.onPickLocation) {
        handlersRef.current.onPickLocation(e.latlng.lat, e.latlng.lng);
      }
    });

    // Global bridge for popup button clicks
    const win = window as unknown as Record<string, unknown>;
    win.__resqConfirm = (id: string) => handlersRef.current.onConfirmReport(id);
    win.__resqDispute = (id: string) => handlersRef.current.onDisputeReport(id);
    win.__resqRoadOpen = (id: string) => handlersRef.current.onMarkRoadOpen(id);

    mapRef.current = map;

    return () => {
      delete win.__resqConfirm;
      delete win.__resqDispute;
      delete win.__resqRoadOpen;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Render/update Assam district boundaries (GeoJSON passed from App so map & picker stay 100% synced)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !geoJsonData) return;

    if (districtsLayerRef.current) {
      map.removeLayer(districtsLayerRef.current);
      districtsLayerRef.current = null;
    }

    const boundsMap = new Map<string, L.LatLngBounds>();
    const layer = L.geoJSON(geoJsonData, {
      pane: 'districtsPane',
      style: (feature) => {
        const raw = String(feature?.properties?.name ?? feature?.properties?.district ?? '');
        const norm = normalizeDistrictName(raw);
        const isSelected = selectedDistrict && norm.toLowerCase() === selectedDistrict.toLowerCase();
        const isPilot = norm === 'Dibrugarh';
        return {
          color: isSelected ? '#FFFFFF' : isPilot ? '#00E5FF' : '#00E5FF',
          weight: isSelected ? 3.5 : isPilot ? 2.5 : 1.5,
          opacity: isSelected ? 1 : isPilot ? 0.95 : 0.72,
          fillColor: '#00E5FF',
          fillOpacity: isSelected ? 0.14 : isPilot ? 0.08 : 0.03,
          dashArray: isSelected ? undefined : isPilot ? '6 4' : undefined
        };
      },
      onEachFeature: (feature, fLayer) => {
        const raw = String(feature?.properties?.name ?? feature?.properties?.district ?? 'District');
        const norm = normalizeDistrictName(raw);
        if ('getBounds' in fLayer && typeof fLayer.getBounds === 'function') {
          boundsMap.set(norm.toLowerCase(), fLayer.getBounds());
        }
        fLayer.bindTooltip(norm === 'Dibrugarh' ? `${norm} (Pilot)` : norm, {
          sticky: true,
          direction: 'top',
          opacity: 0.95
        });
        fLayer.on('click', () => {
          if (handlersRef.current.pickLocationMode) return;
          handlersRef.current.onSelectDistrict(norm);
          if ('getBounds' in fLayer && typeof fLayer.getBounds === 'function') {
            map.flyToBounds(fLayer.getBounds(), { padding: [36, 36], duration: 0.75, maxZoom: 12 });
          }
        });
      }
    }).addTo(map);

    districtsLayerRef.current = layer;
    districtBoundsRef.current = boundsMap;
    // Keep district borders beneath pins and route polylines
    layer.bringToBack();
  }, [geoJsonData, selectedDistrict]);

    // Render light shade outside Assam + thick purple (#7C3AED) state border with thin white edge
  useEffect(() => {
    const map = mapRef.current;
    const borderGroup = assamBorderLayerRef.current;
    if (!map || !borderGroup || !boundaryGeoJson) return;

    if (outsideMaskLayerRef.current) {
      map.removeLayer(outsideMaskLayerRef.current);
      outsideMaskLayerRef.current = null;
    }
    borderGroup.clearLayers();

    const feat = boundaryGeoJson.features[0];
    if (!feat || !feat.geometry) return;

    // Build inverse world polygon mask using Assam's real OSM outer rings as holes
    const holes: number[][][] = [];
    if (feat.geometry.type === 'Polygon') {
      const coords = feat.geometry.coordinates as number[][][];
      if (coords[0]) holes.push(coords[0]);
    } else if (feat.geometry.type === 'MultiPolygon') {
      const polys = feat.geometry.coordinates as number[][][][];
      for (const poly of polys) {
        if (poly[0]) holes.push(poly[0]);
      }
    }

    if (holes.length > 0) {
      const worldOuter = [
        [-180, -85],
        [180, -85],
        [180, 85],
        [-180, 85],
        [-180, -85]
      ];
      const maskGeoJson: GeoJSON.Feature = {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [worldOuter, ...holes]
        }
      };
      outsideMaskLayerRef.current = L.geoJSON(maskGeoJson, {
        pane: 'outsideShadePane',
        interactive: false,
        style: {
          stroke: false,
          fillColor: '#000000',
          fillOpacity: 0.24,
          fillRule: 'evenodd'
        }
      }).addTo(map);
    }

    // Thin white outer edge under thick purple state border (#7C3AED), visible at ALL zoom levels
    L.geoJSON(boundaryGeoJson, {
      pane: 'assamBorderPane',
      interactive: false,
      style: {
        color: '#FFFFFF',
        weight: mapZoom >= 11 ? 8.5 : 7.0,
        opacity: 0.96,
        fill: false,
        lineCap: 'round',
        lineJoin: 'round'
      }
    }).addTo(borderGroup);

    L.geoJSON(boundaryGeoJson, {
      pane: 'assamBorderPane',
      interactive: false,
      style: {
        color: '#7C3AED',
        weight: mapZoom >= 11 ? 5.2 : 4.2,
        opacity: 1,
        fill: false,
        lineCap: 'round',
        lineJoin: 'round'
      }
    }).addTo(borderGroup);
  }, [boundaryGeoJson, mapZoom]);

  // Neighbouring states & countries labels (visible at regional zoom <= 10)
  useEffect(() => {
    const group = neighborLabelsLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (mapZoom > 10) return;

    for (const nb of ASSAM_NEIGHBORS) {
      L.marker([nb.lat, nb.lng], {
        pane: 'neighborLabelsPane',
        interactive: false,
        icon: L.divIcon({
          className: 'neighbor-label-wrap',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<span class="neighbor-label ${nb.kind === 'country' ? 'neighbor-label-country' : ''}">${escapeHtml(nb.name)}</span>`
        })
      }).addTo(group);
    }
  }, [mapZoom]);

  // Render Assam rivers in blue ABOVE district fill and BELOW pins
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !riversGeoJson) return;

    if (riversLayerRef.current) {
      map.removeLayer(riversLayerRef.current);
      riversLayerRef.current = null;
    }

    const strokeWeight = (tier: string, zoom: number) => {
      if (tier === 'major') {
        if (zoom >= 13) return 7.5;
        if (zoom >= 11) return 6.2;
        if (zoom >= 9) return 5.0;
        return 3.8;
      }
      if (tier === 'tributary') {
        if (zoom >= 13) return 4.8;
        if (zoom >= 11) return 4.0;
        if (zoom >= 9) return 3.0;
        return 2.2;
      }
      if (zoom >= 13) return 2.8;
      if (zoom >= 11) return 2.2;
      if (zoom >= 9) return 1.6;
      return 1.1;
    };

    const layer = L.geoJSON(riversGeoJson, {
      pane: 'riversPane',
      style: (feature) => {
        const tier = String(feature?.properties?.tier ?? 'minor');
        return {
          color: tier === 'major' ? '#0B63CE' : tier === 'tributary' ? '#1976D2' : '#42A5F5',
          weight: strokeWeight(tier, mapZoom),
          opacity: tier === 'major' ? 0.94 : tier === 'tributary' ? 0.88 : 0.72,
          lineCap: 'round',
          lineJoin: 'round',
          fill: false
        };
      },
      onEachFeature: (feature, fLayer) => {
        const rName = String(feature?.properties?.name ?? '').trim();
        if (rName) {
          fLayer.bindTooltip(rName, { sticky: true, direction: 'top', opacity: 0.95 });
        }
      }
    }).addTo(map);

    riversLayerRef.current = layer;
  }, [riversGeoJson, mapZoom]);

  // Show river names cleanly as you zoom in (longest segment per unique river name)
  useEffect(() => {
    const group = riverLabelsLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!riversGeoJson) return;

    const PRIORITY_NAMES = new Set(['brahmaputra', 'barak', 'subansiri', 'manas', 'burhi dihing', 'dikhow']);

    // Deduplicate to the longest LineString per river name so labels never pile up
    const bestByName = new Map<string, { name: string; tier: string; coords: [number, number][]; len: number }>();
    for (const feature of riversGeoJson.features) {
      if (feature.geometry.type !== 'LineString') continue;
      const name = String(feature.properties?.name ?? '').trim();
      if (!name) continue;
      const tier = String(feature.properties?.tier ?? 'minor');
      const coords = feature.geometry.coordinates as [number, number][];
      if (coords.length < 2) continue;

      const low = name.toLowerCase();
      if (tier === 'major' && mapZoom < 7) continue;
      if (PRIORITY_NAMES.has(low) && tier === 'tributary' && mapZoom < 8) continue;
      if (!PRIORITY_NAMES.has(low) && tier === 'tributary' && mapZoom < 9) continue;
      if (tier === 'minor' && mapZoom < 11) continue;

      const prev = bestByName.get(low);
      if (!prev || coords.length > prev.len) {
        bestByName.set(low, { name, tier, coords, len: coords.length });
      }
    }

    for (const item of bestByName.values()) {
      const midIdx = Math.floor(item.coords.length * 0.5);
      const [lng, lat] = item.coords[midIdx];
      const cls =
        item.tier === 'major'
          ? 'river-label river-label-major'
          : item.tier === 'tributary'
            ? 'river-label river-label-tributary'
            : 'river-label river-label-minor';

      L.marker([lat, lng], {
        pane: 'riverLabelsPane',
        interactive: false,
        icon: L.divIcon({
          className: 'river-label-wrap',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<span class="${cls}">${escapeHtml(item.name)}</span>`
        })
      }).addTo(group);
    }
  }, [riversGeoJson, mapZoom]);

  // Reset full Assam view when clicking prominent "Assam Map" button
  useEffect(() => {
    const map = mapRef.current;
    if (!map || resetTrigger === 0) return;
    setSearchQuery('');
    setShowDropdown(false);
    setRemoteResults([]);
    map.flyTo(ASSAM_CENTER, ASSAM_ZOOM, { duration: 0.75 });
  }, [resetTrigger]);

  // Fly to requested focus target (e.g., from dashboard or SMS simulator)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.flyTo([focusTarget.lat, focusTarget.lng], focusTarget.zoom, { duration: 0.8 });
  }, [focusTarget]);

  // Render optional Dibrugarh road graph overlay (great visual proof of local OSM network)
  useEffect(() => {
    const group = roadGraphLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!showRoadGraph || !roadGraph) return;

    for (const e of roadGraph.edges) {
      L.polyline(e.coords, {
        color: '#00E5FF',
        weight: e.roadClass === 'primary' ? 2.2 : 1.1,
        opacity: e.roadClass === 'primary' ? 0.45 : 0.25,
        interactive: false
      }).addTo(group);
    }
  }, [showRoadGraph, roadGraph]);

  // Render flood/SOS/blocked/safe pins
  useEffect(() => {
    const group = pinsLayerRef.current;
    if (!group) return;
    group.clearLayers();

    const filtered = reports.filter((r) => {
      if (r.status !== 'active') return false;
      if (!visibleTypes[r.type]) return false;
      if (selectedDistrict && r.district.toLowerCase() !== selectedDistrict.toLowerCase()) return false;
      return true;
    });

    for (const r of filtered) {
      const freshness = getReportFreshness(r);
      if (freshness === 'expired') continue;

      const waterStatus = r.type === 'water_level' ? getWaterSeverityStatus(r.waterSeverity) : undefined;
      const typeClass =
        r.type === 'sos'
          ? 'resq-pin-sos'
          : r.type === 'water_level'
            ? `resq-pin-water-${waterStatus}`
            : r.type === 'blocked_road'
              ? 'resq-pin-blocked'
              : 'resq-pin-safe';

      const fadedClass = freshness === 'aging' ? 'resq-pin-faded' : '';
      const mergedBadge =
        r.duplicateCount > 0 ? `<span class="resq-pin-merged">+${r.duplicateCount}</span>` : '';

      const icon = L.divIcon({
        className: 'resq-pin-wrap',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        html: `<div class="resq-pin ${typeClass} ${fadedClass}">${pinSvgIcon(r.type, waterStatus)}<span>${escapeHtml(
          pinShortLabel(r, waterStatus)
        )}</span>${mergedBadge}</div>`
      });

      const marker = L.marker([r.lat, r.lng], {
        icon,
        zIndexOffset: r.type === 'sos' ? 1000 : r.type === 'blocked_road' ? 500 : 200
      });

      const safeTitle = escapeHtml(r.locationLabel || r.district);
      const safeNote = escapeHtml(r.note || '');
      const ageStr = formatRelativeAge(r.createdAt);
      const photoHtml = r.photoDataUrl
        ? `<img src="${r.photoDataUrl}" alt="Report photo" class="pin-popup-photo" />`
        : '';
      const waterBadgeHtml =
        waterStatus !== undefined
          ? `<span class="wl-badge wl-badge-${waterStatus}">${pinSvgIcon('water_level', waterStatus)} ${escapeHtml(
              t(lang, waterStatus)
            )}</span>`
          : '';
      const titleColorStyle =
        waterStatus === 'danger'
          ? 'color:#FF3B30;'
          : waterStatus === 'warning'
            ? 'color:#FF9500;'
            : waterStatus === 'safe'
              ? 'color:#34C759;'
              : '';
      const verif = evaluateReportVerification(r);
      const verifStatus = r.verificationStatus ?? verif.status;
      const verifReasons = r.verificationReasons ?? verif.reasons;
      const indepCount = getIndependentReporterCount(r);
      const verifBadgeClass =
        verifStatus === 'verified'
          ? 'badge-cyan'
          : verifStatus === 'likely'
            ? 'badge-outline-cyan'
            : verifStatus === 'disputed'
              ? 'badge-white'
              : 'badge-outline-white';

      const urgencyHtml =
        typeof r.urgencyScore === 'number'
          ? `<span class="badge badge-cyan">URG ${r.urgencyScore}/100</span>`
          : '';
      const agingHtml =
        freshness === 'aging'
          ? `<span class="badge badge-outline-white">${escapeHtml(t(lang, 'staleFade'))}</span>`
          : '';
      const photoVerdictHtml = r.photoCheck
        ? `<span class="badge badge-outline-cyan">PHOTO: ${escapeHtml(r.photoCheck.verdict.toUpperCase())}</span>`
        : '';
      const reasonsHtml = verifReasons
        .slice(0, 3)
        .map((rs) => `<li>${escapeHtml(rs)}</li>`)
        .join('');
      const roadOpenBtnHtml =
        r.type === 'blocked_road'
          ? `<button type="button" style="width:100%;margin-top:6px;min-height:36px;border-radius:8px;border:1.5px solid #FFFFFF;background:#000000;color:#FFFFFF;font-size:12px;font-weight:800;cursor:pointer;" onclick="window.__resqRoadOpen && window.__resqRoadOpen('${escapeHtml(r.id)}')">Mark Road as Open</button>`
          : '';

      const popupHtml = `
        <div class="pin-popup">
          <h4 style="${titleColorStyle}">${pinSvgIcon(r.type, waterStatus)} ${escapeHtml(
            pinShortLabel(r, waterStatus)
          )} — ${safeTitle}</h4>
          <div class="pin-popup-meta">
            ${waterBadgeHtml}
            <span class="badge ${verifBadgeClass}">${escapeHtml(VERIFICATION_LABELS[verifStatus])}</span>
            ${photoVerdictHtml}
            <span class="badge badge-outline-white">${escapeHtml(r.district)}</span>
            <span class="badge badge-outline-cyan">${escapeHtml(ageStr)}</span>
            <span class="badge badge-outline-white">${escapeHtml(r.source.toUpperCase())}</span>
            ${r.duplicateCount > 0 ? `<span class="badge badge-cyan">+${r.duplicateCount} ${escapeHtml(t(lang, 'mergedReports'))}</span>` : ''}
            ${urgencyHtml}
            ${agingHtml}
          </div>
          ${photoHtml}
          <p>${safeNote}</p>
          <ul style="margin:5px 0 6px;padding-left:16px;font-size:11px;opacity:.88;line-height:1.35;">${reasonsHtml}</ul>
          <p style="opacity:.78;font-size:11px;">GPS: ${r.lat.toFixed(4)}, ${r.lng.toFixed(4)} · ${indepCount} user(s) · ✓ ${r.confirmations} · ✗ ${r.disputes}</p>
          <div class="pin-popup-actions">
            <button type="button" onclick="window.__resqConfirm && window.__resqConfirm('${escapeHtml(r.id)}')">✓ ${escapeHtml(t(lang, 'confirm'))}</button>
            <button type="button" onclick="window.__resqDispute && window.__resqDispute('${escapeHtml(r.id)}')">✗ ${escapeHtml(t(lang, 'dispute'))}</button>
          </div>
          ${roadOpenBtnHtml}
        </div>
      `;

      marker.bindPopup(popupHtml, {
        maxWidth: 290,
        autoPan: true,
        autoPanPaddingTopLeft: [18, 126],
        autoPanPaddingBottomRight: [18, 52]
      });
      marker.addTo(group);
    }
  }, [reports, visibleTypes, selectedDistrict, lang]);

  // Render active A* relief route polyline + numbered stop pins
  useEffect(() => {
    const group = routeLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();
    if (!activeRoute || activeRoute.polyline.length < 2) return;

    // Outer black halo for razor contrast against tiles
    L.polyline(activeRoute.polyline, {
      color: '#000000',
      weight: 9,
      opacity: 0.92,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(group);

    // Inner bright cyan dashed advisory route line
    const mainLine = L.polyline(activeRoute.polyline, {
      color: '#00E5FF',
      weight: 4.5,
      opacity: 1,
      dashArray: '10 6',
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(group);

    // Depot marker
    const depot = activeRoute.polyline[0];
    L.marker(depot, {
      icon: L.divIcon({
        className: 'resq-pin-wrap',
        iconSize: [0, 0],
        html: `<div class="resq-pin resq-pin-depot">DEPOT</div>`
      }),
      zIndexOffset: 1200
    }).addTo(group);

    // Numbered priority stop badges
    activeRoute.stopsOrder.forEach((s, idx) => {
      L.marker([s.lat, s.lng], {
        icon: L.divIcon({
          className: 'resq-pin-wrap',
          iconSize: [0, 0],
          html: `<div class="resq-pin resq-pin-sos">STOP ${idx + 1}${s.peopleCount ? ` (${s.peopleCount})` : ''}</div>`
        }),
        zIndexOffset: 1300
      }).addTo(group);
    });

    map.fitBounds(mainLine.getBounds(), {
      paddingTopLeft: [48, 128],
      paddingBottomRight: [48, 72],
      maxZoom: 15
    });
  }, [activeRoute]);

  // Search local Assam places immediately
  const localMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ASSAM_PLACES.slice(0, 8);
    return ASSAM_PLACES.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.nameAs && p.nameAs.toLowerCase().includes(q)) ||
        p.district.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [searchQuery]);

  // Optional online Nominatim lookup scoped to Assam bbox when typing 3+ chars
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 3 || simulateOffline || !navigator.onLine) {
      setRemoteResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=4&bounded=1&viewbox=89.6,28.2,96.1,24.1&q=${encodeURIComponent(
          q + ' Assam'
        )}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const rows = (await res.json()) as { display_name: string; lat: string; lon: string; type: string }[];
        setRemoteResults(
          rows.map((r) => ({
            name: r.display_name.split(',').slice(0, 2).join(', '),
            type: 'landmark',
            district: 'Assam',
            lat: Number.parseFloat(r.lat),
            lng: Number.parseFloat(r.lon),
            zoom: 14
          }))
        );
      } catch {
        setRemoteResults([]);
      }
    }, 450);
    return () => clearTimeout(timer);
  }, [searchQuery, simulateOffline]);

  const handleSelectPlace = (place: PlaceEntry) => {
    const map = mapRef.current;
    setShowDropdown(false);
    setSearchQuery(place.name);
    if (place.type === 'district') {
      onSelectDistrict(place.district);
      const bounds = districtBoundsRef.current.get(place.district.toLowerCase());
      if (map && bounds) {
        map.flyToBounds(bounds, { padding: [36, 36], duration: 0.75, maxZoom: 12 });
        return;
      }
    }
    map?.flyTo([place.lat, place.lng], place.zoom, { duration: 0.75 });
  };

  const handleLocateMe = () => {
    if (!navigator.geolocation) {
      setLocError('Geolocation not supported by this browser.');
      return;
    }
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude, accuracy } = pos.coords;
        const map = mapRef.current;
        const grp = userLocLayerRef.current;
        if (map && grp) {
          grp.clearLayers();
          L.circle([latitude, longitude], {
            radius: Math.min(accuracy, 400),
            color: '#00E5FF',
            weight: 2,
            fillColor: '#00E5FF',
            fillOpacity: 0.14
          }).addTo(grp);
          L.marker([latitude, longitude], {
            icon: L.divIcon({
              className: 'resq-pin-wrap',
              iconSize: [0, 0],
              html: `<div class="resq-pin resq-pin-safe">YOU</div>`
            })
          }).addTo(grp);
          map.flyTo([latitude, longitude], 14, { duration: 0.8 });
        }
      },
      () => {
        setLocating(false);
        // Smooth pilot fallback notice
        setLocError('GPS denied/unavailable — tap Search or Dibrugarh to navigate.');
        setTimeout(() => setLocError(null), 4000);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const toggleType = (type: ReportType) => {
    setVisibleTypes((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const combinedResults = [...localMatches, ...remoteResults.filter((rr) => !localMatches.some((lm) => lm.name === rr.name))];

  return (
    <div className="map-stage">
      <div ref={containerRef} className="leaflet-map-container" aria-label="Assam flood map" />

      {/* Pick Location Mode Banner */}
      {pickLocationMode && (
        <div
          className="callout"
          style={{
            position: 'absolute',
            top: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 820,
            background: '#000000',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            whiteSpace: 'nowrap',
            maxWidth: '94vw'
          }}
        >
          <strong style={{ color: '#00E5FF' }}>Tap the map to choose exact location</strong>
          {onCancelPickLocation && (
            <button type="button" className="pill-btn" style={{ minHeight: 32 }} onClick={onCancelPickLocation}>
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Top Search & Layer Chips */}
      <div className="map-overlay-top">
        <div className="search-box">
          <Search size={18} color="#00E5FF" />
          <input
            type="text"
            value={searchQuery}
            placeholder={t(lang, 'searchPlaceholder')}
            aria-label={t(lang, 'searchPlaceholder')}
            onFocus={() => setShowDropdown(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setShowDropdown(true);
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setRemoteResults([]);
              }}
              style={{ background: 'transparent', border: 'none', color: '#FFFFFF', padding: 4 }}
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {showDropdown && (
          <ul className="search-results" role="listbox">
            {combinedResults.map((place, idx) => (
              <li key={`${place.name}-${idx}`}>
                <button type="button" onClick={() => handleSelectPlace(place)}>
                  <span>
                    {lang === 'as' && place.nameAs ? `${place.nameAs} (${place.name})` : place.name}
                  </span>
                  <span className="badge badge-outline-cyan">{place.type}</span>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => setShowDropdown(false)}
                style={{ justifyContent: 'center', opacity: 0.75 }}
              >
                {t(lang, 'close')}
              </button>
            </li>
          </ul>
        )}

        <div className="layer-chips" role="group" aria-label="Map layers">
          <button
            type="button"
            className={`chip ${visibleTypes.sos ? 'active' : ''}`}
            onClick={() => toggleType('sos')}
          >
            <AlertTriangle size={13} /> {t(lang, 'sosShort')}
          </button>
          <button
            type="button"
            className={`chip ${visibleTypes.water_level ? 'active' : ''}`}
            onClick={() => toggleType('water_level')}
          >
            <Waves size={13} /> {t(lang, 'typeWater')}
          </button>
          <button
            type="button"
            className={`chip ${visibleTypes.blocked_road ? 'active' : ''}`}
            onClick={() => toggleType('blocked_road')}
          >
            <Ban size={13} /> {t(lang, 'typeBlocked')}
          </button>
          <button
            type="button"
            className={`chip ${visibleTypes.safe_zone ? 'active' : ''}`}
            onClick={() => toggleType('safe_zone')}
          >
            <ShieldCheck size={13} /> {t(lang, 'typeSafe')}
          </button>
        </div>

        {locError && (
          <div className="callout" style={{ padding: '6px 10px', fontSize: '0.78rem' }}>
            {locError}
          </div>
        )}
      </div>

      {/* Small Water Level Status Legend on Map (colour + icon + text label) */}
      <div className="map-wl-legend" aria-label="Water level status legend">
        <div className="map-wl-legend-title">{t(lang, 'waterLegend')}</div>
        <div className="map-wl-legend-item status-danger">
          <AlertOctagon size={13} aria-hidden="true" />
          <span>{t(lang, 'danger')}</span>
        </div>
        <div className="map-wl-legend-item status-warning">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{t(lang, 'warning')}</span>
        </div>
        <div className="map-wl-legend-item status-safe">
          <CheckCircle2 size={13} aria-hidden="true" />
          <span>{t(lang, 'safe')}</span>
        </div>
        <div className="map-legend-divider" />
        <div className="map-wl-legend-item" style={{ color: '#FFFFFF' }}>
          <span className="legend-assam-border-swatch" aria-hidden="true" />
          <span>Assam border</span>
        </div>
      </div>

      {/* Active District Pill (bottom-left) */}
      <div className="district-pill">
        <span>
          {selectedDistrict ? `${selectedDistrict}` : t(lang, 'allDistricts')} ·{' '}
          <span style={{ color: '#00E5FF' }}>
            {
              reports.filter(
                (r) =>
                  r.status === 'active' &&
                  getReportFreshness(r) !== 'expired' &&
                  (!selectedDistrict || r.district.toLowerCase() === selectedDistrict.toLowerCase())
              ).length
            }
          </span>
        </span>
        {selectedDistrict && (
          <button
            type="button"
            className="pill-btn"
            style={{ minHeight: 28, padding: '0 8px', fontSize: '0.7rem' }}
            onClick={() => {
              onSelectDistrict(null);
              mapRef.current?.flyTo(ASSAM_CENTER, ASSAM_ZOOM, { duration: 0.7 });
            }}
          >
            <RotateCcw size={12} /> {t(lang, 'resetView')}
          </button>
        )}
      </div>

      {/* Floating Right Controls (My Location + Quick Pin Drop) */}
      <div className="map-overlay-right" style={{ bottom: 108 }}>
        <button
          type="button"
          className="fab-btn"
          onClick={handleLocateMe}
          title={t(lang, 'myLocation')}
          aria-label={t(lang, 'myLocation')}
        >
          <Crosshair size={20} />
          <span className="hide-xs">{locating ? t(lang, 'locating') : t(lang, 'myLocation')}</span>
        </button>
        <button
          type="button"
          className="fab-btn fab-btn-white"
          onClick={() => {
            const c = mapRef.current?.getCenter();
            onQuickReportAt(c?.lat ?? 27.4728, c?.lng ?? 94.912);
          }}
          title={t(lang, 'report')}
          aria-label={t(lang, 'report')}
        >
          <PlusCircle size={20} />
          <span className="hide-xs">{t(lang, 'report')}</span>
        </button>
      </div>
    </div>
  );
}
