export type Language = 'en' | 'as';

export type UserRole = 'citizen' | 'volunteer' | 'responder';

export type ReportType = 'water_level' | 'blocked_road' | 'safe_zone' | 'sos';

export type WaterSeverity = 'ankle' | 'knee' | 'waist' | 'above_head';

export type ReportSource = 'app' | 'sms' | 'offline_sync' | 'seed';

export type VerificationStatus = 'unverified' | 'likely' | 'verified' | 'disputed' | 'expired';

export type PhotoVerdict = 'consistent' | 'unclear' | 'inconsistent';

export interface PhotoCheckResult {
  verdict: PhotoVerdict;
  reason: string;
  checkedAt: string;
  source: 'vision_api' | 'unavailable';
}

export interface RoadOpenCorrection {
  reporterId: string;
  createdAt: string;
  note?: string;
}

export interface ResponderOverride {
  status: VerificationStatus;
  by: string;
  at: string;
  reason?: string;
}

export interface FloodReport {
  id: string;
  type: ReportType;
  waterSeverity?: WaterSeverity; // required if type === 'water_level'
  roadBlockedLevel?: 'partial' | 'full'; // optional if type === 'blocked_road'
  peopleCount?: number; // for sos or safe_zone capacity
  note: string;
  lat: number;
  lng: number;
  district: string;
  locationLabel?: string;
  contactName?: string; // PII — responder-only in SOS requests
  phoneNumber?: string; // PII — responder-only via Supabase RLS
  medicalNeeds?: string; // Sensitive — responder-only in SOS requests
  photoPath?: string; // Supabase Storage path inside `report-photos`
  photoDataUrl?: string;
  createdAt: string; // ISO string
  expiresAt: string; // ISO string
  confirmations: number;
  disputes: number;
  duplicateCount: number;
  mergedIds?: string[];
  source: ReportSource;
  verifiedBy?: string[];
  status: 'active' | 'resolved' | 'expired';
  reporterRole: UserRole;
  reporterId?: string; // Authenticated user ID or persistent anonymous device ID
  independentReporterIds?: string[]; // Distinct user/device IDs corroborating this incident
  synced?: boolean;
  urgencyScore?: number; // populated by Agent 2
  urgencyReason?: string;
  aiFlag?: 'verified' | 'duplicate_candidate' | 'needs_review';
  aiNote?: string;
  // AI-assisted verification fields
  photoCheck?: PhotoCheckResult;
  verificationStatus?: VerificationStatus;
  verificationReasons?: string[];
  roadOpenReports?: RoadOpenCorrection[];
  responderOverride?: ResponderOverride;
}

export interface RiverStation {
  id: string;
  river: string;
  riverAs: string;
  station: string;
  stationAs: string;
  district: string;
  lat: number;
  lng: number;
  currentLevelM: number;
  warningLevelM: number;
  dangerLevelM: number;
  highestFloodM: number;
  trend: 'rising' | 'falling' | 'steady';
  dischargeCumecs?: number;
  updatedAt: string;
  source: 'live_glofas' | 'demo';
  note?: string;
}

export interface ResourceInventoryItem {
  id: string;
  name: string;
  nameAs: string;
  category: 'boat' | 'food_kit' | 'medical_kit' | 'volunteer_team' | 'drinking_water';
  total: number;
  available: number;
  depotName: string;
  lat: number;
  lng: number;
}

export interface DispatchPlan {
  id: string;
  createdAt: string;
  status: 'pending_approval' | 'approved' | 'rejected';
  prioritySummary: string;
  assignedDepot: string;
  resourcesAllocated: {
    itemId: string;
    name: string;
    qty: number;
  }[];
  stops: {
    reportId: string;
    label: string;
    district: string;
    peopleCount: number;
    urgencyScore: number;
    lat: number;
    lng: number;
    etaMinutes: number;
    notes: string;
  }[];
  totalDistanceKm: number;
  estimatedTotalMinutes: number;
  avoidedHazards: number;
  rationale: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface RoadNode {
  id: string;
  lat: number;
  lng: number;
  name?: string;
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  distanceM: number;
  roadClass: 'primary' | 'secondary' | 'tertiary' | 'residential' | 'bridge';
  name?: string;
  coords: [number, number][]; // [lat, lng] polyline points
}

export interface RoadGraph {
  district: string;
  source: string;
  updatedAt: string;
  nodes: RoadNode[];
  edges: RoadEdge[];
}

export interface RouteHazardInfo {
  edgeId: string;
  reportId: string;
  type: ReportType;
  severity: string;
  action: 'excluded' | 'penalised';
  penaltyFactor?: number;
}

export interface ComputedRoute {
  ok: boolean;
  reason?: string;
  polyline: [number, number][];
  edgeIds: string[];
  distanceKm: number;
  estimatedMinutes: number;
  hazardsAvoided: RouteHazardInfo[];
  hazardsCrossedRisky: RouteHazardInfo[];
  stopsOrder: {
    id: string;
    label: string;
    lat: number;
    lng: number;
    peopleCount?: number;
    urgencyScore?: number;
    legDistanceKm: number;
  }[];
  computedAt: string;
  dataFreshnessLabel: string;
  isAdvisory: true;
}

export interface PlaceEntry {
  name: string;
  nameAs?: string;
  type: 'district' | 'town' | 'village' | 'landmark';
  district: string;
  lat: number;
  lng: number;
  zoom: number;
}

export type ActivePanel = 'none' | 'report' | 'route' | 'sms' | 'dashboard';
