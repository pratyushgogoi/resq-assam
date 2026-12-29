import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { FloodReport, ResourceInventoryItem, UserRole } from '../types';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

// Browser client uses ONLY the public anon key. Service role keys stay strictly server-side.
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, {
      auth: { persistSession: true, autoRefreshToken: true }
    })
  : null;

export interface UserProfile {
  id: string;
  displayName: string;
  role: UserRole;
  phoneNumber?: string;
  district: string;
}

function rowToPublicReport(row: Record<string, unknown>): FloodReport {
  return {
    id: String(row.id),
    type: row.type as FloodReport['type'],
    waterSeverity: (row.water_severity as FloodReport['waterSeverity']) ?? undefined,
    roadBlockedLevel: (row.road_blocked_level as FloodReport['roadBlockedLevel']) ?? undefined,
    peopleCount: typeof row.capacity === 'number' ? row.capacity : undefined,
    note: String(row.note ?? ''),
    lat: Number(row.lat),
    lng: Number(row.lng),
    district: String(row.district ?? 'Dibrugarh'),
    locationLabel: row.location_label ? String(row.location_label) : undefined,
    photoPath: row.photo_path ? String(row.photo_path) : undefined,
    photoDataUrl: row.photo_url ? String(row.photo_url) : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    expiresAt: String(row.expires_at ?? new Date(Date.now() + 18 * 3600 * 1000).toISOString()),
    confirmations: Number(row.confirmations ?? 0),
    disputes: Number(row.disputes ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    source: (row.source as FloodReport['source']) ?? 'app',
    status: (row.status as FloodReport['status']) ?? 'active',
    reporterRole: (row.reporter_role as FloodReport['reporterRole']) ?? 'citizen',
    synced: true
  };
}

function rowToSosReport(row: Record<string, unknown>, includePrivate: boolean): FloodReport {
  return {
    id: String(row.id),
    type: 'sos',
    peopleCount: Number(row.people_count ?? 1),
    contactName: includePrivate && row.contact_name ? String(row.contact_name) : undefined,
    phoneNumber: includePrivate && row.phone_number ? String(row.phone_number) : undefined,
    medicalNeeds: includePrivate && row.medical_needs ? String(row.medical_needs) : undefined,
    note: includePrivate
      ? String(row.note ?? `SOS request for ${row.people_count ?? 1} people`)
      : `SOS pin (${row.people_count ?? 1} people) — details visible to responders only.`,
    lat: Number(row.lat),
    lng: Number(row.lng),
    district: String(row.district ?? 'Dibrugarh'),
    locationLabel: row.location_label ? String(row.location_label) : undefined,
    photoPath: includePrivate && row.photo_path ? String(row.photo_path) : undefined,
    photoDataUrl: includePrivate && row.photo_url ? String(row.photo_url) : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    expiresAt: String(row.expires_at ?? new Date(Date.now() + 24 * 3600 * 1000).toISOString()),
    confirmations: Number(row.confirmations ?? 0),
    disputes: Number(row.disputes ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    source: (row.source as FloodReport['source']) ?? 'app',
    status: row.status === 'rescued' || row.status === 'cancelled' ? 'resolved' : 'active',
    reporterRole: (row.reporter_role as FloodReport['reporterRole']) ?? 'citizen',
    urgencyScore: typeof row.urgency_score === 'number' ? row.urgency_score : undefined,
    synced: true
  };
}

// ---------------- AUTH & PROFILES ----------------

export async function signInWithEmail(email: string, password: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase env vars not configured.' };
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function signOutSupabase(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function fetchCurrentProfile(): Promise<UserProfile | null> {
  if (!supabase) return null;
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, role, phone_number, district')
    .eq('id', userData.user.id)
    .single();
  if (error || !data) return null;
  return {
    id: String(data.id),
    displayName: String(data.display_name ?? 'ResQ User'),
    role: data.role as UserRole,
    phoneNumber: data.phone_number ? String(data.phone_number) : undefined,
    district: String(data.district ?? 'Dibrugarh')
  };
}

// ---------------- STORAGE: `report-photos` ----------------

export async function uploadReportPhoto(file: File, reportId: string): Promise<{ path: string; publicUrl: string } | null> {
  if (!supabase) return null;
  const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
  const path = `${new Date().toISOString().slice(0, 10)}/${reportId}.${ext}`;
  const { error } = await supabase.storage
    .from('report-photos')
    .upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type });
  if (error) return null;
  const { data } = supabase.storage.from('report-photos').getPublicUrl(path);
  return { path, publicUrl: data.publicUrl };
}

// ---------------- REPORTS & SOS ----------------

export async function fetchRemoteReports(isResponder = false): Promise<FloodReport[] | null> {
  if (!supabase) return null;

  // 1. Public non-PII reports view
  const { data: repRows, error: repErr } = await supabase
    .from('public_reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);

  if (repErr || !repRows) return null;
  const merged: FloodReport[] = repRows.map((row) => rowToPublicReport(row as Record<string, unknown>));

  // 2. Responders fetch full `sos_requests` (with phone numbers & notes); others get anonymous pins only
  if (isResponder) {
    const { data: sosRows } = await supabase
      .from('sos_requests')
      .select('*')
      .in('status', ['open', 'assigned'])
      .order('created_at', { ascending: false })
      .limit(150);
    if (sosRows) {
      merged.unshift(...sosRows.map((r) => rowToSosReport(r as Record<string, unknown>, true)));
    }
  } else {
    const { data: sosPins } = await supabase
      .from('public_sos_pins')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);
    if (sosPins) {
      merged.unshift(...sosPins.map((r) => rowToSosReport(r as Record<string, unknown>, false)));
    }
  }

  return merged;
}

export async function insertRemoteReport(
  report: FloodReport
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: 'Supabase not configured.' };

  if (report.type === 'sos') {
    const { error } = await supabase.from('sos_requests').insert({
      id: report.id,
      people_count: report.peopleCount ?? 1,
      contact_name: report.contactName ?? null,
      phone_number: report.phoneNumber ?? null,
      medical_needs: report.medicalNeeds ?? null,
      note: report.note,
      lat: report.lat,
      lng: report.lng,
      district: report.district,
      location_label: report.locationLabel ?? null,
      photo_path: report.photoPath ?? null,
      photo_url: report.photoDataUrl ?? null,
      reporter_role: report.reporterRole,
      source: report.source,
      status: 'open'
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  }

  const { error } = await supabase.from('reports').insert({
    id: report.id,
    type: report.type,
    water_severity: report.waterSeverity ?? null,
    road_blocked_level: report.roadBlockedLevel ?? null,
    capacity: report.type === 'safe_zone' ? report.peopleCount ?? null : null,
    note: report.note,
    lat: report.lat,
    lng: report.lng,
    district: report.district,
    location_label: report.locationLabel ?? null,
    photo_path: report.photoPath ?? null,
    photo_url: report.photoDataUrl ?? null,
    reporter_phone: report.phoneNumber ?? null,
    reporter_role: report.reporterRole,
    source: report.source,
    status: 'active',
    expires_at: report.expiresAt
  });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function submitConfirmationVote(
  targetId: string,
  isSos: boolean,
  vote: 'confirm' | 'dispute',
  voterRole: UserRole
): Promise<boolean> {
  if (!supabase) return false;
  const payload: Record<string, string> = isSos
    ? { sos_request_id: targetId, vote, voter_role: voterRole }
    : { report_id: targetId, vote, voter_role: voterRole };
  const { error } = await supabase.from('confirmations').insert(payload);
  return !error;
}

// ---------------- RESOURCES ----------------

export async function fetchRemoteInventory(): Promise<ResourceInventoryItem[] | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('resources').select('*');
  if (error || !data) return null;
  return data.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    name: String(row.name),
    nameAs: String(row.name_as ?? row.name),
    category: row.category as ResourceInventoryItem['category'],
    total: Number(row.total),
    available: Number(row.available),
    depotName: String(row.depot_name),
    lat: Number(row.lat),
    lng: Number(row.lng)
  }));
}

