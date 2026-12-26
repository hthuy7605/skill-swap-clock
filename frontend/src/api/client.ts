import type {
  AuthUser,
  AvailabilitySlot,
  DeliveryMode,
  DurationMinutes,
  LedgerResponse,
  MatchResult,
  ModerationAction,
  PostStatus,
  PostType,
  ReportReason,
  ReportRecord,
  ReportTargetType,
  SessionRecord,
  SkillLevel,
  SkillPost,
} from "../types/api";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api/v1";

interface ErrorBody {
  error?: string;
  details?: Array<{ path?: string; message?: string }>;
}

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as ErrorBody;
    if (body.details && body.details.length > 0) {
      return body.details
        .map((d) => (d.path ? `${d.path}: ${d.message ?? "invalid"}` : (d.message ?? "invalid")))
        .join("; ");
    }
    if (body.error) return body.error;
  } catch {
    // Ignore non-JSON bodies
  }
  return `Request failed with HTTP ${response.status}`;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new ApiError(response.status, await parseError(response));
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatCredits(minutes: number): string {
  const sign = minutes > 0 ? "+" : minutes < 0 ? "-" : "";
  const abs = Math.abs(minutes);
  const hours = (abs / 60).toFixed(1);
  return `${sign}${hours}h (${sign}${abs}m)`;
}

export async function fetchMe(): Promise<AuthUser> {
  const res = await request<{ user: AuthUser }>("/auth/me");
  return res.user;
}

export async function registerApi(payload: {
  email: string;
  password: string;
  displayName: string;
  campusMajor: string;
  timezone: string;
}): Promise<AuthUser> {
  const res = await request<{ user: AuthUser }>("/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function loginApi(payload: { email: string; password: string }): Promise<AuthUser> {
  const res = await request<{ user: AuthUser }>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.user;
}

export async function logoutApi(): Promise<void> {
  await request<void>("/auth/logout", { method: "POST" });
}

export async function fetchPosts(options?: { mine?: boolean }): Promise<SkillPost[]> {
  const qs = options?.mine ? "?mine=true" : "";
  const res = await request<{ posts: SkillPost[] }>(`/posts${qs}`);
  return res.posts;
}

export async function createPostApi(payload: {
  postType: PostType;
  skillName: string;
  category: string;
  level: SkillLevel;
  deliveryMode: DeliveryMode;
  durationMinutes: DurationMinutes;
  description: string;
}): Promise<SkillPost> {
  const res = await request<{ post: SkillPost }>("/posts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.post;
}

export async function updatePostStatusApi(id: string, status: PostStatus): Promise<SkillPost> {
  const res = await request<{ post: SkillPost }>(`/posts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
  return res.post;
}

export async function deletePostApi(id: string): Promise<void> {
  await request<void>(`/posts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchAvailability(): Promise<AvailabilitySlot[]> {
  const res = await request<{ slots: AvailabilitySlot[] }>("/availability");
  return res.slots;
}

export async function saveAvailabilityApi(slots: AvailabilitySlot[]): Promise<AvailabilitySlot[]> {
  const res = await request<{ slots: AvailabilitySlot[] }>("/availability", {
    method: "PUT",
    body: JSON.stringify({
      slots: slots.map(({ dayOfWeek, startMinute, endMinute }) => ({
        dayOfWeek,
        startMinute,
        endMinute,
      })),
    }),
  });
  return res.slots;
}

export async function fetchMatches(params?: {
  requireOverlap?: boolean;
  deliveryMode?: DeliveryMode;
  limit?: number;
  offset?: number;
}): Promise<MatchResult[]> {
  const sp = new URLSearchParams();
  if (params?.requireOverlap) sp.set("requireOverlap", "true");
  if (params?.deliveryMode) sp.set("deliveryMode", params.deliveryMode);
  if (params?.limit !== undefined) sp.set("limit", String(params.limit));
  if (params?.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  const res = await request<{ matches: MatchResult[] }>(`/matches${qs ? `?${qs}` : ""}`);
  return res.matches;
}

export async function fetchSessions(): Promise<SessionRecord[]> {
  const res = await request<{ sessions: SessionRecord[] }>("/sessions");
  return res.sessions;
}

export async function proposeSessionApi(payload: {
  offerPostId: string;
  requestPostId?: string | null;
  scheduledStart: string;
  durationMinutes: DurationMinutes;
  meetingNotes?: string;
}): Promise<SessionRecord> {
  const res = await request<{ session: SessionRecord }>("/sessions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.session;
}

export async function respondSessionApi(
  id: string,
  payload: { action: "ACCEPT" | "DECLINE"; meetingNotes?: string },
): Promise<SessionRecord> {
  const res = await request<{ session: SessionRecord }>(
    `/sessions/${encodeURIComponent(id)}/respond`,
    { method: "POST", body: JSON.stringify(payload) },
  );
  return res.session;
}

export async function cancelSessionApi(id: string): Promise<SessionRecord> {
  const res = await request<{ session: SessionRecord }>(
    `/sessions/${encodeURIComponent(id)}/cancel`,
    { method: "POST" },
  );
  return res.session;
}

export async function confirmSessionApi(id: string): Promise<SessionRecord> {
  const res = await request<{ session: SessionRecord }>(
    `/sessions/${encodeURIComponent(id)}/confirm`,
    { method: "POST" },
  );
  return res.session;
}

export async function fetchLedger(): Promise<LedgerResponse> {
  return request<LedgerResponse>("/ledger");
}

export async function submitReportApi(payload: {
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details: string;
}): Promise<ReportRecord> {
  const res = await request<{ report: ReportRecord }>("/reports", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return res.report;
}

export async function fetchMyReports(): Promise<ReportRecord[]> {
  const res = await request<{ reports: ReportRecord[] }>("/reports/mine");
  return res.reports;
}

export async function fetchAdminReports(): Promise<ReportRecord[]> {
  const res = await request<{ reports: ReportRecord[] }>("/admin/reports");
  return res.reports;
}

export async function resolveReportApi(
  id: string,
  payload: { action: ModerationAction; note: string },
): Promise<ReportRecord> {
  const res = await request<{ report: ReportRecord }>(
    `/admin/reports/${encodeURIComponent(id)}/resolve`,
    { method: "POST", body: JSON.stringify(payload) },
  );
  return res.report;
}
