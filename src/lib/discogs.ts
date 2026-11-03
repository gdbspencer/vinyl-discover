import { DiscogsRelease } from './types';

const BASE_URL = 'https://api.discogs.com';
const USER_AGENT = process.env.DISCOGS_USER_AGENT || 'VinylDiscover/1.0';

let recentRequests: number[] = [];
let rateLimitRemaining = 60;

function authParams(): string {
  return `key=${process.env.DISCOGS_CONSUMER_KEY}&secret=${process.env.DISCOGS_CONSUMER_SECRET}`;
}

/**
 * Sleep for ms, but never past the deadline. Waits here (rate limiting, retries)
 * can be up to ~60s, so without the cap a function can blow through Vercel's
 * maxDuration before the caller's shouldYield() check gets a chance to run.
 */
function sleep(ms: number, deadline: number): Promise<void> {
  const capped = Math.min(ms, Math.max(0, deadline - Date.now()));
  return new Promise((r) => setTimeout(r, capped));
}

async function throttle(deadline: number): Promise<void> {
  const now = Date.now();
  // Clean old timestamps (older than 60s)
  recentRequests = recentRequests.filter((t) => now - t < 60_000);

  if (rateLimitRemaining < 5 || recentRequests.length >= 55) {
    // Wait until oldest request falls out of the 60s window
    const oldest = recentRequests[0] || now;
    const waitMs = Math.max(0, 60_000 - (now - oldest)) + 1000;
    await sleep(waitMs, deadline);
    recentRequests = recentRequests.filter((t) => Date.now() - t < 60_000);
  }
}

async function discogsGet(path: string, deadline: number = Infinity): Promise<Response> {
  await throttle(deadline);

  const separator = path.includes('?') ? '&' : '?';
  const url = `${BASE_URL}${path}${separator}${authParams()}`;

  recentRequests.push(Date.now());

  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.discogs.v2.discogs+json',
    },
  });

  const remaining = res.headers.get('X-Discogs-Ratelimit-Remaining');
  if (remaining) rateLimitRemaining = parseInt(remaining, 10);

  if (res.status === 429) {
    const retryAfter = parseInt(res.headers.get('Retry-After') || '60', 10);
    await sleep(retryAfter * 1000, deadline);
    // If the wait ran into the deadline, return the 429: the caller's shouldYield()
    // is now true, so it stops rather than counting a partly fetched list.
    if (Date.now() < deadline) return discogsGet(path, deadline); // retry
  }

  if (res.status >= 500) {
    // Retry with backoff up to 3 times, going through throttle each time
    for (let attempt = 0; attempt < 3; attempt++) {
      await sleep((2 ** attempt) * 1000, deadline);
      if (Date.now() >= deadline) break;
      await throttle(deadline);
      recentRequests.push(Date.now());
      const retry = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/vnd.discogs.v2.discogs+json',
        },
      });
      const retryRemaining = retry.headers.get('X-Discogs-Ratelimit-Remaining');
      if (retryRemaining) rateLimitRemaining = parseInt(retryRemaining, 10);
      if (retry.ok) return retry;
    }
  }

  if (res.status === 403) {
    // A private collection or wantlist: expected for many collectors, so not an error.
    console.log(`[Discogs] Private (403): ${path}`);
  } else if (!res.ok) {
    // Callers treat failures as empty results, so surface them here.
    // Log the path only — the full URL contains the API key and secret.
    console.error(`[Discogs] ${res.status} ${res.statusText} for ${path}`);
  }

  return res;
}

interface PaginatedResponse {
  pagination: { page: number; pages: number; per_page: number; items: number };
}

const PER_PAGE = 100;

interface PagedResult<T> {
  items: T[];
  /** complete: every page fetched · cap: hit maxPages · yield: time limit · error: a request failed */
  stopReason: 'complete' | 'cap' | 'yield' | 'error';
  /** The page the fetch stopped on */
  page: number;
  totalItems?: number;
}

async function fetchAllPages<T>(
  basePath: string,
  extractItems: (data: Record<string, unknown>) => T[],
  shouldYield?: () => boolean,
  maxPages?: number,
  deadline: number = Infinity,
): Promise<PagedResult<T>> {
  const allItems: T[] = [];
  let page = 1;
  let totalItems: number | undefined;

  while (true) {
    if (shouldYield?.()) return { items: allItems, stopReason: 'yield', page, totalItems };
    if (maxPages && page > maxPages) return { items: allItems, stopReason: 'cap', page, totalItems };

    const separator = basePath.includes('?') ? '&' : '?';
    const res = await discogsGet(`${basePath}${separator}page=${page}&per_page=${PER_PAGE}`, deadline);

    if (!res.ok) return { items: allItems, stopReason: 'error', page, totalItems };

    const data = await res.json() as PaginatedResponse & Record<string, unknown>;
    totalItems = data.pagination.items;
    const items = extractItems(data);
    allItems.push(...items);

    if (page >= data.pagination.pages) break;
    page++;
  }

  return { items: allItems, stopReason: 'complete', page, totalItems };
}

