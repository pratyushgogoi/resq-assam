import type { RiverStation } from '../types';

/**
 * Reference danger/warning marks derived from publicly reported CWC Assam stations.
 * Since CWC FloodWatch does not expose an open CORS-enabled unauthenticated REST API,
 * stage heights below are clearly labelled DEMO DATA. When online, we optionally query
 * Open-Meteo's free GloFAS Flood API for live discharge (m³/s) to enrich trend info.
 */
export const DEMO_RIVER_STATIONS: RiverStation[] = [
  {
    id: 'br-dibrugarh',
    river: 'Brahmaputra',
    riverAs: 'ব্ৰহ্মপুত্ৰ',
    station: 'Dibrugarh',
    stationAs: 'ডিব্ৰুগড়',
    district: 'Dibrugarh',
    lat: 27.495,
    lng: 94.912,
    currentLevelM: 106.12,
    warningLevelM: 104.70,
    dangerLevelM: 105.70,
    highestFloodM: 106.48,
    trend: 'rising',
    dischargeCumecs: 24800,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Above danger mark (DEMO stage)'
  },
  {
    id: 'br-neamati',
    river: 'Brahmaputra',
    riverAs: 'ব্ৰহ্মপুত্ৰ',
    station: 'Neamati (Jorhat)',
    stationAs: 'নিমাতী (যোৰহাট)',
    district: 'Jorhat',
    lat: 26.858,
    lng: 94.248,
    currentLevelM: 85.42,
    warningLevelM: 84.04,
    dangerLevelM: 85.04,
    highestFloodM: 87.37,
    trend: 'rising',
    dischargeCumecs: 29100,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Above danger mark (DEMO stage)'
  },
  {
    id: 'br-tezpur',
    river: 'Brahmaputra',
    riverAs: 'ব্ৰহ্মপুত্ৰ',
    station: 'Tezpur',
    stationAs: 'তেজপুৰ',
    district: 'Sonitpur',
    lat: 26.621,
    lng: 92.801,
    currentLevelM: 64.95,
    warningLevelM: 64.23,
    dangerLevelM: 65.23,
    highestFloodM: 66.59,
    trend: 'steady',
    dischargeCumecs: 22400,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Warning level (DEMO stage)'
  },
  {
    id: 'br-guwahati',
    river: 'Brahmaputra',
    riverAs: 'ব্ৰহ্মপুত্ৰ',
    station: 'Guwahati (DC Court)',
    stationAs: 'গুৱাহাটী (উপায়ুক্ত কাৰ্যালয়)',
    district: 'Kamrup Metropolitan',
    lat: 26.192,
    lng: 91.741,
    currentLevelM: 48.10,
    warningLevelM: 48.68,
    dangerLevelM: 49.68,
    highestFloodM: 51.46,
    trend: 'falling',
    dischargeCumecs: 27600,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Below warning mark (DEMO stage)'
  },
  {
    id: 'bk-silchar',
    river: 'Barak',
    riverAs: 'বৰাক',
    station: 'Annapurna Ghat (Silchar)',
    stationAs: 'অন্নপূৰ্ণা ঘাট (শিলচৰ)',
    district: 'Cachar',
    lat: 24.833,
    lng: 92.789,
    currentLevelM: 20.11,
    warningLevelM: 18.83,
    dangerLevelM: 19.83,
    highestFloodM: 21.62,
    trend: 'rising',
    dischargeCumecs: 4920,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Above danger mark (DEMO stage)'
  },
  {
    id: 'bd-khokhoni',
    river: 'Burhi Dihing',
    riverAs: 'বুঢ়ী দিহিং',
    station: 'Khowang',
    stationAs: 'খোৱাং',
    district: 'Dibrugarh',
    lat: 27.274,
    lng: 94.889,
    currentLevelM: 102.64,
    warningLevelM: 101.11,
    dangerLevelM: 102.11,
    highestFloodM: 103.52,
    trend: 'rising',
    dischargeCumecs: 3150,
    updatedAt: new Date().toISOString(),
    source: 'demo',
    note: 'Above danger mark (DEMO stage)'
  }
];

/**
 * Attempts to enrich stations with live river discharge from Open-Meteo Flood API (GloFAS).
 * Never fails loudly; preserves clearly labelled DEMO stage heights if offline or blocked.
 */
export async function fetchRiverStations(
  simulateOffline = false,
  isLiveMode = false
): Promise<{
  stations: RiverStation[];
  liveEnriched: boolean;
}> {
  // Never show demo/fake stage data in live mode.
  if (isLiveMode) {
    return { stations: [], liveEnriched: false };
  }

  if (simulateOffline || !navigator.onLine) {
    return { stations: DEMO_RIVER_STATIONS, liveEnriched: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const lats = DEMO_RIVER_STATIONS.map((s) => s.lat).join(',');
    const lngs = DEMO_RIVER_STATIONS.map((s) => s.lng).join(',');
    const url = `https://flood-api.open-meteo.com/v1/flood?latitude=${lats}&longitude=${lngs}&daily=river_discharge&forecast_days=2`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    const list = Array.isArray(payload) ? payload : [payload];

    const updated: RiverStation[] = DEMO_RIVER_STATIONS.map((station, i) => {
      const entry = list[i];
      const vals: number[] | undefined = entry?.daily?.river_discharge;
      if (!vals || vals.length < 1 || typeof vals[0] !== 'number') {
        return station;
      }
      const today = Math.round(vals[0]);
      const tomorrow = typeof vals[1] === 'number' ? Math.round(vals[1]) : today;
      const trend = tomorrow > today * 1.03 ? 'rising' : tomorrow < today * 0.97 ? 'falling' : 'steady';
      return {
        ...station,
        dischargeCumecs: today,
        trend,
        updatedAt: new Date().toISOString(),
        source: 'live_glofas'
      };
    });

    return {
      stations: updated,
      liveEnriched: updated.some((s) => s.source === 'live_glofas')
    };
  } catch {
    clearTimeout(timer);
    return { stations: DEMO_RIVER_STATIONS, liveEnriched: false };
  }
}

export type WaterStatus = 'danger' | 'warning' | 'safe';

export const WATER_STATUS_COLORS: Record<WaterStatus, string> = {
  danger: '#FF3B30',
  warning: '#FF9500',
  safe: '#34C759'
};

export function getStationStatus(s: RiverStation): WaterStatus {
  if (s.currentLevelM >= s.dangerLevelM) return 'danger';
  if (s.currentLevelM >= s.warningLevelM) return 'warning';
  return 'safe';
}

export function getWaterSeverityStatus(severity?: string): WaterStatus {
  if (severity === 'above_head' || severity === 'waist') return 'danger';
  if (severity === 'knee') return 'warning';
  return 'safe';
}
