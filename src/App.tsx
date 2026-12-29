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
  UserRole
} from './types';
import { t } from './lib/i18n';
import { DEMO_RIVER_STATIONS, fetchRiverStations } from './lib/waterLevels';
import { SEED_INVENTORY, SEED_REPORTS } from './data/seedData';
import { mergeOrAppendReport } from './lib/geoUtils';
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
  updateRemoteResourceAvailability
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
  const [startOpen, setStartOpen] = useState<boolean>(true);
  const [scrollToLevelsTrigger, setScrollToLevelsTrigger] = useState<number>(0);
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');
  const [reportDefaultType, setReportDefaultType] = useState<ReportType>('water_level');
  const [reportCoords, setReportCoords] = useState<{ lat: number; lng: number }>({
    lat: 27.4728,
    lng: 94.912
  });
  const [mapCenter, setMapCenter] = useState<{ lat: number; lng: number }>({
    lat: 27.4728,
    lng: 94.912
  });
  const [selectedDistrict, setSelectedDistrict] = useState<string | null>(null);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number; zoom: number; ts: number } | null>(null);

  const [reports, setReports] = useState<FloodReport[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_REPORTS);
      if (raw) {
        const parsed = JSON.parse(raw) as FloodReport[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to seed
    }
    return SEED_REPORTS;
  });

  const [inventory, setInventory] = useState<ResourceInventoryItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_INVENTORY);
      if (raw) {
        const parsed = JSON.parse(raw) as ResourceInventoryItem[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to seed
    }
    return SEED_INVENTORY;
  });

  const [stations, setStations] = useState<RiverStation[]>(DEMO_RIVER_STATIONS);
  const [liveWaterEnriched, setLiveWaterEnriched] = useState(false);
  const [districtsGeoJson, setDistrictsGeoJson] = useState<GeoJSON.FeatureCollection | null>(null);
  const [roadGraph, setRoadGraph] = useState<RoadGraph | null>(null);
  const [showRoadGraph, setShowRoadGraph] = useState(false);

  const [routeConfig, setRouteConfig] = useState<SavedRouteConfig | null>(null);
  const [activeRoute, setActiveRoute] = useState<ComputedRoute | null>(null);

  const [smsPrefill, setSmsPrefill] = useState<string>('');
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(navigator.onLine);
  const [queuedCount, setQueuedCount] = useState(0);

  const [dispatchPlans, setDispatchPlans] = useState<DispatchPlan[]>([]);
  const [agentLogs, setAgentLogs] = useState<AgentLogEntry[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const isOffline = simulateOffline || !browserOnline;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3400);
  }, []);

  // Persist local demo state
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_REPORTS, JSON.stringify(reports));
    } catch {
      // Ignore quota errors (e.g. huge photo)
    }
  }, [reports]);

  useEffect(() => {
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

  // Fetch river levels (Open-Meteo GloFAS discharge + labelled DEMO stage heights)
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
        if (prof) setRole(prof.role);
      });
      void fetchRemoteReports(isResponderRole).then((remote) => {
        if (remote && remote.length > 0) setReports(remote);
      });
      void fetchRemoteInventory().then((inv) => {
        if (inv && inv.length > 0) setInventory(inv);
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
  }, [role, showToast]);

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

  // Sync IndexedDB offline queue on reconnect
  const syncOfflineQueue = useCallback(async () => {
    const queued = await getQueuedOfflineReports();
    if (queued.length === 0) return;

    let syncedNow = 0;
    for (const item of queued) {
      const ready: FloodReport = { ...item, synced: true, source: 'offline_sync' };
      setReports((prev) => mergeOrAppendReport(prev, ready, 180).reports);
      if (isSupabaseConfigured) {
        await insertRemoteReport(ready);
      } else if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('resq-assam-live');
        ch.postMessage({ kind: 'new_report', report: ready });
        ch.close();
      }
      await removeQueuedReport(item.id);
      syncedNow++;
    }
    setQueuedCount(0);
    showToast(`Synced ${syncedNow} queued offline report(s) to map!`);
  }, [showToast]);

  useEffect(() => {
    if (!isOffline && queuedCount > 0) {
      void syncOfflineQueue();
    }
  }, [isOffline, queuedCount, syncOfflineQueue]);

  // Submit new report (either immediate or queued to IndexedDB if offline)
  const handleSubmitReport = async (incoming: FloodReport) => {
    if (isOffline) {
      await enqueueOfflineReport(incoming);
      setQueuedCount((c) => c + 1);
      // Still show locally as unsynced preview pin so user sees feedback
      setReports((prev) => mergeOrAppendReport(prev, { ...incoming, synced: false }, 180).reports);
      showToast('Offline: Report queued in IndexedDB. Will sync on reconnect.');
      return;
    }

    let mergedId: string | null = null;
    setReports((prev) => {
      const res = mergeOrAppendReport(prev, incoming, 180);
      mergedId = res.mergedIntoId;
      return res.reports;
    });
    if (isSupabaseConfigured) {
      void insertRemoteReport(incoming);
    } else if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('resq-assam-live');
      ch.postMessage({ kind: 'new_report', report: incoming });
      ch.close();
    }
    setFocusTarget({ lat: incoming.lat, lng: incoming.lng, zoom: 14, ts: Date.now() });
    showToast(
      mergedId
        ? `Duplicate nearby detected — merged into existing pin (${mergedId}).`
        : incoming.source === 'sms'
          ? `SMS parsed! Dropped ${incoming.type.replace('_', ' ')} pin.`
          : `Report pinned on Assam Map!`
    );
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

  // AI Agent Handlers
  const handleRunAgent1 = () => {
    const res = runVerifyDedupeAgent(reports, inventory, roadGraph);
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
    setReports((prev) => {
      const dup = prev.find((r) => r.id === duplicateId);
      if (!dup) return prev;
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

  const openReportModal = (type: ReportType, lat?: number, lng?: number) => {
    setReportDefaultType(type);
    setReportCoords({ lat: lat ?? mapCenter.lat, lng: lng ?? mapCenter.lng });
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
        onNeedHelp={() => openReportModal('sos', 27.4728, 94.912)}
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
              onClick={() => void syncOfflineQueue()}
            >
              <RefreshCw size={11} /> {t(lang, 'pendingQueue')}: {queuedCount}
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
        </div>
      </div>

      {/* Main Interactive Assam Map */}
      <AssamMap
        lang={lang}
        reports={reports}
        geoJsonData={districtsGeoJson}
        selectedDistrict={selectedDistrict}
        onSelectDistrict={setSelectedDistrict}
        activeRoute={activeRoute}
        roadGraph={roadGraph}
        showRoadGraph={showRoadGraph}
        focusTarget={focusTarget}
        onCenterChange={(lat, lng) => setMapCenter({ lat, lng })}
        onConfirmReport={handleConfirm}
        onDisputeReport={handleDispute}
        onQuickReportAt={(lat, lng) => openReportModal('water_level', lat, lng)}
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
          className={`nav-btn ${activePanel === 'dashboard' ? 'active' : ''}`}
          onClick={() => setActivePanel('dashboard')}
        >
          <Shield size={20} />
          <span>{t(lang, 'dashboard')}</span>
        </button>
      </nav>

      {/* Modals / Bottom Sheets */}
      <ReportSheet
        key={`${reportDefaultType}-${reportCoords.lat.toFixed(4)}-${reportCoords.lng.toFixed(4)}-${activePanel}`}
        open={activePanel === 'report'}
        lang={lang}
        role={role}
        defaultType={reportDefaultType}
        defaultLat={reportCoords.lat}
        defaultLng={reportCoords.lng}
        defaultDistrict={selectedDistrict || 'Dibrugarh'}
        districtsGeoJson={districtsGeoJson}
        isOffline={isOffline}
        onClose={() => setActivePanel('none')}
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
        prefillCode={smsPrefill}
        onClose={() => setActivePanel('none')}
        onInjectReport={(rep) => void handleSubmitReport(rep)}
      />

      <ResponderDashboard
        open={activePanel === 'dashboard'}
        lang={lang}
        role={role}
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
        onFocusMap={(lat, lng, zoom = 14) => setFocusTarget({ lat, lng, zoom, ts: Date.now() })}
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
