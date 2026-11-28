import { RESOURCES } from './catalog.js';

const FRIENDLY = /^(good first issue|help wanted|good-first-issue|help-wanted)$/i;

export const friendlyIssueCount = (issues) =>
  issues.filter((i) => i.state === 'open' && i.labels.some((l) => FRIENDLY.test(l))).length;

const skillMap = (profile) => new Map((profile?.skills ?? []).map((s) => [s.name.toLowerCase(), s.level]));

/** Compare a contributor's skills to a project's stack. A level-1 skill still counts as a gap. */
export function skillGap(profile, stack) {
  const mine = skillMap(profile);
  const have = [];
  const gap = [];
  for (const tech of stack) {
    const level = mine.get(tech.toLowerCase());
    if (level && level >= 2) have.push({ name: tech, level });
    else gap.push(tech);
  }
  return { have, gap };
}

export function learningPath(gap) {
  const items = gap.map((skill) => ({ skill, resources: RESOURCES[skill] ?? [] }));
  const hours = items.reduce((a, i) => a + (i.resources[0]?.hours ?? 0), 0);
  return { items, hours };
}

/**
 * Deterministic 0-100 match score. Weights:
 * skill coverage 45, domain overlap 20, contribution type 10, weekly time fit 10,
 * open good-first-issue / help-wanted issues 10, project vitality 5.
 * Every term is returned so the UI can explain *why* a project ranks where it does.
 */
export function scoreProject(profile, project, health, issues) {
  const mine = skillMap(profile);
  const stack = project.stack;
  const coverage = stack.length ? stack.reduce((a, t) => a + (mine.get(t.toLowerCase()) ?? 0) / 5, 0) / stack.length : 0.5;
  const sharedDomains = project.domains.filter((d) => profile.domains.includes(d));
  const domain = profile.domains.length ? sharedDomains.length / Math.min(profile.domains.length, Math.max(project.domains.length, 1)) : 0.5;
  const sharedTypes = project.types.filter((t) => profile.types.includes(t));
  const type = profile.types.length ? sharedTypes.length / profile.types.length : 0.5;
  const time = Math.min(1, profile.hours_per_week / Math.max(project.hours_per_week, 1));
  const friendly = Math.min(friendlyIssueCount(issues), 3) / 3;
  const vitality =
    { Active: 1, 'Needs Help': profile.goal === 'give-back' ? 1 : 0.6, Slow: 0.4, Unknown: 0.5, Archived: 0 }[health.vitality] ?? 0.5;

  const score = Math.round(100 * (0.45 * coverage + 0.2 * Math.min(domain, 1) + 0.1 * type + 0.1 * time + 0.1 * friendly + 0.05 * vitality));
  const { have, gap } = skillGap(profile, stack);

  const reasons = [];
  if (have.length) reasons.push(`You already use ${have.map((h) => h.name).join(', ')}.`);
  if (sharedDomains.length) reasons.push(`Matches your interest in ${sharedDomains.join(', ')}.`);
  if (sharedTypes.length) reasons.push(`Needs ${sharedTypes.join(' and ')} work, which you asked for.`);
  const open = friendlyIssueCount(issues);
  if (open) reasons.push(`${open} open good-first-issue or help-wanted ${open === 1 ? 'issue' : 'issues'}.`);
  if (time >= 1) reasons.push(`About ${project.hours_per_week}h/week fits your ${profile.hours_per_week}h.`);
  if (gap.length) reasons.push(`Gap: ${gap.join(', ')}.`);

  return { score, reasons, gap, have };
}
