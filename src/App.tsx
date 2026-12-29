import { useCallback, useEffect, useState } from 'react';
import {
  Map as MapIcon,
  PlusCircle,
  AlertTriangle,
  Route,
  MessageSquare,
  Shield,
  Phone,
  Wifi,
  WifiOff,
  Waves,
  RefreshCw,
  Languages,
  ArrowLeft
} from 'lucide-react';
import type {
  ActivePanel,
  ComputedRoute,
  DispatchPlan,
  FloodReport,
  Language,
  ReportType,
  ResourceInventoryItem,
  RiverStation,
  RoadGraph,
  UserRole,
  VerificationStatus
} from './types';
import { t } from './lib/i18n';
import { DEMO_RIVER_STATIONS, fetchRiverStations } from './lib/waterLevels';
import { SEED_INVENTORY, SEED_REPORTS } from './data/seedData';
import { mergeOrAppendReport } from './lib/geoUtils';
import { getOrCreateDeviceId, requestPhotoCheck, withVerification } from './lib/verification';
import { computeReliefRoute, computeSosUrgencyScore } from './lib/astar';
import {
  cacheData,
  enqueueOfflineReport,
  getQueuedOfflineReports,
  readCachedData,
  removeQueuedReport
} from './lib/db';
import {
  fetchCurrentProfile,
  fetchRemoteInventory,
  fetchRemoteReports,
  insertRemoteReport,
  isSupabaseConfigured,
  submitConfirmationVote,
  subscribeRealtimeReports,
  updateRemoteResourceAvailability,
  type UserProfile
} from './lib/supabase';
import {
  runDispatchProposalAgent,
  runUrgencyRankerAgent,
  runVerifyDedupeAgent,
  type AgentLogEntry
} from './lib/agents';
import { StartScreenPopup } from './components/StartScreenPopup';
import { AssamMap } from './components/AssamMap';
import { ReportSheet } from './components/ReportSheet';
import { RoutePlanner } from './components/RoutePlanner';
import { SmsSimulatorModal } from './components/SmsSimulatorModal';
import { ResponderDashboard } from './components/ResponderDashboard';
import { ResponderLoginScreen } from './components/ResponderLoginScreen';

const STORAGE_KEY_REPORTS = 'resq_reports_v1';
const STORAGE_KEY_INVENTORY = 'resq_inventory_v1';
const STORAGE_KEY_LANG = 'resq_lang_v1';

interface SavedRouteConfig {
  originLat: number;
  originLng: number;
  originLabel: string;
  mode: 'multi_sos' | 'single';
  singleTargetId?: string;
}

