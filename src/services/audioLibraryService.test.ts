import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  extractAudioFromRawReel,
  mergeAudioTrackRow,
  parseInstagramAudioOrReelInput,
  sanitizeAudioDownloadFilename,
  type GlobalAudioTrackRow,
} from '../utils/audioLibraryUtils.ts';
import {
  clearReelsServiceCachesForTests,
  runUniversalReelSearch,
  syncCreatorChannel,
  type GlobalCreatorRow,
  type GlobalReelRow,
} from './reelsDatabaseService.ts';
import {
  getAudioTrackReels,
  pullAudioLibrary,
  queryAudioLibrary,
  resolveAudioStreamSource,
  toggleUserSavedAudio,
} from './audioLibraryService.ts';

interface SavedAudioRecord {
  user_id: string;
  audio_id: string;
  created_at: string;
}

function createAudioLibraryMockSupabase(initial?: {
  tracks?: GlobalAudioTrackRow[];
  saved?: SavedAudioRecord[];
  reels?: GlobalReelRow[];
  creators?: GlobalCreatorRow[];
}) {
  const tracks = new Map<string, GlobalAudioTrackRow>(
    (initial?.tracks || []).map((t) => [t.audio_id, { ...t }])
  );
  const saved = new Map<string, SavedAudioRecord>(
    (initial?.saved || []).map((s) => [`${s.user_id}:${s.audio_id}`, { ...s }])
  );
  const reels = new Map<string, GlobalReelRow>(
    (initial?.reels || []).map((r) => [r.shortcode, { ...r }])
  );
  const creators = new Map<string, GlobalCreatorRow>(
    (initial?.creators || []).map((c) => [c.handle, { ...c }])
  );

  const client = {
    from(table: string) {
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const orderBys: Array<{ col: string; ascending: boolean }> = [];
      let limitVal: number | null = null;
      let countMode: 'exact' | null = null;
      let headOnly = false;
      let pendingUpdate: Record<string, unknown> | null = null;
      let pendingDelete = false;

      const getRows = (): Array<Record<string, unknown>> => {
        if (table === 'global_audio_tracks') {
          return Array.from(tracks.values()) as unknown as Array<Record<string, unknown>>;
        }
        if (table === 'user_saved_audio') {
          return Array.from(saved.values()) as unknown as Array<Record<string, unknown>>;
        }
        if (table === 'global_reels') {
          return Array.from(reels.values()) as unknown as Array<Record<string, unknown>>;
        }
        if (table === 'global_creators') {
          return Array.from(creators.values()) as unknown as Array<Record<string, unknown>>;
        }
        return [];
      };

      const executeOp = () => {
        const matched = getRows().filter((r) => filters.every((fn) => fn(r)));

        if (pendingDelete) {
          if (table === 'user_saved_audio') {
            for (const row of matched) {
              saved.delete(`${String(row.user_id)}:${String(row.audio_id)}`);
            }
          }
          return { data: [], error: null, count: matched.length };
        }

        if (pendingUpdate) {
          if (table === 'global_audio_tracks') {
            for (const row of matched) {
              const id = String(row.audio_id);
              const existing = tracks.get(id);
              if (existing) {
                tracks.set(id, { ...existing, ...(pendingUpdate as Partial<GlobalAudioTrackRow>) });
              }
            }
          }
          return { data: matched, error: null, count: matched.length };
        }

        let rows = [...matched];
        if (orderBys.length > 0) {
          rows.sort((a, b) => {
            for (const { col, ascending } of orderBys) {
              const av = a[col];
              const bv = b[col];
              if (av === bv) continue;
              if (av === null || av === undefined) return 1;
              if (bv === null || bv === undefined) return -1;
              if (typeof av === 'boolean' && typeof bv === 'boolean') {
                return ascending ? Number(av) - Number(bv) : Number(bv) - Number(av);
              }
              if (typeof av === 'number' && typeof bv === 'number') {
                return ascending ? av - bv : bv - av;
              }
              const cmp = String(av).localeCompare(String(bv));
              if (cmp !== 0) return ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        const total = rows.length;
        if (limitVal !== null) rows = rows.slice(0, limitVal);
        return {
          data: headOnly ? [] : rows,
          error: null,
          ...(countMode ? { count: total } : {}),
        };
      };

      const builder: Record<string, unknown> = {
        select(_cols?: string, opts?: { count?: 'exact'; head?: boolean }) {
          if (opts?.count === 'exact') countMode = 'exact';
          if (opts?.head) headOnly = true;
          return builder;
        },
        eq(col: string, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: string, vals: unknown[]) {
          const set = new Set(vals);
          filters.push((r) => set.has(r[col]));
          return builder;
        },
        gt(col: string, val: number) {
          filters.push((r) => typeof r[col] === 'number' && (r[col] as number) > val);
          return builder;
        },
        not(col: string, op: string, val: unknown) {
          if (op === 'is' && val === null) {
            filters.push((r) => r[col] !== null && r[col] !== undefined);
          }
          return builder;
        },
        or() {
          return builder;
        },
        order(col: string, opts?: { ascending?: boolean }) {
          orderBys.push({ col, ascending: opts?.ascending !== false });
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        update(patch: Record<string, unknown>) {
          pendingUpdate = patch;
          return builder;
        },
        delete() {
          pendingDelete = true;
          return builder;
        },
        async maybeSingle() {
          const res = executeOp();
          return { data: res.data[0] || null, error: null };
        },
        then(onFulfilled: (value: unknown) => unknown) {
          return Promise.resolve(executeOp()).then(onFulfilled);
        },
        async upsert(rowsInput: Record<string, unknown> | Record<string, unknown>[]) {
          const arr = Array.isArray(rowsInput) ? rowsInput : [rowsInput];
          if (table === 'global_audio_tracks') {
            for (const row of arr) {
              const id = String(row.audio_id || '');
              if (id) {
                const prev = tracks.get(id);
                tracks.set(id, { ...(prev || {}), ...row } as GlobalAudioTrackRow);
              }
            }
          } else if (table === 'user_saved_audio') {
            for (const row of arr) {
              const uid = String(row.user_id || '');
              const aid = String(row.audio_id || '');
              if (uid && aid) {
                saved.set(`${uid}:${aid}`, {
                  user_id: uid,
                  audio_id: aid,
                  created_at: String(row.created_at || new Date().toISOString()),
                });
              }
            }
          } else if (table === 'global_reels') {
            for (const row of arr) {
              const code = String(row.shortcode || '');
              if (code) {
                const prev = reels.get(code);
                reels.set(code, { ...(prev || {}), ...row } as GlobalReelRow);
              }
            }
          } else if (table === 'global_creators') {
            for (const row of arr) {
              const h = String(row.handle || '');
              if (h) {
                const prev = creators.get(h);
                creators.set(h, { ...(prev || {}), ...row } as GlobalCreatorRow);
              }
            }
          }
          return { data: arr, error: null };
        },
      };
      return builder;
    },
  };

  return {
    supabase: client as unknown as SupabaseClient,
    tracks,
    saved,
    reels,
    creators,
  };
}

function makeMockAudioTrack(overrides: Partial<GlobalAudioTrackRow> & { audio_id: string }): GlobalAudioTrackRow {
  return {
    title: 'Sample Track',
    artist: 'Sample Artist',
    is_original: false,
    duration_ms: 15000,
    cover_url: 'https://scontent.cdninstagram.com/cover.jpg',
    audio_stream_url: 'https://scontent.cdninstagram.com/audio.m4a',
    r2_audio_url: null,
    sample_reel_shortcode: 'REEL001',
    usage_count: 1,
    avg_reel_views: 50_000,
    search_tags: [],
    is_trending: false,
    last_refreshed_at: '2026-12-10T00:00:00.000Z',
    updated_at: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('Instagram Music & Audio Library utilities', () => {
  it('extracts licensed track metadata from clips_metadata.music_info.music_asset_info', () => {
    const candidate = extractAudioFromRawReel({
      shortcode: 'LIC1234',
      play_count: 240_000,
      clips_metadata: {
        music_info: {
          music_asset_info: {
            audio_asset_id: '9988776655',
            title: 'Midnight Frame',
            display_artist: 'Koda',
            duration_in_ms: 28500,
            cover_artwork_thumbnail_uri: 'https://scontent.cdninstagram.com/t.jpg',
            fast_start_progressive_download_url: 'https://scontent.cdninstagram.com/fast.m4a',
            progressive_download_url: 'https://scontent.cdninstagram.com/slow.m4a',
          },
        },
      },
    });
    assert.ok(candidate);
    assert.equal(candidate.audio_id, '9988776655');
    assert.equal(candidate.title, 'Midnight Frame');
    assert.equal(candidate.artist, 'Koda');
    assert.equal(candidate.is_original, false);
    assert.equal(candidate.duration_ms, 28500);
    assert.equal(candidate.audio_stream_url, 'https://scontent.cdninstagram.com/fast.m4a');
    assert.equal(candidate.sample_reel_shortcode, 'LIC1234');
    assert.equal(candidate.reel_views, 240_000);
  });

  it('extracts original sound metadata from clips_metadata.original_sound_info', () => {
    const candidate = extractAudioFromRawReel({
      code: 'ORIG999',
      video_play_count: 120_000,
      clips_metadata: {
        original_sound_info: {
          audio_id: '44556677',
          original_audio_title: '',
          duration_in_ms: 14000,
          progressive_download_url: 'https://scontent.cdninstagram.com/orig.m4a',
          ig_artist: {
            username: 'revenco.film',
            profile_pic_url: 'https://scontent.cdninstagram.com/avatar.jpg',
          },
        },
      },
    });
    assert.ok(candidate);
    assert.equal(candidate.audio_id, '44556677');
    assert.equal(candidate.title, 'Original Audio');
    assert.equal(candidate.artist, '@revenco.film');
    assert.equal(candidate.is_original, true);
    assert.equal(candidate.audio_stream_url, 'https://scontent.cdninstagram.com/orig.m4a');
  });

  it('returns null safely when clips_metadata is null or missing valid audio_id', () => {
    assert.equal(extractAudioFromRawReel({ shortcode: 'NO_META', clips_metadata: null }), null);
    assert.equal(
      extractAudioFromRawReel({
        shortcode: 'NO_ID',
        clips_metadata: { music_info: { music_asset_info: { title: 'Missing ID' } } },
      }),
      null
    );
  });

  it('mergeAudioTrackRow increments usage, excludes null views from rolling avg, preserves r2_audio_url, and dedupes search_tags', () => {
    const existing = makeMockAudioTrack({
      audio_id: '111222',
      usage_count: 2,
      avg_reel_views: 100_000,
      search_tags: ['lofi'],
      r2_audio_url: 'https://pub-example.r2.dev/audio/111222.m4a',
      sample_reel_shortcode: 'FIRST_CODE',
    });

    const merged = mergeAudioTrackRow(
      existing,
      {
        audio_id: '111222',
        title: 'Warm Tape',
        artist: 'Koda',
        is_original: false,
        duration_ms: 20_000,
        cover_url: null,
        audio_stream_url: 'https://scontent.cdninstagram.com/new.m4a',
        sample_reel_shortcode: 'SECOND_CODE',
        reel_views: 250_000,
      },
      {
        extraTags: ['LoFi', 'Cinematic'],
        markTrending: true,
        nowIso: '2026-12-11T00:00:00.000Z',
        incrementUsageBy: 2,
        viewSamples: [250_000, null, 0],
      }
    );

    assert.equal(merged.usage_count, 4);
    // prevAvg(100_000) * prevCount(2) + validNew(250_000) / (2 + 1) = 150_000
    assert.equal(merged.avg_reel_views, 150_000);
    assert.deepEqual(merged.search_tags, ['lofi', 'cinematic']);
    assert.equal(merged.r2_audio_url, 'https://pub-example.r2.dev/audio/111222.m4a');
    assert.equal(merged.audio_stream_url, 'https://scontent.cdninstagram.com/new.m4a');
    assert.equal(merged.last_refreshed_at, '2026-12-11T00:00:00.000Z');
    assert.equal(merged.sample_reel_shortcode, 'FIRST_CODE');
    assert.equal(merged.is_trending, true);
  });

  it('parses Instagram Audio & Reel URLs and sanitizes download filenames', () => {
    assert.deepEqual(
      parseInstagramAudioOrReelInput('https://www.instagram.com/reels/audio/781234901234/'),
      { kind: 'audio', audioId: '781234901234' }
    );
    assert.deepEqual(
      parseInstagramAudioOrReelInput('https://www.instagram.com/reel/AbCd1234_x/'),
      {
        kind: 'reel',
        shortcode: 'AbCd1234_x',
        canonicalUrl: 'https://www.instagram.com/reel/AbCd1234_x/',
      }
    );
    const fname = sanitizeAudioDownloadFilename('../bad\r\n"artist"', 'Track/Title:One?');
    assert.ok(!fname.asciiFilename.includes('\r'));
    assert.ok(!fname.asciiFilename.includes('/'));
    assert.ok(fname.asciiFilename.endsWith('.m4a'));
  });
});

describe('Passive audio harvesting & Audio Library endpoints', () => {
  it('passively harvests audio tracks in syncCreatorChannel without breaking Reels missing clips_metadata', async () => {
    clearReelsServiceCachesForTests();
    const { supabase, tracks, reels } = createAudioLibraryMockSupabase();

    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              shortcode: 'HAS_AUDIO_1',
              play_count: 95_000,
              like_count: 4200,
              comment_count: 140,
              video_url: 'https://scontent.cdninstagram.com/v1.mp4',
              display_url: 'https://scontent.cdninstagram.com/t1.jpg',
              clips_metadata: {
                music_info: {
                  music_asset_info: {
                    audio_asset_id: '555001',
                    title: 'Studio Glow',
                    display_artist: 'Vesper',
                    duration_in_ms: 18000,
                    fast_start_progressive_download_url: 'https://scontent.cdninstagram.com/a1.m4a',
                  },
                },
              },
            },
            {
              shortcode: 'NO_CLIPS_META_2',
              play_count: 72_000,
              like_count: 2100,
              comment_count: 60,
              video_url: 'https://scontent.cdninstagram.com/v2.mp4',
              display_url: 'https://scontent.cdninstagram.com/t2.jpg',
              clips_metadata: null,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const result = await syncCreatorChannel(
      { handle: 'revenco', force: true },
      {
        supabase,
        env: { SCRAPECREATORS_API_KEY: 'test-sc-key' },
        fetchImpl,
        mirrorImage: async () => null,
      }
    );

    assert.equal(result.reels.length, 2);
    assert.equal(reels.get('HAS_AUDIO_1')?.audio_id, '555001');
    assert.equal(reels.get('NO_CLIPS_META_2')?.audio_id ?? null, null);
    assert.equal(tracks.size, 1);
    assert.equal(tracks.get('555001')?.title, 'Studio Glow');
    assert.deepEqual(tracks.get('555001')?.search_tags, ['@revenco']);
  });

  it('passively harvests audio tracks inside runUniversalReelSearch (0 extra credits)', async () => {
    clearReelsServiceCachesForTests();
    const { supabase, tracks } = createAudioLibraryMockSupabase();

    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          posts: [
            {
              shortcode: 'SEARCH_AUDIO_1',
              play_count: 180_000,
              like_count: 9000,
              comment_count: 210,
              is_video: true,
              video_url: 'https://scontent.cdninstagram.com/v3.mp4',
              owner: { username: 'creator_one', follower_count: 50_000 },
              clips_metadata: {
                original_sound_info: {
                  audio_id: '777888',
                  original_audio_title: 'Cinematic Whoosh',
                  progressive_download_url: 'https://scontent.cdninstagram.com/orig2.m4a',
                  ig_artist: { username: 'creator_one' },
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const searchRes = await runUniversalReelSearch(
      { userId: 'user-1', query: 'sound design', live: true },
      {
        supabase,
        env: { SCRAPECREATORS_API_KEY: 'test-sc-key' },
        fetchImpl,
        mirrorImage: async () => null,
      }
    );

    assert.equal(searchRes.reels.length, 1);
    assert.ok(tracks.has('777888'));
    assert.ok(tracks.get('777888')?.search_tags.includes('sound design'));
  });

  it('pullAudioLibrary supports trending with graceful 503 handling and cache-first search <= 2 calls', async () => {
    const preCached: GlobalAudioTrackRow[] = Array.from({ length: 6 }, (_, i) =>
      makeMockAudioTrack({
        audio_id: `cached_${i}`,
        title: `Jazz Loop ${i}`,
        search_tags: ['jazz'],
        usage_count: 10 - i,
      })
    );
    const { supabase, tracks } = createAudioLibraryMockSupabase({ tracks: preCached });

    const calledUrls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.includes('/v1/instagram/reels/trending')) {
        return new Response(JSON.stringify({ message: 'No play counts' }), { status: 503 });
      }
      if (url.includes('/v1/instagram/search/popular')) {
        return new Response(
          JSON.stringify({
            posts: [
              {
                shortcode: 'SYN1',
                play_count: 85_000,
                is_video: true,
                video_url: 'https://scontent.cdninstagram.com/syn1.mp4',
                owner: { username: 'synth_guy' },
                clips_metadata: {
                  music_info: {
                    music_asset_info: {
                      audio_asset_id: 'syn_track_1',
                      title: 'Neon Synth',
                      display_artist: 'Arcade',
                      fast_start_progressive_download_url: 'https://scontent.cdninstagram.com/syn1.m4a',
                    },
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/v2/instagram/reels/search')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                shortcode: 'SYN2',
                play_count: 65_000,
                video_url: 'https://scontent.cdninstagram.com/syn2.mp4',
                clips_metadata: {
                  music_info: {
                    music_asset_info: {
                      audio_asset_id: 'syn_track_2',
                      title: 'Analog Pulse',
                      display_artist: 'Tape',
                      progressive_download_url: 'https://scontent.cdninstagram.com/syn2.m4a',
                    },
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }) as typeof fetch;

    // 1) Cache-first hit (>= 6 tracks -> 0 API calls)
    const cacheHit = await pullAudioLibrary(
      { userId: 'u1', query: 'jazz', mode: 'search' },
      { supabase, env: { SCRAPECREATORS_API_KEY: 'sc-key' }, fetchImpl, retryDelayMs: 0 }
    );
    assert.equal(cacheHit.fromCache, true);
    assert.equal(cacheHit.creditsUsed, 0);
    assert.equal(cacheHit.tracks.length, 6);
    assert.equal(calledUrls.length, 0);

    // 2) Live search fallback (<= 2 calls, always cache_max_age=7d)
    const liveSearch = await pullAudioLibrary(
      { userId: 'u1', query: 'synthwave', mode: 'search' },
      {
        supabase,
        env: { SCRAPECREATORS_API_KEY: 'sc-key' },
        fetchImpl,
        mirrorImage: async () => null,
        retryDelayMs: 0,
      }
    );
    assert.equal(liveSearch.fromCache, false);
    assert.equal(liveSearch.creditsUsed, 2);
    assert.ok(calledUrls.every((u) => u.includes('cache_max_age=7d')));
    assert.ok(tracks.has('syn_track_1'));
    assert.ok(tracks.has('syn_track_2'));

    // 3) Trending 503 graceful handling (does not throw)
    const trendingRes = await pullAudioLibrary(
      { userId: 'u1', mode: 'trending' },
      { supabase, env: { SCRAPECREATORS_API_KEY: 'sc-key' }, fetchImpl, retryDelayMs: 0 }
    );
    assert.equal(trendingRes.creditsUsed, 0);
    assert.ok(trendingRes.warning);
  });

  it('queryAudioLibrary, toggleUserSavedAudio, getAudioTrackReels, and resolveAudioStreamSource work end-to-end', async () => {
    const initialTracks = [
      makeMockAudioTrack({
        audio_id: 'tr_r2',
        title: 'R2 Track',
        artist: 'Creator A',
        r2_audio_url: 'https://pub-example.r2.dev/audio/tr_r2.m4a',
        usage_count: 15,
        is_trending: true,
      }),
      makeMockAudioTrack({
        audio_id: 'tr_exp',
        title: 'Expired Track',
        artist: 'Creator B',
        audio_stream_url: null,
        r2_audio_url: null,
        sample_reel_shortcode: 'EXP_REEL_1',
        usage_count: 3,
      }),
    ];

    const { supabase, tracks } = createAudioLibraryMockSupabase({ tracks: initialTracks });

    // Save toggle
    const save1 = await toggleUserSavedAudio({ userId: 'u1', audioId: 'tr_r2' }, { supabase });
    assert.equal(save1.saved, true);

    const savedQuery = await queryAudioLibrary(
      { userId: 'u1', sort: 'saved', q: 'creator a' },
      { supabase }
    );
    assert.equal(savedQuery.tracks.length, 1);
    assert.equal(savedQuery.tracks[0].is_saved, true);

    const save2 = await toggleUserSavedAudio({ userId: 'u1', audioId: 'tr_r2' }, { supabase });
    assert.equal(save2.saved, false);

    // Self-healing stream resolution: R2 first, then 1-time refresh via sample_reel_shortcode
    const r2Source = await resolveAudioStreamSource('tr_r2', {}, { supabase });
    assert.ok(r2Source);
    assert.equal(r2Source.mode, 'r2');

    let refreshHits = 0;
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/v1/instagram/post')) {
        refreshHits += 1;
        return new Response(
          JSON.stringify({
            shortcode: 'EXP_REEL_1',
            clips_metadata: {
              music_info: {
                music_asset_info: {
                  audio_asset_id: 'tr_exp',
                  title: 'Expired Track',
                  display_artist: 'Creator B',
                  fast_start_progressive_download_url: 'https://scontent.cdninstagram.com/refreshed.m4a',
                },
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/v1/instagram/audio/reels')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                shortcode: 'AUD_REEL_1',
                play_count: 90_000,
                video_url: 'https://scontent.cdninstagram.com/v_aud.mp4',
                clips_metadata: {
                  music_info: {
                    music_asset_info: {
                      audio_asset_id: 'tr_exp',
                      title: 'Expired Track',
                      display_artist: 'Creator B',
                      fast_start_progressive_download_url: 'https://scontent.cdninstagram.com/refreshed.m4a',
                    },
                  },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const healed = await resolveAudioStreamSource(
      'tr_exp',
      { forceRefresh: true },
      { supabase, env: { SCRAPECREATORS_API_KEY: 'sc-key' }, fetchImpl }
    );
    assert.ok(healed);
    assert.equal(refreshHits, 1);
    assert.equal(healed.refreshed, true);
    assert.equal(healed.streamUrl, 'https://scontent.cdninstagram.com/refreshed.m4a');
    assert.equal(
      tracks.get('tr_exp')?.audio_stream_url,
      'https://scontent.cdninstagram.com/refreshed.m4a'
    );

    // getAudioTrackReels fetches live when < 4 cached reels exist
    const reelsResult = await getAudioTrackReels(
      { userId: 'u1', audioId: 'tr_exp' },
      {
        supabase,
        env: { SCRAPECREATORS_API_KEY: 'sc-key' },
        fetchImpl,
        mirrorImage: async () => null,
      }
    );
    assert.equal(reelsResult.fromCache, false);
    assert.equal(reelsResult.creditsUsed, 1);
    assert.equal(reelsResult.reels.length, 1);
    assert.equal(reelsResult.reels[0].shortcode, 'AUD_REEL_1');
  });

  it('queryAudioLibrary ranks Trending, Most Used, Newest, and For Your DNA accurately using metrics and linked Reel metadata', async () => {
    const nowMs = Date.parse('2026-12-11T12:00:00.000Z');
    const initialTracks: GlobalAudioTrackRow[] = [
      makeMockAudioTrack({
        audio_id: 'tr_low_orig',
        title: 'Original audio',
        artist: '@low_user',
        is_original: true,
        is_trending: true,
        usage_count: 24,
        avg_reel_views: 1_800,
        created_at: '2026-12-09T00:00:00.000Z',
        last_refreshed_at: '2026-12-11T10:00:00.000Z',
      }),
      makeMockAudioTrack({
        audio_id: 'tr_viral_general',
        title: 'Neon City Drive',
        artist: 'Pulse',
        is_original: false,
        is_trending: false,
        usage_count: 4,
        avg_reel_views: 210_000,
        created_at: '2026-12-08T00:00:00.000Z',
        last_refreshed_at: '2026-12-08T00:00:00.000Z',
      }),
      makeMockAudioTrack({
        audio_id: 'tr_cinema_dna',
        title: 'Velvet Horizon',
        artist: 'Aether',
        is_original: false,
        is_trending: false,
        usage_count: 6,
        avg_reel_views: 68_000,
        search_tags: ['storytelling'],
        created_at: '2026-12-11T09:00:00.000Z',
        last_refreshed_at: '2026-12-11T09:00:00.000Z',
      }),
    ];

    const linkedReels: GlobalReelRow[] = [
      {
        shortcode: 'FILM_R1',
        permalink: 'https://www.instagram.com/reel/FILM_R1/',
        creator_handle: 'director_alex',
        title: 'Cinematic filmmaking color grading breakdown',
        caption: 'How I shoot moody b-roll sequences for storytelling reels',
        thumb_r2_url: null,
        video_r2_url: null,
        video_cached: false,
        views: 110_000,
        likes: 6_200,
        comments: 140,
        engagement_rate: 5.76,
        outlier_score: 4.2,
        outlier_basis: 'niche',
        source_type: 'niche_trend',
        posted_at: '2026-12-10T00:00:00.000Z',
        last_stats_refresh_at: '2026-12-10T00:00:00.000Z',
        search_tags: ['filmmaking', 'cinematic'],
        audio_id: 'tr_cinema_dna',
      },
    ];

    const { supabase } = createAudioLibraryMockSupabase({
      tracks: initialTracks,
      reels: linkedReels,
    });

    // 1) Trending: high-view viral tracks beat low-view Original audio (even with 24 uses + is_trending)
    const trendingRes = await queryAudioLibrary(
      { userId: 'u1', sort: 'trending' },
      { supabase, nowMs: () => nowMs }
    );
    assert.deepEqual(
      trendingRes.tracks.map((t) => t.audio_id),
      ['tr_viral_general', 'tr_cinema_dna', 'tr_low_orig']
    );

    // 2) Most Used: strict usage_count DESC
    const mostUsedRes = await queryAudioLibrary(
      { userId: 'u1', sort: 'most_used' },
      { supabase, nowMs: () => nowMs }
    );
    assert.deepEqual(
      mostUsedRes.tracks.map((t) => t.audio_id),
      ['tr_low_orig', 'tr_cinema_dna', 'tr_viral_general']
    );

    // 3) Newest: strict created_at DESC (ignores newer last_refreshed_at on tr_low_orig)
    const newestRes = await queryAudioLibrary(
      { userId: 'u1', sort: 'newest' },
      { supabase, nowMs: () => nowMs }
    );
    assert.deepEqual(
      newestRes.tracks.map((t) => t.audio_id),
      ['tr_cinema_dna', 'tr_low_orig', 'tr_viral_general']
    );

    // 4) For Your DNA: ranks DNA-matched track first with dna_match=true and leaves non-matches without fake badges
    const dnaRes = await queryAudioLibrary(
      {
        userId: 'u1',
        sort: 'for_your_dna',
        dnaContext: {
          niche: 'Filmmaking',
          tone: 'Cinematic moody storytelling',
          pillars: ['Color Grading', 'B-Roll'],
        },
      },
      { supabase, nowMs: () => nowMs }
    );
    assert.equal(dnaRes.sort, 'for_your_dna');
    assert.equal(dnaRes.tracks[0].audio_id, 'tr_cinema_dna');
    assert.equal(dnaRes.tracks[0].dna_match, true);
    assert.ok((dnaRes.tracks[0].dna_match_reasons?.length ?? 0) >= 1);
    assert.equal(dnaRes.tracks[1].audio_id, 'tr_viral_general');
    assert.equal(dnaRes.tracks[1].dna_match, false);
  });
});

