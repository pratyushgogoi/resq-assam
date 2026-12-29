import { useState } from 'react';
import {
  X,
  Shield,
  Package,
  AlertTriangle,
  AlertOctagon,
  Bot,
  Wrench,
  CheckCircle2,
  XCircle,
  MapPin,
  Play,
  Merge
} from 'lucide-react';
import type {
  DispatchPlan,
  FloodReport,
  Language,
  ResourceInventoryItem,
  RiverStation,
  RoadGraph,
  UserRole,
  VerificationStatus
} from '../types';
import { t } from '../lib/i18n';
import { computeSosUrgencyScore } from '../lib/astar';
import { executeMcpTool, MCP_TOOLS } from '../lib/mcpTools';
import { getStationStatus, getWaterSeverityStatus } from '../lib/waterLevels';
import {
  evaluateReportVerification,
  getIndependentReporterCount,
  VERIFICATION_LABELS
} from '../lib/verification';
import { isSupabaseConfigured, signInWithEmail, signOutSupabase, type UserProfile } from '../lib/supabase';
import type { AgentLogEntry } from '../lib/agents';

interface ResponderDashboardProps {
  open: boolean;
  lang: Language;
  role: UserRole;
  authProfile: UserProfile | null;
  onAuthChange: () => void;
  reports: FloodReport[];
  stations: RiverStation[];
  inventory: ResourceInventoryItem[];
  roadGraph: RoadGraph | null;
  dispatchPlans: DispatchPlan[];
  agentLogs: AgentLogEntry[];
  onClose: () => void;
  onRunAgent1: () => void;
  onRunAgent2: () => void;
  onRunAgent3: () => void;
  onMergeDuplicate: (duplicateId: string) => void;
  onApprovePlan: (planId: string) => void;
  onRejectPlan: (planId: string) => void;
  onAdjustInventory: (id: string, delta: number) => void;
  onMarkRoadOpen: (id: string) => void;
  onOverrideVerification: (id: string, status: VerificationStatus) => void;
  onFocusMap: (lat: number, lng: number, zoom?: number) => void;
}

type DashTab = 'sos' | 'verify' | 'inventory' | 'agents' | 'tools';

