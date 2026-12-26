import type {
  AvailabilitySlotDto,
  DeliveryMode,
  DurationMinutes,
  PostStatus,
  PostType,
  PublicUserDto,
  SkillLevel,
  UserStatus,
} from "../domain/types.js";
import { computeOverlaps, type OverlappingSlot } from "./availability.js";

export interface MatchablePost {
  readonly id: string;
  readonly userId: string;
  readonly author: PublicUserDto;
  readonly userStatus: UserStatus;
  readonly postType: PostType;
  readonly skillName: string;
  readonly normalizedSkill: string;
  readonly category: string;
  readonly level: SkillLevel;
  readonly deliveryMode: DeliveryMode;
  readonly durationMinutes: DurationMinutes;
  readonly description: string;
  readonly status: PostStatus;
}

export interface MatchResult {
  readonly viewerPostId: string;
  readonly viewerPostType: PostType;
  readonly viewerSkillName: string;
  readonly candidatePost: Omit<MatchablePost, "userStatus">;
  readonly score: number;
  readonly isMutualSwap: boolean;
  readonly overlappingSlots: readonly OverlappingSlot[];
  readonly totalOverlapMinutes: number;
  readonly matchReasons: readonly string[];
}

export interface FindMatchesInput {
  readonly viewerId: string;
  readonly viewerPosts: readonly MatchablePost[];
  readonly candidatePosts: readonly MatchablePost[];
  readonly availabilityByUser: ReadonlyMap<string, readonly AvailabilitySlotDto[]>;
  readonly focusPostId?: string;
  readonly requireOverlap?: boolean;
  readonly deliveryMode?: DeliveryMode;
}

function areModesCompatible(a: DeliveryMode, b: DeliveryMode): boolean {
  return a === "EITHER" || b === "EITHER" || a === b;
}

function hasReciprocalMatch(
  viewerPosts: readonly MatchablePost[],
  candidateUserPosts: readonly MatchablePost[],
  viewerFocusType: PostType,
): boolean {
  const oppositeViewerPosts = viewerPosts.filter(
    (p) => p.status === "OPEN" && p.postType !== viewerFocusType,
  );
  return oppositeViewerPosts.some((vp) =>
    candidateUserPosts.some(
      (cp) =>
        cp.status === "OPEN" &&
        cp.postType !== vp.postType &&
        cp.normalizedSkill === vp.normalizedSkill,
    ),
  );
}

/**
 * Deterministically match complementary skill posts and overlapping availability.
 *
 * Scoring (0-100):
 *  - Exact normalized skill match: +45 (or same category fallback: +20; else skipped)
 *  - Overlapping availability (>=30m): min(30, overlaps.length * 10)
 *  - Mutual 2-way reciprocal swap bonus: +15
 *  - Compatible delivery mode: +10
 */
export function findMatches(input: FindMatchesInput): readonly MatchResult[] {
  const {
    viewerId,
    viewerPosts,
    candidatePosts,
    availabilityByUser,
    focusPostId,
    requireOverlap = false,
    deliveryMode,
  } = input;

  const activeViewerPosts = viewerPosts.filter((p) => {
    if (p.status !== "OPEN" || p.userId !== viewerId) return false;
    if (focusPostId && p.id !== focusPostId) return false;
    return true;
  });

  if (activeViewerPosts.length === 0) return [];

  const eligibleCandidates = candidatePosts.filter(
    (p) => p.userId !== viewerId && p.userStatus === "ACTIVE" && p.status === "OPEN",
  );

  const postsByCandidateUser = new Map<string, MatchablePost[]>();
  for (const post of eligibleCandidates) {
    const bucket = postsByCandidateUser.get(post.userId);
    if (bucket) {
      bucket.push(post);
    } else {
      postsByCandidateUser.set(post.userId, [post]);
    }
  }

  const viewerSlots = availabilityByUser.get(viewerId) ?? [];
  const results: MatchResult[] = [];

  for (const vp of activeViewerPosts) {
    for (const cp of eligibleCandidates) {
      if (cp.postType === vp.postType) continue;
      if (deliveryMode && !areModesCompatible(cp.deliveryMode, deliveryMode)) continue;

      const exactSkill = cp.normalizedSkill === vp.normalizedSkill;
      const sameCategory = cp.category.toLowerCase() === vp.category.toLowerCase();
      if (!exactSkill && !sameCategory) continue;

      const reasons: string[] = [];
      let score = 0;

      if (exactSkill) {
        score += 45;
        reasons.push(`Exact skill match: ${cp.skillName}`);
      } else {
        score += 20;
        reasons.push(`Same category: ${cp.category}`);
      }

      const candidateSlots = availabilityByUser.get(cp.userId) ?? [];
      const overlaps = computeOverlaps(viewerSlots, candidateSlots, 30);
      if (requireOverlap && overlaps.length === 0) continue;

      const overlapPoints = Math.min(30, overlaps.length * 10);
      if (overlapPoints > 0) {
        score += overlapPoints;
        reasons.push(
          `${overlaps.length} overlapping time ${overlaps.length === 1 ? "slot" : "slots"}`,
        );
      }

      const candidateUserPosts = postsByCandidateUser.get(cp.userId) ?? [];
      const isMutualSwap = hasReciprocalMatch(viewerPosts, candidateUserPosts, vp.postType);
      if (isMutualSwap) {
        score += 15;
        reasons.push("Mutual 2-way skill swap");
      }

      if (areModesCompatible(vp.deliveryMode, cp.deliveryMode)) {
        score += 10;
        reasons.push(`Compatible mode: ${cp.deliveryMode}`);
      }

      const totalOverlapMinutes = overlaps.reduce((sum, s) => sum + s.durationMinutes, 0);
      const { userStatus: _omitStatus, ...publicCandidate } = cp;

      results.push({
        viewerPostId: vp.id,
        viewerPostType: vp.postType,
        viewerSkillName: vp.skillName,
        candidatePost: publicCandidate,
        score: Math.min(100, score),
        isMutualSwap,
        overlappingSlots: overlaps,
        totalOverlapMinutes,
        matchReasons: reasons,
      });
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.totalOverlapMinutes !== a.totalOverlapMinutes) {
      return b.totalOverlapMinutes - a.totalOverlapMinutes;
    }
    return a.candidatePost.id.localeCompare(b.candidatePost.id);
  });

  return results;
}