/**
 * Log a user's collection or wantlist fetch that stopped before its last page.
 * Stopping for the time limit isn't logged: that user is fetched again next chunk.
 */
function logEarlyStop(list: 'collection' | 'wantlist', username: string, result: PagedResult<unknown>, maxPages: number): void {
  if (result.stopReason === 'cap') {
    console.log(`[Cap] User ${username} ${list} capped at ${maxPages * PER_PAGE} (total: ${result.totalItems})`);
  } else if (result.stopReason === 'error' && result.page > 1) {
    // A failure on page 1 just means no data (usually a private list); a later one leaves a partial list
    console.warn(`[Discogs] User ${username} ${list} incomplete: page ${result.page} failed, keeping ${result.items.length} items`);
  }
}

/** A record in a user's collection or wantlist, with its album (master) if it has one. */
export interface ListItem {
  id: number;
  masterId: number | null;
}

/** A user's collection or wantlist, as far as the page cap allowed. */
export interface UserList {
  items: ListItem[];
  /** How many records the list really holds, including any beyond the page cap */
  total: number;
  /** Whether the page cap cut the list short */
  capped: boolean;
}

function toListItems(entries: unknown): ListItem[] {
  const list = (entries as { id: number; basic_information?: { id: number; master_id?: number } }[]) || [];
  return list.map((e) => ({ id: e.basic_information?.id || e.id, masterId: e.basic_information?.master_id || null }));
}

function toUserList(result: PagedResult<ListItem>): UserList {
  return { items: result.items, total: result.totalItems ?? result.items.length, capped: result.stopReason === 'cap' };
}

export class DiscogsClient {
  /** Absolute time (ms) after which rate-limit and retry waits are cut short. */
  private deadline = Infinity;

  setDeadline(deadline: number): void {
    this.deadline = deadline;
  }

  /**
   * Get users from the release page (contributors + submitter), the master_id and how
   * many users have the release. Combines all three from a single API call.
   */
  async getReleaseCommunityUsersAndMaster(
    releaseId: number,
    shouldYield?: () => boolean,
  ): Promise<{ users: string[]; masterId: number | null; have: number }> {
    if (shouldYield?.()) return { users: [], masterId: null, have: 0 };
    const res = await discogsGet(`/releases/${releaseId}`, this.deadline);
    if (!res.ok) return { users: [], masterId: null, have: 0 };

    const data = await res.json() as Record<string, unknown>;

    // Extract contributors + submitter
    const contributors = (data.contributors as { username: string; resource_url: string }[]) || [];
    const usernames = contributors.map((c) => c.username);

    const community = data.community as Record<string, unknown> | undefined;
    const submitter = community?.submitter as { username: string } | undefined;
    if (submitter?.username) {
      usernames.push(submitter.username);
    }

    // Extract master_id
    const masterId = (data.master_id as number) || null;
    const have = (community?.have as number) || 0;

    return { users: [...new Set(usernames)], masterId, have };
  }

  /**
   * Get users from the release page: contributors (metadata editors) + submitter.
   */
  async getReleaseCommunityUsers(
    releaseId: number,
    shouldYield?: () => boolean,
  ): Promise<string[]> {
    const { users } = await this.getReleaseCommunityUsersAndMaster(releaseId, shouldYield);
    return users;
  }

  /**
   * Get version release IDs for a master release, and how many users own the album
   * (summed across the versions fetched, as getMasterTotalOwnership does).
   * Returns up to maxVersions release IDs (sampled from available versions).
   */
  async getMasterVersions(
    masterId: number,
    maxVersions: number = 15,
    shouldYield?: () => boolean,
  ): Promise<{ releaseIds: number[]; owners: number }> {
    const releaseIds: number[] = [];
    let owners = 0;
    let page = 1;
    const maxPages = 2; // Only fetch 1-2 pages

    while (page <= maxPages) {
      if (shouldYield?.()) break;

      const res = await discogsGet(`/masters/${masterId}/versions?page=${page}&per_page=100`, this.deadline);
      if (!res.ok) break;

      const data = await res.json() as PaginatedResponse & Record<string, unknown>;
      const versions = (data.versions as { id: number; stats?: { community?: { in_collection?: number } } }[]) || [];
      releaseIds.push(...versions.map((v) => v.id));
      owners += versions.reduce((sum, v) => sum + (v.stats?.community?.in_collection || 0), 0);

      if (releaseIds.length >= maxVersions) break;
      if (page >= data.pagination.pages) break;
      page++;
    }

    // If we have more than maxVersions, sample evenly across the list
    if (releaseIds.length > maxVersions) {
      const step = releaseIds.length / maxVersions;
      const sampled: number[] = [];
      for (let i = 0; i < maxVersions; i++) {
        sampled.push(releaseIds[Math.floor(i * step)]);
      }
      return { releaseIds: sampled, owners };
    }

    return { releaseIds, owners };
  }