export function ResponderDashboard({
  open,
  lang,
  role,
  authProfile,
  onAuthChange,
  reports,
  stations,
  inventory,
  roadGraph,
  dispatchPlans,
  agentLogs,
  onClose,
  onRunAgent1,
  onRunAgent2,
  onRunAgent3,
  onMergeDuplicate,
  onApprovePlan,
  onRejectPlan,
  onAdjustInventory,
  onMarkRoadOpen,
  onOverrideVerification,
  onFocusMap
}: ResponderDashboardProps) {
  const isResponder = role === 'responder';
  const [tab, setTab] = useState<DashTab>('agents');
  const [selectedTool, setSelectedTool] = useState<string>(MCP_TOOLS[0].name);
  const [toolOutput, setToolOutput] = useState<string>('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const handleLogin = async () => {
    setAuthBusy(true);
    setAuthError(null);
    const res = await signInWithEmail(loginEmail.trim(), loginPassword);
    setAuthBusy(false);
    if (!res.ok) {
      setAuthError(res.error ?? 'Sign-in failed.');
      return;
    }
    setLoginPassword('');
    onAuthChange();
  };

  const handleLogout = async () => {
    await signOutSupabase();
    onAuthChange();
  };

  if (!open) return null;

  const activeReports = reports.filter((r) => r.status === 'active');
  const sosList = activeReports
    .filter((r) => r.type === 'sos')
    .map((r) => {
      const calc = computeSosUrgencyScore(r, reports);
      return {
        report: r,
        score: r.urgencyScore ?? calc.score,
        reason: r.urgencyReason ?? calc.reason
      };
    })
    .sort((a, b) => b.score - a.score);

  const totalStranded = sosList.reduce((sum, s) => sum + (s.report.peopleCount ?? 1), 0);
  const blockedCount = activeReports.filter((r) => r.type === 'blocked_road').length;
  const dupCandidates = activeReports.filter((r) => r.aiFlag === 'duplicate_candidate');
  const waterReports = activeReports.filter((r) => r.type === 'water_level');
  const wlDangerCount =
    waterReports.filter((r) => getWaterSeverityStatus(r.waterSeverity) === 'danger').length +
    stations.filter((s) => getStationStatus(s) === 'danger').length;
  const wlWarningCount =
    waterReports.filter((r) => getWaterSeverityStatus(r.waterSeverity) === 'warning').length +
    stations.filter((s) => getStationStatus(s) === 'warning').length;
  const wlSafeCount =
    waterReports.filter((r) => getWaterSeverityStatus(r.waterSeverity) === 'safe').length +
    stations.filter((s) => getStationStatus(s) === 'safe').length;

  const handleInvokeTool = () => {
    const defaultArgs: Record<string, Record<string, unknown>> = {
      list_reports: { district: 'Dibrugarh' },
      find_duplicate_reports: { radiusMeters: 260 },
      rank_sos_reports: { district: 'Dibrugarh' },
      compute_safe_route: { originLat: 27.4728, originLng: 94.912, prioritiseStops: true },
      get_inventory: {},
      estimate_dispatch_allocation: { totalPeople: Math.max(10, totalStranded) }
    };
    const out = executeMcpTool(selectedTool, defaultArgs[selectedTool] ?? {}, {
      reports,
      inventory,
      roadGraph
    });
    setToolOutput(JSON.stringify(out, null, 2));
  };

  return (
    <div className="panel-backdrop" role="dialog" aria-modal="true" aria-label={t(lang, 'dashTitle')}>
      <div className="panel-sheet wide">
        <div className="panel-header">
          <h3>
            <Shield size={20} /> {t(lang, 'dashTitle')}
          </h3>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label={t(lang, 'close')}>
            <X size={20} />
          </button>
        </div>

        <div className="panel-body">
          {/* Live Mode: Responder Login / Session Bar (no role dropdown in live mode) */}
          {isSupabaseConfigured && (
            <div className="card card-highlight">
              {authProfile ? (
                <div className="row-between">
                  <div style={{ fontSize: '0.84rem' }}>
                    Signed in as <strong>{authProfile.displayName}</strong>{' '}
                    <span className="badge badge-cyan">{authProfile.role.toUpperCase()}</span>
                  </div>
                  <button type="button" className="pill-btn" onClick={() => void handleLogout()}>
                    Sign Out
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="field-label" style={{ marginBottom: 0 }}>
                    Responder Login (Supabase Auth)
                  </div>
                  <div className="choice-grid">
                    <input
                      type="email"
                      className="input"
                      placeholder="responder@example.com"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                    />
                    <input
                      type="password"
                      className="input"
                      placeholder="Password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                    />
                  </div>
                  {authError && (
                    <div style={{ fontSize: '0.78rem', color: '#FF3B30', fontWeight: 700 }}>
                      {authError}
                    </div>
                  )}
                  <button
                    type="button"
                    className="cta-btn cta-primary"
                    style={{ minHeight: 42 }}
                    disabled={authBusy || !loginEmail || !loginPassword}
                    onClick={() => void handleLogin()}
                  >
                    {authBusy ? 'Signing in...' : 'Sign In as Responder'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* KPI Strip */}
          <div className="stat-grid">
            <div className="stat-card">
              <strong>{activeReports.length}</strong>
              <span>{t(lang, 'reportsCount')}</span>
            </div>
            <div className="stat-card">
              <strong>{sosList.length}</strong>
              <span>Active SOS</span>
            </div>
            <div className="stat-card">
              <strong>{totalStranded}</strong>
              <span>People Stranded</span>
            </div>
            <div className="stat-card">
              <strong>{blockedCount}</strong>
              <span>Blocked Roads</span>
            </div>
          </div>

          {/* Water Level Status Summary (red/orange/green ONLY for water level status) */}
          <div className="wl-stat-grid" aria-label="Water level status counts">
            <div className="wl-stat-card status-danger">
              <strong>{wlDangerCount}</strong>
              <span>
                <AlertOctagon size={13} aria-hidden="true" /> {t(lang, 'danger')}
              </span>
            </div>
            <div className="wl-stat-card status-warning">
              <strong>{wlWarningCount}</strong>
              <span>
                <AlertTriangle size={13} aria-hidden="true" /> {t(lang, 'warning')}
              </span>
            </div>
            <div className="wl-stat-card status-safe">
              <strong>{wlSafeCount}</strong>
              <span>
                <CheckCircle2 size={13} aria-hidden="true" /> {t(lang, 'safe')}
              </span>
            </div>
          </div>

          {/* Tabs */}
          <div className="tabs-row" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'agents'}
              className={`tab-btn ${tab === 'agents' ? 'active' : ''}`}
              onClick={() => setTab('agents')}
            >
              <Bot size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
              {t(lang, 'tabAgents')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'verify'}
              className={`tab-btn ${tab === 'verify' ? 'active' : ''}`}
              onClick={() => setTab('verify')}
            >
              <CheckCircle2 size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
              Verify ({activeReports.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sos'}
              className={`tab-btn ${tab === 'sos' ? 'active' : ''}`}
              onClick={() => setTab('sos')}
            >
              <AlertTriangle size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
              {t(lang, 'tabSos')} ({sosList.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'inventory'}
              className={`tab-btn ${tab === 'inventory' ? 'active' : ''}`}
              onClick={() => setTab('inventory')}
            >
              <Package size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
              {t(lang, 'tabInventory')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'tools'}
              className={`tab-btn ${tab === 'tools' ? 'active' : ''}`}
              onClick={() => setTab('tools')}
            >
              <Wrench size={15} style={{ verticalAlign: -2, marginRight: 4 }} />
              {t(lang, 'tabTools')} ({MCP_TOOLS.length})
            </button>
          </div>

          {/* Tab: Verify Reports (status, reasons, photo check, road-open, responder override) */}
          {tab === 'verify' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="callout callout-white" style={{ fontSize: '0.8rem' }}>
                <strong>Safety Rule:</strong> Blocked roads stay closed for A* routing even if marked{' '}
                <code>Disputed</code> or <code>Road is Open</code> by crowd/AI. Only a human responder
                overriding a blocked road to <strong>Expired</strong> reopens it.
              </div>
              {reports.map((r) => {
                const verif = evaluateReportVerification(r);
                const status = r.verificationStatus ?? verif.status;
                const reasons = r.verificationReasons ?? verif.reasons;
                const indep = getIndependentReporterCount(r);
                return (
                  <div key={r.id} className={`card ${status === 'disputed' ? 'card-highlight' : ''}`}>
                    <div className="row-between">
                      <strong>
                        [{r.type.toUpperCase()}] {r.locationLabel || r.district}
                      </strong>
                      <div className="row-gap">
                        {r.photoCheck && (
                          <span className="badge badge-outline-cyan">
                            Photo: {r.photoCheck.verdict}
                          </span>
                        )}
                        <span
                          className={`badge ${
                            status === 'verified'
                              ? 'badge-cyan'
                              : status === 'likely'
                                ? 'badge-outline-cyan'
                                : status === 'disputed'
                                  ? 'badge-white'
                                  : 'badge-outline-white'
                          }`}
                        >
                          {VERIFICATION_LABELS[status]}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.8rem', opacity: 0.9 }}>
                      {indep} independent user(s)/device(s) · {r.district} · ✓ {r.confirmations} · ✗{' '}
                      {r.disputes}
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.78rem', opacity: 0.88 }}>
                      {reasons.map((rs, i) => (
                        <li key={i}>{rs}</li>
                      ))}
                    </ul>
                    <div className="row-between">
                      <div className="row-gap">
                        {r.type === 'blocked_road' && (
                          <button
                            type="button"
                            className="pill-btn"
                            onClick={() => onMarkRoadOpen(r.id)}
                          >
                            Mark Road as Open
                          </button>
                        )}
                        <button
                          type="button"
                          className="pill-btn pill-btn-cyan"
                          onClick={() => {
                            onFocusMap(r.lat, r.lng, 15);
                            onClose();
                          }}
                        >
                          <MapPin size={14} /> Map
                        </button>
                      </div>
                      {isResponder && (
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.76rem' }}>
                          <span>Override:</span>
                          <select
                            className="role-select"
                            value={status}
                            aria-label={`Override verification status for ${r.id}`}
                            onChange={(e) =>
                              onOverrideVerification(r.id, e.target.value as VerificationStatus)
                            }
                          >
                            <option value="unverified">Unverified</option>
                            <option value="likely">Likely</option>
                            <option value="verified">Verified</option>
                            <option value="disputed">Disputed</option>
                            <option value="expired">Expired</option>
                          </select>
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab: AI Agents */}
          {tab === 'agents' && (
            <>
              <div className="callout">{t(lang, 'humanGateNote')}</div>

              <div className="choice-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
                <div className="card">
                  <strong style={{ color: '#00E5FF' }}>{t(lang, 'agent1Title')}</strong>
                  <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>
                    Audits confirmations/disputes and flags nearby duplicates via MCP tool <code>find_duplicate_reports</code>.
                  </span>
                  <button type="button" className="cta-btn cta-secondary" style={{ minHeight: 44 }} onClick={onRunAgent1}>
                    <Play size={16} /> {t(lang, 'runAgent')}
                  </button>
                </div>

                <div className="card">
                  <strong style={{ color: '#00E5FF' }}>{t(lang, 'agent2Title')}</strong>
                  <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>
                    Scores every SOS by people count, vulnerability keywords, and nearby flood depth via <code>rank_sos_reports</code>.
                  </span>
                  <button type="button" className="cta-btn cta-secondary" style={{ minHeight: 44 }} onClick={onRunAgent2}>
                    <Play size={16} /> {t(lang, 'runAgent')}
                  </button>
                </div>

                <div className="card card-highlight">
                  <strong style={{ color: '#00E5FF' }}>{t(lang, 'agent3Title')}</strong>
                  <span style={{ fontSize: '0.8rem', opacity: 0.85 }}>
                    Computes A* multi-stop plan & allocates inventory. Strictly waits for human approval.
                  </span>
                  <button type="button" className="cta-btn cta-primary" style={{ minHeight: 44 }} onClick={onRunAgent3}>
                    <Play size={16} /> {t(lang, 'runAgent')}
                  </button>
                </div>
              </div>

              {/* Duplicate Merge Queue */}
              {dupCandidates.length > 0 && (
                <div className="card">
                  <div className="field-label">Duplicate Candidates Detected ({dupCandidates.length})</div>
                  {dupCandidates.map((r) => (
                    <div key={r.id} className="row-between" style={{ fontSize: '0.82rem' }}>
                      <span>
                        <strong>{r.locationLabel || r.id}</strong> — {r.aiNote}
                      </span>
                      <button type="button" className="pill-btn pill-btn-cyan" onClick={() => onMergeDuplicate(r.id)}>
                        <Merge size={14} /> Merge
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Proposed Dispatch Plans (Human Approval Gate) */}
              {dispatchPlans.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="field-label">Dispatch Plans (Human-in-the-Loop)</div>
                  {dispatchPlans.map((plan) => (
                    <div key={plan.id} className={`card ${plan.status === 'pending_approval' ? 'card-highlight' : ''}`}>
                      <div className="row-between">
                        <strong>{plan.prioritySummary}</strong>
                        <span
                          className={`badge ${
                            plan.status === 'approved'
                              ? 'badge-cyan'
                              : plan.status === 'rejected'
                                ? 'badge-outline-white'
                                : 'badge-white'
                          }`}
                        >
                          {plan.status.replace('_', ' ')}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.8rem', opacity: 0.9 }}>
                        Depot: <strong>{plan.assignedDepot}</strong> · {plan.totalDistanceKm} km · ~
                        {plan.estimatedTotalMinutes} min · Avoided {plan.avoidedHazards} hazard(s)
                      </div>
                      <div className="row-gap">
                        {plan.resourcesAllocated.map((res) => (
                          <span key={res.itemId} className="badge badge-outline-cyan">
                            {res.qty}× {res.name.split('(')[0].trim()}
                          </span>
                        ))}
                      </div>
                      <div style={{ fontSize: '0.78rem', opacity: 0.85 }}>
                        Stops:{' '}
                        {plan.stops
                          .map((s, idx) => `#${idx + 1} ${s.label} (${s.peopleCount}p, URG ${s.urgencyScore})`)
                          .join(' → ')}
                      </div>
                      {plan.status === 'pending_approval' && (
                        <div className="row-gap">
                          <button type="button" className="cta-btn cta-primary" style={{ minHeight: 44 }} onClick={() => onApprovePlan(plan.id)}>
                            <CheckCircle2 size={16} /> {t(lang, 'approvePlan')}
                          </button>
                          <button type="button" className="cta-btn cta-secondary" style={{ minHeight: 44 }} onClick={() => onRejectPlan(plan.id)}>
                            <XCircle size={16} /> {t(lang, 'rejectPlan')}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Agent Audit Log */}
              {agentLogs.length > 0 && (
                <div className="card">
                  <div className="field-label">Recent Agent Executions</div>
                  {agentLogs.slice(0, 6).map((log, i) => (
                    <div key={`${log.timestamp}-${i}`} style={{ fontSize: '0.78rem', borderTop: i > 0 ? '1px solid rgba(255,255,255,0.18)' : 'none', paddingTop: i > 0 ? 6 : 0 }}>
                      <span className="badge badge-outline-cyan" style={{ marginRight: 6 }}>
                        {log.agent.toUpperCase()}
                      </span>
                      <strong>{log.summary}</strong>
                      <div style={{ opacity: 0.72, marginTop: 2 }}>
                        MCP tools: {log.toolCalls.join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Tab: SOS Queue (full details & phone numbers restricted to Responders) */}
          {tab === 'sos' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {!isResponder && (
                <div className="callout callout-white" style={{ fontSize: '0.82rem' }}>
                  <strong>Privacy Guard (RLS):</strong> Full SOS details, medical notes, and phone numbers are visible only to the <strong>Responder</strong> role. Switch Role to Responder above to preview.
                </div>
              )}
              {sosList.map(({ report, score, reason }, idx) => (
                <div key={report.id} className={`card ${idx === 0 ? 'card-highlight' : ''}`}>
                  <div className="row-between">
                    <strong>
                      #{idx + 1} · {report.locationLabel || report.district} ({report.peopleCount ?? 1} people)
                    </strong>
                    <span className="badge badge-cyan">URG {score}/100</span>
                  </div>
                  {isResponder ? (
                    <>
                      <div style={{ fontSize: '0.82rem' }}>{report.note}</div>
                      {(report.phoneNumber || report.contactName || report.medicalNeeds) && (
                        <div className="row-gap" style={{ fontSize: '0.78rem' }}>
                          {report.contactName && (
                            <span className="badge badge-outline-white">{report.contactName}</span>
                          )}
                          {report.phoneNumber && (
                            <a
                              href={`tel:${report.phoneNumber}`}
                              className="badge badge-cyan"
                              style={{ textDecoration: 'none' }}
                            >
                              {report.phoneNumber}
                            </a>
                          )}
                          {report.medicalNeeds && (
                            <span className="badge badge-outline-cyan">{report.medicalNeeds}</span>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ fontSize: '0.8rem', opacity: 0.78 }}>
                      SOS details & contact phone hidden (responder-only).
                    </div>
                  )}
                  <div style={{ fontSize: '0.74rem', opacity: 0.78 }}>
                    {reason} · Source: {report.source.toUpperCase()}
                    {report.aiFlag ? ` · AI: ${report.aiFlag}` : ''}
                  </div>
                  <div className="row-gap">
                    <button
                      type="button"
                      className="pill-btn pill-btn-cyan"
                      onClick={() => {
                        onFocusMap(report.lat, report.lng, 15);
                        onClose();
                      }}
                    >
                      <MapPin size={14} /> View on Map
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Tab: Inventory (Responder-only management) */}
          {tab === 'inventory' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {!isResponder && (
                <div className="callout callout-white" style={{ fontSize: '0.8rem' }}>
                  Read-only view. Only <strong>Responders</strong> can add or adjust resource inventory.
                </div>
              )}
              {inventory.map((item) => {
                const pct = Math.round((item.available / item.total) * 100);
                return (
                  <div key={item.id} className="card">
                    <div className="row-between">
                      <div>
                        <strong>{lang === 'as' ? item.nameAs : item.name}</strong>
                        <div style={{ fontSize: '0.76rem', opacity: 0.78 }}>{item.depotName}</div>
                      </div>
                      <div className="row-gap">
                        {isResponder && (
                          <button
                            type="button"
                            className="pill-btn"
                            style={{ minHeight: 34, padding: '0 10px' }}
                            onClick={() => onAdjustInventory(item.id, -1)}
                            aria-label={`Decrease ${item.name}`}
                          >
                            -1
                          </button>
                        )}
                        <span className="badge badge-outline-cyan">
                          {item.available} / {item.total}
                        </span>
                        {isResponder && (
                          <button
                            type="button"
                            className="pill-btn pill-btn-cyan"
                            style={{ minHeight: 34, padding: '0 10px' }}
                            onClick={() => onAdjustInventory(item.id, 1)}
                            aria-label={`Increase ${item.name}`}
                          >
                            +1
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="river-bar">
                      <div className="river-bar-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab: MCP Tools Explorer */}
          {tab === 'tools' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="callout callout-white" style={{ fontSize: '0.8rem' }}>
                These exact tools are exposed via <code>/api/mcp</code> (HTTP JSON-RPC) and{' '}
                <code>mcp-server/index.ts</code> (stdio MCP server for external AI clients).
              </div>
              <div className="row-gap">
                {MCP_TOOLS.map((tool) => (
                  <button
                    key={tool.name}
                    type="button"
                    className={`pill-btn ${selectedTool === tool.name ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedTool(tool.name);
                      setToolOutput('');
                    }}
                  >
                    {tool.name}
                  </button>
                ))}
              </div>
              <div className="card card-highlight">
                <strong>{selectedTool}</strong>
                <div style={{ fontSize: '0.82rem', opacity: 0.85 }}>
                  {MCP_TOOLS.find((tDef) => tDef.name === selectedTool)?.description}
                </div>
                <button type="button" className="cta-btn cta-primary" style={{ minHeight: 44 }} onClick={handleInvokeTool}>
                  <Play size={16} /> Execute MCP Tool
                </button>
              </div>
              {toolOutput && (
                <pre className="code-block" style={{ maxHeight: 280, overflow: 'auto', margin: 0, fontSize: '0.75rem' }}>
                  {toolOutput}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
