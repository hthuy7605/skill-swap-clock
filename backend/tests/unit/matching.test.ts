import { describe, expect, it } from "vitest";
import { computeOverlaps } from "../../src/matching/availability.js";
import { findMatches, type MatchablePost } from "../../src/matching/matcher.js";
import { normalizeSkill } from "../../src/matching/normalize.js";

function makePost(overrides: Partial<MatchablePost> & { id: string; userId: string }): MatchablePost {
  return {
    author: {
      id: overrides.userId,
      displayName: `User ${overrides.userId}`,
      campusMajor: "CS",
      timezone: "UTC",
    },
    userStatus: "ACTIVE",
    postType: "OFFER",
    skillName: "React",
    normalizedSkill: normalizeSkill(overrides.skillName ?? "React"),
    category: "Programming",
    level: "INTERMEDIATE",
    deliveryMode: "ONLINE",
    durationMinutes: 60,
    description: "",
    status: "OPEN",
    ...overrides,
  };
}

describe("normalizeSkill", () => {
  it("normalizes casing, whitespace, and common skill aliases", () => {
    expect(normalizeSkill("  ReactJS  ")).toBe("react");
    expect(normalizeSkill("Postgres")).toBe("postgresql");
    expect(normalizeSkill("JS")).toBe("javascript");
    expect(normalizeSkill("UX")).toBe("ui/ux");
    expect(normalizeSkill("Calculus")).toBe("calculus");
    expect(normalizeSkill("constructor")).toBe("constructor");
    expect(normalizeSkill("toString")).toBe("tostring");
  });
});

describe("computeOverlaps", () => {
  it("rejects 29-minute overlaps and accepts 30-minute overlaps", () => {
    const a = [{ dayOfWeek: 1, startMinute: 600, endMinute: 660 }];
    const b29 = [{ dayOfWeek: 1, startMinute: 631, endMinute: 700 }];
    const b30 = [{ dayOfWeek: 1, startMinute: 630, endMinute: 700 }];

    expect(computeOverlaps(a, b29, 30)).toEqual([]);
    expect(computeOverlaps(a, b30, 30)).toEqual([
      { dayOfWeek: 1, startMinute: 630, endMinute: 660, durationMinutes: 30 },
    ]);
  });

  it("ignores different days of the week", () => {
    const a = [{ dayOfWeek: 1, startMinute: 600, endMinute: 720 }];
    const b = [{ dayOfWeek: 2, startMinute: 600, endMinute: 720 }];
    expect(computeOverlaps(a, b, 30)).toEqual([]);
  });

  it("merges overlapping availability windows instead of double-counting", () => {
    const a = [
      { dayOfWeek: 1, startMinute: 1080, endMinute: 1200 },
      { dayOfWeek: 1, startMinute: 1110, endMinute: 1260 },
    ];
    const b = [{ dayOfWeek: 1, startMinute: 1080, endMinute: 1260 }];
    expect(computeOverlaps(a, b, 30)).toEqual([
      { dayOfWeek: 1, startMinute: 1080, endMinute: 1260, durationMinutes: 180 },
    ]);
  });
});

describe("findMatches", () => {
  it("matches exact/alias complementary skills, excludes self & suspended users, and ranks mutual swaps higher", () => {
    const viewerRequest = makePost({
      id: "req-maya-ux",
      userId: "maya",
      postType: "REQUEST",
      skillName: "UI/UX Design",
      normalizedSkill: normalizeSkill("UI/UX Design"),
      category: "Design",
      deliveryMode: "ONLINE",
    });
    const viewerOffer = makePost({
      id: "off-maya-react",
      userId: "maya",
      postType: "OFFER",
      skillName: "React",
      normalizedSkill: normalizeSkill("React"),
      category: "Programming",
      deliveryMode: "ONLINE",
    });

    const mutualOffer = makePost({
      id: "off-liam-ux",
      userId: "liam",
      postType: "OFFER",
      skillName: "UX Design",
      normalizedSkill: "ui/ux",
      category: "Design",
      deliveryMode: "EITHER",
    });
    const mutualReq = makePost({
      id: "req-liam-react",
      userId: "liam",
      postType: "REQUEST",
      skillName: "ReactJS",
      normalizedSkill: normalizeSkill("ReactJS"),
      category: "Programming",
      deliveryMode: "ONLINE",
    });

    const oneWayOffer = makePost({
      id: "off-zoe-ux",
      userId: "zoe",
      postType: "OFFER",
      skillName: "UX",
      normalizedSkill: normalizeSkill("UX"),
      category: "Design",
      deliveryMode: "ONLINE",
    });

    const categoryOnlyOffer = makePost({
      id: "off-sam-figma",
      userId: "sam",
      postType: "OFFER",
      skillName: "Illustration",
      normalizedSkill: normalizeSkill("Illustration"),
      category: "Design",
      deliveryMode: "IN_PERSON",
    });

    const selfOffer = makePost({
      id: "off-maya-ux",
      userId: "maya",
      postType: "OFFER",
      skillName: "UI/UX Design",
      normalizedSkill: normalizeSkill("UI/UX Design"),
      category: "Design",
    });

    const suspendedOffer = makePost({
      id: "off-bad-ux",
      userId: "bad",
      userStatus: "SUSPENDED",
      postType: "OFFER",
      skillName: "UI/UX Design",
      normalizedSkill: normalizeSkill("UI/UX Design"),
      category: "Design",
    });

    const closedOffer = makePost({
      id: "off-closed-ux",
      userId: "closed",
      postType: "OFFER",
      skillName: "UI/UX Design",
      normalizedSkill: normalizeSkill("UI/UX Design"),
      category: "Design",
      status: "CLOSED",
    });

    const slotsByUser = new Map([
      ["maya", [{ dayOfWeek: 1, startMinute: 1080, endMinute: 1200 }]],
      ["liam", [{ dayOfWeek: 1, startMinute: 1110, endMinute: 1230 }]],
      ["zoe", [{ dayOfWeek: 1, startMinute: 1110, endMinute: 1230 }]],
      ["sam", [{ dayOfWeek: 4, startMinute: 600, endMinute: 720 }]],
    ]);

    const matches = findMatches({
      viewerId: "maya",
      viewerPosts: [viewerRequest, viewerOffer],
      candidatePosts: [
        mutualOffer,
        mutualReq,
        oneWayOffer,
        categoryOnlyOffer,
        selfOffer,
        suspendedOffer,
        closedOffer,
      ],
      availabilityByUser: slotsByUser,
      focusPostId: "req-maya-ux",
      requireOverlap: false,
    });

    const ids = matches.map((m) => m.candidatePost.id);
    expect(ids).toEqual(["off-liam-ux", "off-zoe-ux", "off-sam-figma"]);
    expect(matches[0]?.isMutualSwap).toBe(true);
    expect(matches[0]?.score).toBe(80); // 45 exact + 10 overlap + 15 mutual + 10 mode
    expect(matches[1]?.isMutualSwap).toBe(false);
    expect(matches[1]?.score).toBe(65); // 45 exact + 10 overlap + 10 mode
    expect(matches[2]?.score).toBe(20); // category only, no overlap, incompatible mode

    const overlapOnly = findMatches({
      viewerId: "maya",
      viewerPosts: [viewerRequest, viewerOffer],
      candidatePosts: [mutualOffer, mutualReq, oneWayOffer, categoryOnlyOffer],
      availabilityByUser: slotsByUser,
      focusPostId: "req-maya-ux",
      requireOverlap: true,
    });
    expect(overlapOnly.map((m) => m.candidatePost.id)).toEqual(["off-liam-ux", "off-zoe-ux"]);
  });
});