export async function updateRemoteResourceAvailability(id: string, available: number): Promise<boolean> {
  if (!supabase) return false;
  const { error } = await supabase
    .from('resources')
    .update({ available, updated_at: new Date().toISOString() })
    .eq('id', id);
  return !error;
}

// ---------------- REALTIME ----------------

export function subscribeRealtimeReports(
  isResponder: boolean,
  onReport: (report: FloodReport) => void,
  onVote?: (targetId: string, vote: 'confirm' | 'dispute') => void,
  onResourceUpdate?: (item: ResourceInventoryItem) => void
): () => void {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('resq-live-sync')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reports' }, (payload) => {
      if (payload.new && typeof payload.new === 'object') {
        onReport(rowToPublicReport(payload.new as Record<string, unknown>));
      }
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'confirmations' }, (payload) => {
      const row = payload.new as Record<string, unknown> | undefined;
      if (!row || !onVote) return;
      const targetId = String(row.report_id ?? row.sos_request_id ?? '');
      const vote = row.vote === 'dispute' ? 'dispute' : 'confirm';
      if (targetId) onVote(targetId, vote);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'resources' }, (payload) => {
      const row = payload.new as Record<string, unknown> | undefined;
      if (!row || !onResourceUpdate) return;
      onResourceUpdate({
        id: String(row.id),
        name: String(row.name),
        nameAs: String(row.name_as ?? row.name),
        category: row.category as ResourceInventoryItem['category'],
        total: Number(row.total),
        available: Number(row.available),
        depotName: String(row.depot_name),
        lat: Number(row.lat),
        lng: Number(row.lng)
      });
    });

  // RLS ensures only authenticated responders receive `sos_requests` realtime rows
  if (isResponder) {
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'sos_requests' },
      (payload) => {
        if (payload.new && typeof payload.new === 'object') {
          onReport(rowToSosReport(payload.new as Record<string, unknown>, true));
        }
      }
    );
  }

  channel.subscribe();
  return () => {
    void supabase?.removeChannel(channel);
  };
}