export function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_LANG);
    return saved === 'as' ? 'as' : 'en';
  });
  const [role, setRole] = useState<UserRole>('citizen');
  const [authProfile, setAuthProfile] = useState<UserProfile | null>(null);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [loginOpen, setLoginOpen] = useState(false);
  const [startOpen, setStartOpen] = useState<boolean>(true);
  const [scrollToLevelsTrigger, setScrollToLevelsTrigger] = useState<number>(0);
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');
  const [reportDefaultType, setReportDefaultType] = useState<ReportType>('water_level');
  const [reportCoords, setReportCoords] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null
  });
  const [locationPickedFromMap, setLocationPickedFromMap] = useState(false);
  const [pickLocationMode, setPickLocationMode] = useState(false);
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number }>({
    lat: 27.4728,
    lng: 94.912
  });
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(null);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom: number; ts: number } | null>(null);

  // Never show demo data in live mode (Supabase configured).
  const [reports, setReports] = useState<FloodReport[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY_REPORTS);
      if (raw) {
        const parsed = JSON.parse(raw) as FloodReport[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to seed in demo mode only
    }
    return SEED_REPORTS;
  });

  const [inventory, setInventory] = useState<ResourceInventoryItem[]>(() => {
    if (isSupabaseConfigured) return [];
    try {
      const raw = localStorage.getItem(STORAGE_KEY_INVENTORY);
      if (raw) {
        const parsed = JSON.parse(raw) as ResourceInventoryItem[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to seed in demo mode only
    }
    return SEED_INVENTORY;
  });

  const [stations, setStations] = useState<RiverStation[]>(DEMO_RIVER_STATIONS);
  const [liveWaterEnriched, setLiveWaterEnriched] = useState(false);
  const [districtsGeoJson, setDistrictsGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [boundaryGeoJson, setBoundaryGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [riversGeoJson, setRiversGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [roadGraph, setRoadGraph] = useState<RoadGraph | null>(null);
  const [showRoadGraph, setShowRoadGraph] = useState(false);

  const [routeConfig, setRouteConfig] = useState<SavedRouteConfig | null>(null);
  const [activeRoute, setActiveRoute] = useState<ComputedRoute | null>(null);

  const [smsPrefill, setSmsPrefill] = useState<string>('');
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [dispatchPlans, setDispatchPlans] = useState<DispatchPlan[]>([]);
  const [agentLogs, setAgentLogs] = useState<AgentLogEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const isOffline = simulateOffline || !browserOnline;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3400);
  }, []);

  // Persist local demo state ONLY when NOT in live Supabase mode
  useEffect(() => {
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_KEY_REPORTS, JSON.stringify(reports));
    } catch {
      // Ignore quota errors (e.g. huge photo)
    }
  }, [reports]);

  useEffect(() => {
    if (isSupabaseConfigured) return;
    localStorage.setItem(STORAGE_KEY_INVENTORY, JSON.stringify(inventory));
  }, [inventory]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY_LANG, lang);
  }, [lang]);

  // Sync Home <-> Map with browser/phone Back button using History API
  useEffect(() => {
    const initialState = window.history.state as { view?: string } | null;
    if (!initialState || (initialState.view !== 'home' && initialState.view !== 'map')) {
      window.history.replaceState({ view: 'home' }, '');
    } else if (initialState.view === 'map') {
      setStartOpen(false);
    }

    const onPopState = (event: PopStateEvent) => {
      const state = event.state as { view?: string } | null;
      if (state?.view === 'map') {
        setStartOpen(false);
      } else {
        setActivePanel('none');
        setStartOpen(true);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToMap = useCallback((panel: ActivePanel = 'none') => {
    const curState = window.history.state as { view?: string } | null;
    if (curState?.view !== 'map') {
      window.history.pushState({ view: 'map' }, '');
    }
    setStartOpen(false);
    setActivePanel(panel);
  }, []);

  const navigateToHome = useCallback((scrollToLevels = false) => {
    setActivePanel('none');
    if (scrollToLevels) {
      setScrollToLevelsTrigger((n) => n + 1);
    }
    const curState = window.history.state as { view?: string } | null;
    if (curState?.view === 'map') {
      window.history.back();
    } else {
      window.history.replaceState({ view: 'home' }, '');
      setStartOpen(true);
    }
  }, []);

  // Network listeners
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load queued offline count on start
  useEffect(() => {
    getQueuedOfflineReports()
      .then((q) => setQueuedCount(q.length))
      .catch(() => {});
  }, []);

  // Fetch river levels (always shown with prominent "DEMO DATA, NOT REAL" label; demo reports/SOS stay hidden in live mode)
  useEffect(() => {
    void fetchRiverStations(simulateOffline).then((res) => {
      setStations(res.stations);
      setLiveWaterEnriched(res.liveEnriched);
    });
  }, [simulateOffline]);

  // Load Assam 35-district GeoJSON once (shared by map & DistrictPicker)
  useEffect(() => {
    fetch('/data/assam-districts.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.type === 'FeatureCollection') {
          setDistrictsGeoJson(data as GeoJSON.FeatureCollection);
          void cacheData('assam_districts_geojson', data);
        }
      })
      .catch(async () => {
        const cached = await readCachedData<GeoJSON.FeatureCollection>('assam_districts_geojson');
        if (cached) setDistrictsGeoJson(cached);
      });
  }, []);

  // Load Assam state boundary GeoJSON once (OSM ISO3166-2=IN-AS, cached in IndexedDB for offline)
  useEffect(() => {
    fetch('/data/assam-boundary.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.type === 'FeatureCollection') {
          setBoundaryGeoJson(data as GeoJSON.FeatureCollection);
          void cacheData('assam_boundary_geojson', data);
        }
      })
      .catch(async () => {
        const cached = await readCachedData<GeoJSON.FeatureCollection>('assam_boundary_geojson');
        if (cached) setBoundaryGeoJson(cached);
      });
  }, []);

  // Load Assam rivers GeoJSON once (real Overpass waterway=river extract, cached in IndexedDB for offline)
  useEffect(() => {
    fetch('/data/assam-rivers.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.type === 'FeatureCollection') {
          setRiversGeoJson(data as GeoJSON.FeatureCollection);
          void cacheData('assam_rivers_geojson', data);
        }
      })
      .catch(async () => {
        const cached = await readCachedData<GeoJSON.FeatureCollection>('assam_rivers_geojson');
        if (cached) setRiversGeoJson(cached);
      });
  }, []);

  // Load Dibrugarh OSM road graph (network -> IndexedDB offline cache)
  useEffect(() => {
    fetch('/data/dibrugarh-roads.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: RoadGraph | null) => {
        if (data && Array.isArray(data.nodes) && Array.isArray(data.edges)) {
          setRoadGraph(data);
          void cacheData('dibrugarh_road_graph', data);
        }
      })
      .catch(async () => {
        const cached = await readCachedData<RoadGraph>('dibrugarh_road_graph');
        if (cached) setRoadGraph(cached);
      });
  }, []);

  // Connect to Supabase realtime if configured; otherwise enable live cross-tab BroadcastChannel sync
  useEffect(() => {
    const isResponderRole = role === 'responder';

    if (isSupabaseConfigured) {
      void fetchCurrentProfile().then((prof) => {
        setAuthProfile(prof);
        setRole(prof ? prof.role : 'citizen');
      });
      void fetchRemoteReports(isResponderRole).then((remote) => {
        // In live mode, replace with exact DB result (even if empty — never fall back to demo seed).
        setReports(remote ?? []);
      });
      void fetchRemoteInventory().then((inv) => {
        setInventory(inv ?? []);
      });
      return subscribeRealtimeReports(
        isResponderRole,
        (incoming) => {
          setReports((prev) => mergeOrAppendReport(prev, incoming, 180).reports);
          showToast(`Live update: New ${incoming.type.replace('_', ' ')} pin in ${incoming.district}!`);
        },
        (targetId, vote) => {
          setReports((prev) =>
            prev.map((r) =>
              r.id === targetId
                ? {
                    ...r,
                    confirmations: vote === 'confirm' ? r.confirmations + 1 : r.confirmations,
                    disputes: vote === 'dispute' ? r.disputes + 1 : r.disputes
                  }
                : r
            )
          );
        },
        (updatedItem) => {
          setInventory((prev) => prev.map((it) => (it.id === updatedItem.id ? updatedItem : it)));
        }
      );
    }

    // Local Demo Realtime Sync across browser tabs/windows via BroadcastChannel + storage event
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('resq-assam-live');
      channel.onmessage = (ev) => {
        const msg = ev.data as { kind?: string; report?: FloodReport; targetId?: string; vote?: 'confirm' | 'dispute' };
        if (msg?.kind === 'new_report' && msg.report) {
          const incoming = msg.report;
          setReports((prev) => mergeOrAppendReport(prev, incoming, 180).reports);
          showToast(`Live sync: New ${incoming.type.replace('_', ' ')} pin in ${incoming.district}!`);
        } else if (msg?.kind === 'vote' && msg.targetId && msg.vote) {
          setReports((prev) =>
            prev.map((r) =>
              r.id === msg.targetId
                ? {
                    ...r,
                    confirmations: msg.vote === 'confirm' ? r.confirmations + 1 : r.confirmations,
                    disputes: msg.vote === 'dispute' ? r.disputes + 1 : r.disputes
                  }
                : r
            )
          );
        }
      };
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY_REPORTS && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as FloodReport[];
          if (Array.isArray(parsed)) setReports(parsed);
        } catch {
          // Ignore malformed JSON
        }
      } else if (ev.key === STORAGE_KEY_INVENTORY && ev.newValue) {
        try {
          const parsed = JSON.parse(ev.newValue) as ResourceInventoryItem[];
          if (Array.isArray(parsed)) setInventory(parsed);
        } catch {
          // Ignore malformed JSON
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      channel?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, [role, authRefreshTick, showToast]);

  // Auto-recalculate A* relief route whenever reports or roadGraph change
  useEffect(() => {
    if (!routeConfig || !roadGraph) return;
    const stops =
      routeConfig.mode === 'single' && routeConfig.singleTargetId
        ? reports
            .filter((r) => r.id === routeConfig.singleTargetId)
            .map((r) => ({
              id: r.id,
              label: r.locationLabel || r.id,
              lat: r.lat,
              lng: r.lng,
              peopleCount: r.peopleCount
            }))
        : reports
            .filter((r) => r.status === 'active' && r.district === 'Dibrugarh' && r.type === 'sos' && r.aiFlag !== 'duplicate_candidate')
            .map((r) => {
              const { score } = computeSosUrgencyScore(r, reports);
              return {
                id: r.id,
                label: r.locationLabel || r.id,
                lat: r.lat,
                lng: r.lng,
                peopleCount: r.peopleCount ?? 1,
                urgencyScore: score
              };
            });

    const computed = computeReliefRoute({
      graph: roadGraph,
      origin: { lat: routeConfig.originLat, lng: routeConfig.originLng, label: routeConfig.originLabel },
      stops,
      reports,
      prioritiseStops: routeConfig.mode === 'multi_sos'
    });
    setActiveRoute(computed);
  }, [reports, roadGraph, routeConfig]);

  // Sync IndexedDB offline queue on reconnect.
  // CRITICAL: Remove a queued report ONLY after a successful upload; keep failures for retry.
  const syncOfflineQueue = useCallback(async () => {
    const queued = await getQueuedOfflineReports();
    if (queued.length === 0) {
      setQueuedCount(0);
      setSyncError(null);
      return;
    }

    setIsSyncing(true);
    setSyncError(null);
    let syncedNow = 0;
    let failedNow = 0;
    let lastErr = '';

    for (const item of queued) {
      const ready: FloodReport = { ...item, synced: true, source: 'offline_sync' };
      try {
        if (isSupabaseConfigured) {
          const uploadRes = await insertRemoteReport(ready);
          if (!uploadRes.ok) {
            failedNow++;
            lastErr = uploadRes.error ?? 'Upload failed.';
            // DO NOT remove from IndexedDB queue on failure!
            continue;
          }
        } else if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('resq-assam-live');
          ch.postMessage({ kind: 'new_report', report: ready });
          ch.close();
        }
        await removeQueuedReport(item.id);
        setReports((prev) =>
          prev.some((r) => r.id === ready.id)
            ? prev.map((r) => (r.id === ready.id ? ready : r))
            : mergeOrAppendReport(prev, ready, 180).reports
        );
        syncedNow++;
      } catch (err) {
        failedNow++;
        lastErr = err instanceof Error ? err.message : 'Network error.';
      }
    }

    const remaining = await getQueuedOfflineReports();
    setQueuedCount(remaining.length);
    setIsSyncing(false);

    if (failedNow > 0) {
      setSyncError(`${failedNow} queued report(s) failed to upload: ${lastErr}`);
      showToast(`Sync failed for ${failedNow} report(s). Tap Retry to try again.`);
    } else if (syncedNow > 0) {
      setSyncError(null);
      showToast(`Synced ${syncedNow} queued offline report(s)!`);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isOffline && queuedCount > 0 && !isSyncing && !syncError) {
      void syncOfflineQueue();
    }
  }, [isOffline, queuedCount, isSyncing, syncError, syncOfflineQueue]);

  // Submit new report (queue in IndexedDB if offline OR if live upload fails)
  const handleSubmitReport = async (incoming: FloodReport) => {
    const reportWithReporter: FloodReport = {
      ...incoming,
      reporterId: authProfile?.id || getOrCreateDeviceId(),
      independentReporterIds: [authProfile?.id || getOrCreateDeviceId()]
    };

    if (isOffline) {
      await enqueueOfflineReport(withVerification(reportWithReporter, stations));
      const q = await getQueuedOfflineReports();
      setQueuedCount(q.length);
      setReports(
        (prev) =>
          mergeOrAppendReport(prev, withVerification({ ...reportWithReporter, synced: false }, stations), 250, 6)
            .reports
      );
      showToast('Offline: Report queued in IndexedDB. Will sync on reconnect.');
      return;
    }

    if (isSupabaseConfigured) {
      const uploadRes = await insertRemoteReport(reportWithReporter);
      if (!uploadRes.ok) {
        // Keep safely in IndexedDB queue for retry instead of losing data!
        await enqueueOfflineReport(withVerification(reportWithReporter, stations));
        const q = await getQueuedOfflineReports();
        setQueuedCount(q.length);
        setSyncError(`Upload failed: ${uploadRes.error ?? 'Unknown error'}`);
        showToast('Upload failed — report saved in offline queue for retry.');
        return;
      }
    } else if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('resq-assam-live');
      ch.postMessage({ kind: 'new_report', report: reportWithReporter });
      ch.close();
    }

    // Show immediately (never wait on AI photo check — SOS always appears instantly!)
    let mergedId: string | null = null;
    const verifiedImmediate = withVerification(reportWithReporter, stations);
    setReports((prev) => {
      const res = mergeOrAppendReport(prev, verifiedImmediate, 250, 6);
      mergedId = res.mergedIntoId;
      return res.reports;
    });
    setFocusTarget({ lat: reportWithReporter.lat, lng: reportWithReporter.lng, zoom: 14, ts: Date.now() });
    showToast(
      mergedId
        ? `Grouped into nearby incident (${mergedId}).`
        : reportWithReporter.source === 'sms'
          ? `SMS parsed! Dropped ${reportWithReporter.type.replace('_', ' ')} pin (${reportWithReporter.district}).`
          : reportWithReporter.type === 'sos'
            ? `SOS shown immediately (never auto-merged) in ${reportWithReporter.district}.`
            : `Report pinned in ${reportWithReporter.district}!`
    );

    // Non-blocking background photo check (AI failure or missing photo NEVER blocks report)
    if (reportWithReporter.photoDataUrl) {
      const targetId = mergedId ?? reportWithReporter.id;
      void requestPhotoCheck(reportWithReporter).then((check) => {
        setReports((prev) =>
          prev.map((r) =>
            r.id === targetId ? withVerification({ ...r, photoCheck: check }, stations) : r
          )
        );
      });
    }
  };

  const handleConfirm = (id: string) => {
    const target = reports.find((r) => r.id === id);
    setReports((prev) =>
      prev.map((r) => (r.id === id ? { ...r, confirmations: r.confirmations + 1 } : r))
    );
    if (isSupabaseConfigured) {
      void submitConfirmationVote(id, target?.type === 'sos', 'confirm', role);
    } else if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('resq-assam-live');
      ch.postMessage({ kind: 'vote', targetId: id, vote: 'confirm' });
      ch.close();
    }
    showToast('Report confirmed (+1).');
  };

  const handleDispute = (id: string) => {
    const target = reports.find((r) => r.id === id);
    setReports((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const disputes = r.disputes + 1;
        // Auto-expire if heavily disputed
        const status = disputes >= r.confirmations + 3 ? 'expired' : r.status;
        return { ...r, disputes, status };
      })
    );
    if (isSupabaseConfigured) {
      void submitConfirmationVote(id, target?.type === 'sos', 'dispute', role);
    } else if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('resq-assam-live');
      ch.postMessage({ kind: 'vote', targetId: id, vote: 'dispute' });
      ch.close();
    }
    showToast('Dispute recorded.');
  };

  const handleAdjustInventory = (id: string, delta: number) => {
    if (role !== 'responder') {
      showToast('Only responders can manage resources.');
      return;
    }
    setInventory((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextAvail = Math.max(0, Math.min(item.total, item.available + delta));
        if (isSupabaseConfigured) {
          void updateRemoteResourceAvailability(id, nextAvail);
        }
        return { ...item, available: nextAvail };
      })
    );
  };

  const handleMarkRoadOpen = (id: string) => {
    const reporterId = authProfile?.id || getOrCreateDeviceId();
    setReports((prev) =>
      prev.map((r) => {
        if (r.id !== id || r.type !== 'blocked_road') return r;
        const existingCorrections = r.roadOpenReports ?? [];
        const alreadyReported = existingCorrections.some((c) => c.reporterId === reporterId);
        const nextCorrections = alreadyReported
          ? existingCorrections
          : [...existingCorrections, { reporterId, createdAt: new Date().toISOString(), note: 'User marked road open' }];
        return withVerification({ ...r, roadOpenReports: nextCorrections }, stations);
      })
    );
    showToast('Marked "Road is Open" — report flagged Disputed. Routing stays blocked until responder confirms.');
  };

  const handleOverrideVerification = (id: string, nextStatus: VerificationStatus) => {
    if (role !== 'responder') {
      showToast('Only responders can override verification status.');
      return;
    }
    const by = authProfile?.displayName || 'Responder';
    setReports((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const override = {
          status: nextStatus,
          by,
          at: new Date().toISOString(),
          reason: `Manually set to ${nextStatus} by ${by}`
        };
        const updatedStatus = nextStatus === 'expired' ? 'expired' : 'active';
        return withVerification({ ...r, status: updatedStatus, responderOverride: override }, stations);
      })
    );
    showToast(`Responder override applied: ${nextStatus.toUpperCase()}.`);
  };

  // AI Agent Handlers
  const handleRunAgent1 = () => {
    const res = runVerifyDedupeAgent(reports, inventory, roadGraph, stations);
    setReports(res.updatedReports);
    setAgentLogs((prev) => [res.log, ...prev]);
    showToast(res.log.summary);
  };

  const handleRunAgent2 = () => {
    const res = runUrgencyRankerAgent(reports, inventory, roadGraph);
    setReports(res.updatedReports);
    setAgentLogs((prev) => [res.log, ...prev]);
    showToast(res.log.summary);
  };

  const handleRunAgent3 = () => {
    const res = runDispatchProposalAgent(reports, inventory, roadGraph);
    setAgentLogs((prev) => [res.log, ...prev]);
    if (res.plan) {
      setDispatchPlans((prev) => [res.plan!, ...prev]);
      showToast('Dispatch plan proposed — awaiting your approval!');
    } else {
      showToast(res.log.summary);
    }
  };

  const handleMergeDuplicate = (duplicateId: string) => {
    const target = reports.find((r) => r.id === duplicateId);
    if (!target) return;
    if (target.type === 'sos') {
      showToast('SOS requests are never auto-merged. Verify individually.');
      return;
    }
    setReports((prev) => {
      const dup = prev.find((r) => r.id === duplicateId);
      if (!dup || dup.type === 'sos') return prev;
      const others = prev.filter((r) => r.id !== duplicateId);
      return mergeOrAppendReport(others, dup, 400).reports;
    });
    showToast('Duplicate report merged into primary pin.');
  };

  const handleApprovePlan = (planId: string) => {
    const plan = dispatchPlans.find((p) => p.id === planId);
    if (!plan) return;
    setDispatchPlans((prev) =>
      prev.map((p) =>
        p.id === planId
          ? { ...p, status: 'approved', approvedBy: role.toUpperCase(), approvedAt: new Date().toISOString() }
          : p
      )
    );
    // Deduct allocated inventory upon human approval
    setInventory((prev) =>
      prev.map((item) => {
        const alloc = plan.resourcesAllocated.find((a) => a.itemId === item.id);
        return alloc ? { ...item, available: Math.max(0, item.available - alloc.qty) } : item;
      })
    );
    // Automatically show approved route on Dibrugarh map
    setSelectedDistrict('Dibrugarh');
    setRouteConfig({
      originLat: 27.4728,
      originLng: 94.912,
      originLabel: plan.assignedDepot,
      mode: 'multi_sos'
    });
    showToast('Dispatch approved! Inventory updated & advisory route mapped.');
  };

  const handleRejectPlan = (planId: string) => {
    setDispatchPlans((prev) =>
      prev.map((p) => (p.id === planId ? { ...p, status: 'rejected' } : p))
    );
    showToast('Dispatch proposal rejected.');
  };

  const openReportModal = (type: ReportType, lat?: number, lng?: number, pickedFromMap = false) => {
    setReportDefaultType(type);
    if (type === 'sos' && !pickedFromMap) {
      // Never default SOS location — force GPS request or explicit map pick.
      setReportCoords({ lat: null, lng: null });
      setLocationPickedFromMap(false);
    } else if (lat !== undefined && lng !== undefined) {
      setReportCoords({ lat, lng });
      setLocationPickedFromMap(pickedFromMap);
    } else {
      setReportCoords({ lat: mapCenter.lat, lng: mapCenter.lng });
      setLocationPickedFromMap(false);
    }
    setPickLocationMode(false);
    navigateToMap('report');
  };

  return (
    <div className="app-shell">
      {/* Start Screen / Home Page with Water-Flow Background */}
      <StartScreenPopup
        open={startOpen}
        scrollToLevelsTrigger={scrollToLevelsTrigger}
        lang={lang}
        stations={stations}
        liveEnriched={liveWaterEnriched}
        onClose={() => navigateToMap('none')}
        onOpenMap={() => {
          setSelectedDistrict(null);
          setResetTrigger((c) => c + 1);
          navigateToMap('none');
        }}
        onReport={() => openReportModal('water_level', 27.4728, 94.912)}
        onNeedHelp={() => openReportModal('sos')}
      />

      {/* Top Header */}
      <header className="top-header">
        <div className="brand-group">
          <button
            type="button"
            className="btn-home-back"
            onClick={() => navigateToHome(false)}
            aria-label={`Back to ${t(lang, 'home')}`}
            title={`Back to ${t(lang, 'home')}`}
          >
            <ArrowLeft size={17} /> <span>{t(lang, 'home')}</span>
          </button>

          <button
            type="button"
            className="brand-btn hide-sm"
            onClick={() => navigateToHome(false)}
            title="Show Home Screen & River Levels"
          >
            <img src="/favicon.svg" alt="ResQ logo" className="brand-logo-mark" />
            <span className="brand-title">
              Res<span>Q</span>
            </span>
          </button>
        </div>

        <div className="header-actions">
          {/* Prominent Assam Map Button */}
          <button
            type="button"
            className="btn-assam-map"
            onClick={() => {
              navigateToMap('none');
              setSelectedDistrict(null);
              setResetTrigger((c) => c + 1);
            }}
          >
            <MapIcon size={16} /> {t(lang, 'assamMap')}
          </button>

          {/* Language Toggle EN / অসমীয়া */}
          <button
            type="button"
            className="pill-btn pill-btn-cyan"
            onClick={() => setLang((l) => (l === 'en' ? 'as' : 'en'))}
            aria-label="Toggle English or Assamese language"
            title="Switch English / অসমীয়া"
          >
            <Languages size={15} /> {lang === 'en' ? 'অসমীয়া' : 'EN'}
          </button>

          {/* Emergency 112 */}
          <a href="tel:112" className="btn-112" aria-label={t(lang, 'call112')}>
            <Phone size={15} /> 112
          </a>
        </div>
      </header>

      {/* Secondary Status Strip */}
      <div className="status-strip">
        <div className="status-group">
          <button
            type="button"
            className={`badge ${isOffline ? 'badge-white' : 'badge-cyan'}`}
            style={{ cursor: 'pointer' }}
            onClick={() => setSimulateOffline((v) => !v)}
            title="Click to simulate offline/online mode for PWA & IndexedDB testing"
          >
            {isOffline ? <WifiOff size={11} /> : <Wifi size={11} />}
            {isOffline ? t(lang, 'offline') : t(lang, 'online')}
          </button>

          {queuedCount > 0 && (
            <button
              type="button"
              className="badge badge-outline-cyan"
              style={{ cursor: 'pointer' }}
              disabled={isSyncing}
              onClick={() => void syncOfflineQueue()}
              title={syncError ?? 'Sync queued offline reports'}
            >
              <RefreshCw size={11} />{' '}
              {isSyncing
                ? 'Syncing...'
                : syncError
                  ? `Retry Sync (${queuedCount})`
                  : `${t(lang, 'pendingQueue')}: ${queuedCount}`}
            </button>
          )}

          <button
            type="button"
            className="badge badge-outline-white"
            style={{ cursor: 'pointer' }}
            onClick={() => navigateToHome(true)}
          >
            <Waves size={11} /> {t(lang, 'freshStartPopup')}
          </button>

          <span className="badge badge-outline-cyan">
            {isSupabaseConfigured ? t(lang, 'supabaseLive') : t(lang, 'supabaseDemo')}
          </span>
        </div>

        <div className="status-group">
          {isSupabaseConfigured ? (
            <button
              type="button"
              className="badge badge-outline-cyan"
              style={{ cursor: 'pointer' }}
              onClick={() => setLoginOpen(true)}
            >
              {authProfile ? `${authProfile.role.toUpperCase()} · ACCOUNT` : 'RESPONDER LOGIN'}
            </button>
          ) : (
            <>
              <label htmlFor="role-switcher" style={{ opacity: 0.78, fontWeight: 700 }}>
                {t(lang, 'roleLabel')}
              </label>
              <select
                id="role-switcher"
                className="role-select"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                <option value="citizen">{t(lang, 'roleCitizen')}</option>
                <option value="volunteer">{t(lang, 'roleVolunteer')}</option>
                <option value="responder">{t(lang, 'roleResponder')}</option>
              </select>
            </>
          )}
        </div>
      </div>

      {/* Sync Error Banner with Retry button */}
      {syncError && queuedCount > 0 && (
        <div
          className="callout"
          role="alert"
          style={{
            margin: '0 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            borderRadius: 0,
            borderTop: 'none'
          }}
        >
          <span style={{ fontSize: '0.8rem' }}>{syncError}</span>
          <button
            type="button"
            className="pill-btn pill-btn-cyan"
            style={{ minHeight: 32 }}
            onClick={() => void syncOfflineQueue()}
          >
            Retry Sync
          </button>
        </div>
      )}

      {/* Main Interactive Assam Map */}
      <AssamMap
        lang={lang}
        reports={reports}
        geoJsonData={districtsGeoJson}
        boundaryGeoJson={boundaryGeoJson}
        riversGeoJson={riversGeoJson}
        selectedDistrict={selectedDistrict}
        onSelectDistrict={setSelectedDistrict}
        activeRoute={activeRoute}
        roadGraph={roadGraph}
        showRoadGraph={showRoadGraph}
        focusTarget={focusTarget}
        onCenterChange={(lat, lng) => setMapCenter({ lat, lng })}
        onConfirmReport={handleConfirm}
        onDisputeReport={handleDispute}
        onMarkRoadOpen={handleMarkRoadOpen}
        onQuickReportAt={(lat, lng) => openReportModal('water_level', lat, lng, true)}
        pickLocationMode={pickLocationMode}
        onPickLocation={(lat, lng) => {
          setPickLocationMode(false);
          openReportModal(reportDefaultType, Number(lat.toFixed(5)), Number(lng.toFixed(5)), true);
        }}
        onCancelPickLocation={() => {
          setPickLocationMode(false);
          setActivePanel('report');
        }}
        resetTrigger={resetTrigger}
        simulateOffline={simulateOffline}
      />

      {/* Mobile-First Bottom Action Nav */}
      <nav className="bottom-nav" aria-label="Primary actions">
        <button
          type="button"
          className={`nav-btn ${activePanel === 'report' && reportDefaultType !== 'sos' ? 'active' : ''}`}
          onClick={() => openReportModal('water_level')}
        >
          <PlusCircle size={20} />
          <span>{t(lang, 'report')}</span>
        </button>

        <button
          type="button"
          className={`nav-btn nav-btn-sos ${activePanel === 'report' && reportDefaultType === 'sos' ? 'active' : ''}`}
          onClick={() => openReportModal('sos')}
        >
          <AlertTriangle size={20} />
          <span>{t(lang, 'sosShort')}</span>
        </button>

        <button
          type="button"
          className={`nav-btn ${activePanel === 'route' ? 'active' : ''}`}
          onClick={() => {
            setSelectedDistrict('Dibrugarh');
            setFocusTarget({ lat: 27.4728, lng: 94.912, zoom: 13, ts: Date.now() });
            setActivePanel('route');
          }}
        >
          <Route size={20} />
          <span>{t(lang, 'route')}</span>
        </button>

        <button
          type="button"
          className={`nav-btn ${activePanel === 'sms' ? 'active' : ''}`}
          onClick={() => setActivePanel('sms')}
        >
          <MessageSquare size={20} />
          <span>{t(lang, 'smsSim')}</span>
        </button>

        <button
          type="button"
          className={`nav-btn ${activePanel === 'dashboard' || loginOpen ? 'active' : ''}`}
          onClick={() => {
            if (isSupabaseConfigured && authProfile?.role !== 'responder') {
              setLoginOpen(true);
            } else {
              setActivePanel('dashboard');
            }
          }}
        >
          <Shield size={20} />
          <span>{t(lang, 'dashboard')}</span>
        </button>
      </nav>

      {/* Modals / Bottom Sheets */}
      <ReportSheet
        key={`${reportDefaultType}-${reportCoords.lat ?? 'none'}-${reportCoords.lng ?? 'none'}-${locationPickedFromMap ? 'p' : 'g'}-${activePanel}`}
        open={activePanel === 'report'}
        lang={lang}
        role={role}
        defaultType={reportDefaultType}
        defaultLat={reportCoords.lat}
        defaultLng={reportCoords.lng}
        locationPickedFromMap={locationPickedFromMap}
        districtsGeoJson={districtsGeoJson}
        isOffline={isOffline}
        onClose={() => setActivePanel('none')}
        onRequestMapPick={(curType) => {
          setReportDefaultType(curType);
          setActivePanel('none');
          setPickLocationMode(true);
          showToast('Tap anywhere on the map to place your pin.');
        }}
        onSubmit={(rep) => void handleSubmitReport(rep)}
        onOpenSmsSim={(code) => {
          setSmsPrefill(code);
          setActivePanel('sms');
        }}
      />

      <RoutePlanner
        open={activePanel === 'route'}
        lang={lang}
        roadGraph={roadGraph}
        reports={reports}
        activeRoute={activeRoute}
        showRoadGraph={showRoadGraph}
        onToggleRoadGraph={() => setShowRoadGraph((v) => !v)}
        onClose={() => setActivePanel('none')}
        onCalculate={(cfg) => {
          setSelectedDistrict('Dibrugarh');
          setRouteConfig(cfg);
          showToast('Advisory A* relief route computed — recalculates live on changes.');
        }}
        onClearRoute={() => {
          setRouteConfig(null);
          setActiveRoute(null);
        }}
      />

      <SmsSimulatorModal
        open={activePanel === 'sms'}
        lang={lang}
        districtsGeoJson={districtsGeoJson}
        prefillCode={smsPrefill}
        onClose={() => setActivePanel('none')}
        onInjectReport={(rep) => void handleSubmitReport(rep)}
      />

      <ResponderDashboard
        open={activePanel === 'dashboard'}
        lang={lang}
        role={role}
        authProfile={authProfile}
        onAuthChange={() => setAuthRefreshTick((t) => t + 1)}
        reports={reports}
        stations={stations}
        inventory={inventory}
        roadGraph={roadGraph}
        dispatchPlans={dispatchPlans}
        agentLogs={agentLogs}
        onClose={() => setActivePanel('none')}
        onRunAgent1={handleRunAgent1}
        onRunAgent2={handleRunAgent2}
        onRunAgent3={handleRunAgent3}
        onMergeDuplicate={handleMergeDuplicate}
        onApprovePlan={handleApprovePlan}
        onRejectPlan={handleRejectPlan}
        onAdjustInventory={handleAdjustInventory}
        onMarkRoadOpen={handleMarkRoadOpen}
        onOverrideVerification={handleOverrideVerification}
        onFocusMap={(lat, lng, zoom = 14) => setFocusTarget({ lat, lng, zoom, ts: Date.now() })}
      />

      <ResponderLoginScreen
        open={loginOpen}
        lang={lang}
        authProfile={authProfile}
        onClose={() => setLoginOpen(false)}
        onAuthSuccess={() => {
          setAuthRefreshTick((t) => t + 1);
          setLoginOpen(false);
        }}
      />

      {/* Toast Feedback */}
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