  /**
   * Harvest all discoverable users for a release via master release expansion.
   * Fetches contributors from the submitted release and sibling pressings, and returns
   * the release's album (master) and how many users own it across pressings.
   */
  async harvestUsersForRelease(
    releaseId: number,
    shouldYield?: () => boolean,
  ): Promise<{ users: string[]; masterId: number | null; owners: number }> {
    const allUsers: string[] = [];

    // 1. Get contributors from the submitted release itself (+ master_id)
    const { users: directUsers, masterId, have } = await this.getReleaseCommunityUsersAndMaster(releaseId, shouldYield);
    allUsers.push(...directUsers);
    const result = (owners: number) => ({ users: [...new Set(allUsers)], masterId, owners });
    if (shouldYield?.()) return result(have);

    // 2. If no master release, return what we have
    if (!masterId) return result(have);

    // 3. Get sibling version release IDs, and the album's owners across pressings
    const { releaseIds: versionIds, owners } = await this.getMasterVersions(masterId, 15, shouldYield);
    if (shouldYield?.()) return result(owners || have);

    // 4. Fetch contributors from each sibling version
    for (const versionId of versionIds) {
      if (versionId === releaseId) continue; // Skip the one we already fetched
      if (shouldYield?.()) break;

      const users = await this.getReleaseCommunityUsers(versionId, shouldYield);
      allUsers.push(...users);
    }

    return result(owners || have);
  }

  /**
   * Get a user's full collection (folder 0 = all items).
   */
  async getUserCollection(
    username: string,
    shouldYield?: () => boolean,
    maxPages: number = 50,
  ): Promise<UserList> {
    const result = await fetchAllPages(
      `/users/${encodeURIComponent(username)}/collection/folders/0/releases`,
      (data) => toListItems(data.releases),
      shouldYield,
      maxPages,
      this.deadline,
    );
    logEarlyStop('collection', username, result, maxPages);
    return toUserList(result);
  }

  /**
   * Get a user's wantlist.
   */
  async getUserWantlist(
    username: string,
    shouldYield?: () => boolean,
    maxPages: number = 50,
  ): Promise<UserList> {
    const result = await fetchAllPages(
      `/users/${encodeURIComponent(username)}/wants`,
      (data) => toListItems(data.wants),
      shouldYield,
      maxPages,
      this.deadline,
    );
    logEarlyStop('wantlist', username, result, maxPages);
    return toUserList(result);
  }

  /**
   * Whether a release (this exact pressing) is in a user's collection. One request, so
   * it can find seeds that sit beyond the page cap of a very large collection.
   */
  async ownsRelease(username: string, releaseId: number): Promise<boolean> {
    const res = await discogsGet(
      `/users/${encodeURIComponent(username)}/collection/releases/${releaseId}`,
      this.deadline,
    );
    if (!res.ok) return false;
    const data = await res.json() as { releases?: unknown[] };
    return (data.releases?.length ?? 0) > 0;
  }

  /**
   * Get total ownership across all pressings of a master release.
   * Sums stats.community.in_collection from the first page of versions.
   */
  async getMasterTotalOwnership(masterId: number): Promise<number> {
    const res = await discogsGet(`/masters/${masterId}/versions?per_page=100&page=1`, this.deadline);
    if (!res.ok) return 0;

    const data = await res.json() as Record<string, unknown>;
    const versions = (data.versions as { stats?: { community?: { in_collection?: number } } }[]) || [];

    let total = 0;
    for (const version of versions) {
      total += version.stats?.community?.in_collection || 0;
    }

    return total;
  }

  /**
   * Get release metadata.
   */
  async getReleaseMetadata(releaseId: number): Promise<DiscogsRelease | null> {
    const res = await discogsGet(`/releases/${releaseId}`, this.deadline);
    if (!res.ok) return null;

    const data = await res.json() as Record<string, unknown>;
    const community = data.community as { have?: number } | undefined;
    return {
      id: data.id as number,
      title: data.title as string,
      artists: (data.artists as { name: string }[]) || [],
      year: data.year as number,
      genres: (data.genres as string[]) || [],
      styles: (data.styles as string[]) || [],
      thumb: (data.thumb as string) || '',
      uri: data.uri as string,
      communityHave: community?.have || 0,
      masterId: (data.master_id as number) || undefined,
    };
  }
}
