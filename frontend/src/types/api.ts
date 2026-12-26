export type UserRole = "STUDENT" | "ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";
export type PostType = "OFFER" | "REQUEST";
export type SkillLevel = "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
export type DeliveryMode = "ONLINE" | "IN_PERSON" | "EITHER";
export type PostStatus = "OPEN" | "PAUSED" | "CLOSED";
export type DurationMinutes = 30 | 60 | 90 | 120;
export type SessionStatus =
  | "PROPOSED"
  | "ACCEPTED"
  | "SETTLED"
  | "DECLINED"
  | "CANCELLED"
  | "DISPUTED";
export type LedgerEntryType =
  | "SIGNUP_BONUS"
  | "SESSION_EARN"
  | "SESSION_SPEND"
  | "ADMIN_ADJUSTMENT";
export type ReportTargetType = "USER" | "POST" | "SESSION";
export type ReportReason =
  | "NO_SHOW"
  | "DUPLICATE_OR_FAKE_SESSION"
  | "HARASSMENT"
  | "SPAM"
  | "MISLEADING_SKILL"
  | "OTHER";
export type ReportStatus = "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "DISMISSED";
export type ModerationAction =
  | "DISMISS"
  | "CANCEL_SESSION"
  | "SETTLE_SESSION"
  | "CLOSE_POST"
  | "SUSPEND_USER";

export interface PublicUser {
  id: string;
  displayName: string;
  campusMajor: string;
  timezone: string;
}

export interface AuthUser extends PublicUser {
  email: string;
  role: UserRole;
  status: UserStatus;
  balanceMinutes: number;
  createdAt: string;
}

export interface AvailabilitySlot {
  id?: string;
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface OverlappingSlot {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
}

export interface SkillPost {
  id: string;
  userId: string;
  author: PublicUser;
  postType: PostType;
  skillName: string;
  normalizedSkill: string;
  category: string;
  level: SkillLevel;
  deliveryMode: DeliveryMode;
  durationMinutes: DurationMinutes;
  description: string;
  status: PostStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MatchResult {
  viewerPostId: string;
  viewerPostType: PostType;
  viewerSkillName: string;
  candidatePost: {
    id: string;
    userId: string;
    author: PublicUser;
    postType: PostType;
    skillName: string;
    normalizedSkill: string;
    category: string;
    level: SkillLevel;
    deliveryMode: DeliveryMode;
    durationMinutes: DurationMinutes;
    description: string;
    status: PostStatus;
  };
  score: number;
  isMutualSwap: boolean;
  overlappingSlots: OverlappingSlot[];
  totalOverlapMinutes: number;
  matchReasons: string[];
}

export interface SessionRecord {
  id: string;
  offerPostId: string;
  requestPostId: string | null;
  teacher: PublicUser;
  learner: PublicUser;
  skillName: string;
  scheduledStart: string;
  durationMinutes: DurationMinutes;
  meetingNotes: string;
  status: SessionStatus;
  teacherConfirmedAt: string | null;
  learnerConfirmedAt: string | null;
  settledAt: string | null;
  createdAt: string;
}

export interface LedgerEntry {
  id: string;
  sessionId: string | null;
  entryType: LedgerEntryType;
  deltaMinutes: number;
  note: string;
  createdAt: string;
}

export interface LedgerResponse {
  balanceMinutes: number;
  totalEarnedMinutes: number;
  totalSpentMinutes: number;
  entries: LedgerEntry[];
}

export interface ReportRecord {
  id: string;
  reporterId: string;
  reporterName?: string;
  targetType: ReportTargetType;
  targetId: string;
  targetSummary?: string;
  targetStatus?: string;
  reason: ReportReason;
  details: string;
  status: ReportStatus;
  resolutionNote: string;
  createdAt: string;
  resolvedAt: string | null;
}
