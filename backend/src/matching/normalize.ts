const SKILL_ALIASES = new Map<string, string>([
  ["js", "javascript"],
  ["ts", "typescript"],
  ["py", "python"],
  ["postgres", "postgresql"],
  ["pg", "postgresql"],
  ["reactjs", "react"],
  ["react.js", "react"],
  ["nodejs", "node.js"],
  ["node", "node.js"],
  ["ux", "ui/ux"],
  ["ui/ux design", "ui/ux"],
  ["ux design", "ui/ux"],
  ["ui design", "ui/ux"],
  ["calc", "calculus"],
  ["stats", "statistics"],
  ["eng", "english"],
]);

/** Normalize a skill label to a canonical lowercase token for deterministic matching. */
export function normalizeSkill(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return SKILL_ALIASES.get(cleaned) ?? cleaned;
}
