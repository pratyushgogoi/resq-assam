/**
 * Single source of truth helpers for Assam's 35 official districts,
 * synced directly with `public/data/assam-districts.geojson`.
 * Note: Karimganj was officially renamed Sribhumi in November 2024.
 */

export const DISTRICT_ALIASES: Record<string, string[]> = {
  Sribhumi: ['karimganj'],
  Sivasagar: ['shivsagar', 'sibsagar']
};

export const DISTRICT_NAME_AS: Record<string, string> = {
  Bajali: 'বজালী',
  Baksa: 'বাক্সা',
  Barpeta: 'বৰপেটা',
  Biswanath: 'বিশ্বনাথ',
  Bongaigaon: 'বঙাইগাঁও',
  Cachar: 'কাছাৰ',
  Charaideo: 'চৰাইদেউ',
  Chirang: 'চিৰাং',
  Darrang: 'দৰং',
  Dhemaji: 'ধেমাজি',
  Dhubri: 'ধুবুৰী',
  Dibrugarh: 'ডিব্ৰুগড়',
  'Dima Hasao': 'ডিমা হাছাও',
  Goalpara: 'গোৱালপাৰা',
  Golaghat: 'গোলাঘাট',
  Hailakandi: 'হাইলাকান্দি',
  Hojai: 'হোজাই',
  Jorhat: 'যোৰহাট',
  Kamrup: 'কামৰূপ',
  'Kamrup Metropolitan': 'কামৰূপ মহানগৰ',
  'Karbi Anglong': 'কাৰ্বি আংলং',
  Kokrajhar: 'কোকৰাঝাৰ',
  Lakhimpur: 'লখিমপুৰ',
  Majuli: 'মাজুলী',
  Morigaon: 'মৰিগাঁও',
  Nagaon: 'নগাঁও',
  Nalbari: 'নলবাৰী',
  Sivasagar: 'শিৱসাগৰ',
  Sonitpur: 'শোণিতপুৰ',
  'South Salmara-Mankachar': 'দক্ষিণ শালমাৰা-মানকাচৰ',
  Sribhumi: 'শ্ৰীভূমি',
  Tamulpur: 'তামুলপুৰ',
  Tinsukia: 'তিনিচুকীয়া',
  Udalguri: 'ওদালগুৰি',
  'West Karbi Anglong': 'পশ্চিম কাৰ্বি আংলং'
};

export const FALLBACK_ASSAM_DISTRICTS: string[] = Object.keys(DISTRICT_NAME_AS).sort((a, b) =>
  a.localeCompare(b)
);

/**
 * Normalises subtle spacing/spelling variations from open GeoJSON district files
 * (e.g., "Shivsagar" -> "Sivasagar", "Karimganj" -> "Sribhumi", "Kamrup  Metropolitan" -> "Kamrup Metropolitan").
 */
export function normalizeDistrictName(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').trim();
  const map: Record<string, string> = {
    Shivsagar: 'Sivasagar',
    Sibsagar: 'Sivasagar',
    Karimganj: 'Sribhumi',
    'Kamrup Metropolitan': 'Kamrup Metropolitan',
    'South Salmara-Mankachar': 'South Salmara-Mankachar',
    'West Karbi Anglong': 'West Karbi Anglong'
  };
  return map[cleaned] ?? cleaned;
}

/**
 * Derives the sorted, deduplicated alphabetical district list directly from the map GeoJSON.
 */
export function extractDistrictNamesFromGeoJson(
  geoJson: GeoJSON.FeatureCollection | null
): string[] {
  if (!geoJson || !Array.isArray(geoJson.features) || geoJson.features.length === 0) {
    return FALLBACK_ASSAM_DISTRICTS;
  }
  const set = new Set<string>();
  for (const feature of geoJson.features) {
    const raw = String(feature?.properties?.name ?? feature?.properties?.district ?? '').trim();
    if (!raw) continue;
    set.add(normalizeDistrictName(raw));
  }
  const list = [...set].sort((a, b) => a.localeCompare(b));
  return list.length > 0 ? list : FALLBACK_ASSAM_DISTRICTS;
}

/** Ray-casting check: is point [lng, lat] inside linear ring? */
function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygonCoords(lng: number, lat: number, rings: number[][][]): boolean {
  if (rings.length === 0) return false;
  if (!pointInRing(lng, lat, rings[0])) return false;
  // Exclude interior holes if any
  for (let h = 1; h < rings.length; h++) {
    if (pointInRing(lng, lat, rings[h])) return false;
  }
  return true;
}

/**
 * Detects the exact Assam district containing (lat, lng) using the map's GeoJSON boundaries.
 * Returns null if the coordinates lie outside all Assam district polygons.
 */
export function findDistrictByLatLng(
  geoJson: GeoJSON.FeatureCollection | null,
  lat: number,
  lng: number
): string | null {
  if (!geoJson || !Array.isArray(geoJson.features)) return null;
  for (const feature of geoJson.features) {
    const geom = feature.geometry;
    if (!geom) continue;
    const raw = String(feature?.properties?.name ?? feature?.properties?.district ?? '').trim();
    if (!raw) continue;

    if (geom.type === 'Polygon') {
      if (pointInPolygonCoords(lng, lat, geom.coordinates as number[][][])) {
        return normalizeDistrictName(raw);
      }
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates as number[][][][]) {
        if (pointInPolygonCoords(lng, lat, poly)) {
          return normalizeDistrictName(raw);
        }
      }
    }
  }
  return null;
}
