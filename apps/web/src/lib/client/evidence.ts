import type { ClaimResponse } from '@growthpilot/contracts';

type ClaimType = ClaimResponse['type'];

/** Praise and what someone might do are never demand (GROWTH_PIPELINE_PLAN §4.3). */
const NOT_DEMAND: ReadonlySet<ClaimType> = new Set(['COMPLIMENT', 'HYPOTHETICAL_INTEREST']);

export interface ClaimGroups {
  readonly evidence: ClaimResponse[];
  readonly notDemand: ClaimResponse[];
  /** What a person has rejected is shown apart, so that it is not read as evidence. */
  readonly rejected: ClaimResponse[];
}

export function groupClaims(claims: readonly ClaimResponse[]): ClaimGroups {
  const groups: ClaimGroups = { evidence: [], notDemand: [], rejected: [] };
  for (const claim of claims) {
    if (claim.verification === 'HUMAN_REJECTED') groups.rejected.push(claim);
    else if (NOT_DEMAND.has(claim.type)) groups.notDemand.push(claim);
    else groups.evidence.push(claim);
  }
  return groups;
}

/** `PAST_BEHAVIOUR` → `Past behaviour`. */
export function claimLabel(type: ClaimType): string {
  const words = type.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A message body cut around a quote. Offsets count characters (code points), as
 * the API gives them, not the UTF-16 units that `slice` counts.
 */
export function splitAtSpan(body: string, start: number, end: number): [string, string, string] {
  const characters = Array.from(body);
  const part = (from: number, to?: number) => characters.slice(from, to).join('');
  return [part(0, start), part(start, end), part(end)];
}

export interface Page<T> {
  readonly data: readonly T[];
  readonly nextCursor: string | null;
}

/** Follows the cursor to the end, within a limit; says whether it got there. */
export async function allPages<T>(
  load: (cursor: string | null) => Promise<Page<T>>,
  maxPages = 10,
): Promise<{ data: T[]; complete: boolean }> {
  const data: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const result: Page<T> = await load(cursor);
    data.push(...result.data);
    cursor = result.nextCursor;
    if (cursor === null) return { data, complete: true };
  }
  return { data, complete: false };
}
