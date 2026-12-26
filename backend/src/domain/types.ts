export const UserRole = {
  STUDENT: "STUDENT",
  ADMIN: "ADMIN",
} as const;
export type UserRole = (typeof UserRole)[keyof typeof UserRole];

export const UserStatus = {
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
} as const;
export type UserStatus = (typeof UserStatus)[keyof typeof UserStatus];

export const PostType = {
  OFFER: "OFFER",
  REQUEST: "REQUEST",
} as const;
export type PostType = (typeof PostType)[keyof typeof PostType];

export const SkillLevel = {
  BEGINNER: "BEGINNER",
  INTERMEDIATE: "INTERMEDIATE",
  ADVANCED: "ADVANCED",
} as const;
export type SkillLevel = (typeof SkillLevel)[keyof typeof SkillLevel];

export const DeliveryMode = {
  ONLINE: "ONLINE",
  IN_PERSON: "IN_PERSON",
  EITHER: "EITHER",
} as const;
export type DeliveryMode = (typeof DeliveryMode)[keyof typeof DeliveryMode];

export const PostStatus = {
  OPEN: "OPEN",
  PAUSED: "PAUSED",
  CLOSED: "CLOSED",
} as const;
export type PostStatus = (typeof PostStatus)[keyof typeof PostStatus];

export const SessionStatus = {
  PROPOSED: "PROPOSED",
  ACCEPTED: "ACCEPTED",
  SETTLED: "SETTLED",
  DECLINED: "DECLINED",
  CANCELLED: "CANCELLED",
  DISPUTED: "DISPUTED",
} as const;
export type SessionStatus = (typeof SessionStatus)[keyof typeof SessionStatus];

export const LedgerEntryType = {
  SIGNUP_BONUS: "SIGNUP_BONUS",
  SESSION_EARN: "SESSION_EARN",
  SESSION_SPEND: "SESSION_SPEND",
  ADMIN_ADJUSTMENT: "ADMIN_ADJUSTMENT",
} as const;
export type LedgerEntryType = (typeof LedgerEntryType)[keyof typeof LedgerEntryType];

export const ReportTargetType = {
  USER: "USER",
  POST: "POST",
  SESSION: "SESSION",
} as const;
export type ReportTargetType = (typeof ReportTargetType)[keyof typeof ReportTargetType];

export const ReportReason = {
  NO_SHOW: "NO_SHOW",
  DUPLICATE_OR_FAKE_SESSION: "DUPLICATE_OR_FAKE_SESSION",
  HARASSMENT: "HARASSMENT",
  SPAM: "SPAM",
  MISLEADING_SKILL: "MISLEADING_SKILL",
  OTHER: "OTHER",
} as const;
export type ReportReason = (typeof ReportReason)[keyof typeof ReportReason];

export const ReportStatus = {
  OPEN: "OPEN",
  UNDER_REVIEW: "UNDER_REVIEW",
  RESOLVED: "RESOLVED",
  DISMISSED: "DISMISSED",
} as const;
export type ReportStatus = (typeof ReportStatus)[keyof typeof ReportStatus];

export const ModerationAction = {
  DISMISS: "DISMISS",
  CANCEL_SESSION: "CANCEL_SESSION",
  SETTLE_SESSION: "SETTLE_SESSION",
  CLOSE_POST: "CLOSE_POST",
  SUSPEND_USER: "SUSPEND_USER",
} as const;
export type ModerationAction = (typeof ModerationAction)[keyof typeof ModerationAction];

export const VALID_DURATIONS = [30, 60, 90, 120] as const;
export type DurationMinutes = (typeof VALID_DURATIONS)[number];

/** Public user profile — NEVER includes email or passwordHash. */
export interface PublicUserDto {
  readonly id: string;
  readonly displayName: string;
  readonly campusMajor: string;
  readonly timezone: string;
}

/** Private authenticated profile returned ONLY on /api/v1/auth/me. */
export interface AuthUserDto extends PublicUserDto {
  readonly email: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly balanceMinutes: number;
  readonly createdAt: string;
}

export interface AvailabilitySlotDto {
  readonly id?: string;
  readonly dayOfWeek: number;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface SkillPostDto {
  readonly id: string;
  readonly userId: string;
  readonly author: PublicUserDto;
  readonly postType: PostType;
  readonly skillName: string;
  readonly normalizedSkill: string;
  readonly category: string;
  readonly level: SkillLevel;
  readonly deliveryMode: DeliveryMode;
  readonly durationMinutes: DurationMinutes;
  readonly description: string;
  readonly status: PostStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SessionDto {
  readonly id: string;
  readonly offerPostId: string;
  readonly requestPostId: string | null;
  readonly teacher: PublicUserDto;
  readonly learner: PublicUserDto;
  readonly skillName: string;
  readonly scheduledStart: string;
  readonly durationMinutes: DurationMinutes;
  readonly meetingNotes: string;
  readonly status: SessionStatus;
  readonly teacherConfirmedAt: string | null;
  readonly learnerConfirmedAt: string | null;
  readonly settledAt: string | null;
  readonly createdAt: string;
}

export interface LedgerEntryDto {
  readonly id: string;
  readonly sessionId: string | null;
  readonly entryType: LedgerEntryType;
  readonly deltaMinutes: number;
  readonly note: string;
  readonly createdAt: string;
}

export interface ReportDto {
  readonly id: string;
  readonly reporterId: string;
  readonly reporterName?: string;
  readonly targetType: ReportTargetType;
  readonly targetId: string;
  readonly targetSummary?: string;
  readonly targetStatus?: string;
  readonly reason: ReportReason;
  readonly details: string;
  readonly status: ReportStatus;
  readonly resolutionNote: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
}

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}
