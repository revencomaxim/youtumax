import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyVoiceDnaWordsPatch,
  buildInstagramStorySequenceRules,
  buildLocalVoiceDnaFallbackFromText,
  buildLocalVoiceDnaPreviewFallback,
  buildVoiceDnaCacheSignature,
  buildVoiceDnaMultimodalAnalysisPrompt,
  buildVoiceDnaPrompt,
  clampVoiceDnaWpm,
  decodeVoiceDnaHeader,
  DEFAULT_BANNED_WORDS,
  detectInstagramStoryRequest,
  encodeVoiceDnaHeader,
  mergeOnboardingAvoidedWordsIntoVoiceDna,
  sanitizeVoiceDnaProfile,
  seedDefaultBannedWordsWithExtras,
  type VoiceDnaProfile,
} from './voiceDnaUtils.ts';
import { calibrateScriptTimelineTimestamps } from './scriptUtils.ts';

describe('voiceDnaUtils — Speaking Test Voice DNA, prompt injection & Instagram Stories', () => {
  const sampleProfile: VoiceDnaProfile = {
    enabled: true,
    measuredWpm: 132,
    pacingAndRhythm: 'Short 7–11 word sentences with brief dry pauses before the punchline.',
    toneAndEnergy: 'Calm, dry, blunt, conversational.',
    signaturePhrases: ['honestly', 'here is the thing', 'look'],
    wordsToAvoid: seedDefaultBannedWordsWithExtras(['super excited', 'crushing it']),
    cadenceSnippets: ['Honestly, I just stopped overthinking it.', 'Look, it takes five minutes.'],
    summaryRules: [
      'Keep sentences under 12 words.',
      'Skip intros and jump straight into the point.',
      'Never use emojis or exclamation marks.',
    ],
    sampleCount: 2,
    analyzedAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
  };

  it('clamps measuredWpm strictly between 110 and 190 WPM', () => {
    assert.equal(clampVoiceDnaWpm(85), 110);
    assert.equal(clampVoiceDnaWpm(110), 110);
    assert.equal(clampVoiceDnaWpm(148.6), 149);
    assert.equal(clampVoiceDnaWpm(245), 190);
    assert.equal(clampVoiceDnaWpm(undefined, 152), 152);
  });

  it('seeds DEFAULT_BANNED_WORDS only for uncustomized undefined/null profiles and preserves deletions verbatim once bannedWordsCustomized is true', () => {
    // 1. Fresh unseeded profile (wordsToAvoid undefined) gets DEFAULT_BANNED_WORDS
    const { wordsToAvoid: _omit, ...withoutWords } = sampleProfile;
    const seeded = sanitizeVoiceDnaProfile(withoutWords);
    assert.ok(seeded);
    for (const banned of DEFAULT_BANNED_WORDS) {
      assert.ok(
        seeded.wordsToAvoid.some((w) => w.toLowerCase() === banned.toLowerCase()),
        `Expected default ban word "${banned}" to be seeded initially`
      );
    }

    // 2. Deleting a default word marks bannedWordsCustomized: true and does NOT re-merge defaults
    const partial = applyVoiceDnaWordsPatch(
      seeded,
      seeded.wordsToAvoid.filter((w) => w.toLowerCase() !== 'unlock' && w.toLowerCase() !== 'elevate')
    );
    assert.equal(partial.bannedWordsCustomized, true);
    const rehydratedPartial = sanitizeVoiceDnaProfile(partial);
    assert.ok(rehydratedPartial);
    assert.equal(rehydratedPartial.bannedWordsCustomized, true);
    assert.equal(rehydratedPartial.wordsToAvoid.includes('unlock'), false);
    assert.equal(rehydratedPartial.wordsToAvoid.includes('elevate'), false);

    // 3. Deleting ALL banned words down to [] persists across sanitize & header round-trip
    const cleared = applyVoiceDnaWordsPatch(rehydratedPartial, []);
    const rehydratedEmpty = sanitizeVoiceDnaProfile(JSON.parse(JSON.stringify(cleared)));
    assert.ok(rehydratedEmpty);
    assert.equal(rehydratedEmpty.bannedWordsCustomized, true);
    assert.deepEqual(rehydratedEmpty.wordsToAvoid, []);

    const decodedEmpty = decodeVoiceDnaHeader(encodeVoiceDnaHeader(rehydratedEmpty));
    assert.ok(decodedEmpty);
    assert.equal(decodedEmpty.bannedWordsCustomized, true);
    assert.deepEqual(decodedEmpty.wordsToAvoid, []);

    // 4. Resetting defaults restores DEFAULT_BANNED_WORDS cleanly while remaining deletable
    const restored = applyVoiceDnaWordsPatch(rehydratedEmpty, [], { resetToDefaults: true });
    assert.equal(restored.wordsToAvoid.length, DEFAULT_BANNED_WORDS.length);
    assert.equal(restored.bannedWordsCustomized, true);
  });

  it('buildVoiceDnaPrompt returns empty string when disabled or absent, and emits full style rules when enabled', () => {
    assert.equal(buildVoiceDnaPrompt(null), '');
    assert.equal(buildVoiceDnaPrompt({ ...sampleProfile, enabled: false }), '');

    const prompt = buildVoiceDnaPrompt(sampleProfile);
    assert.match(prompt, /132 WPM/);
    assert.match(prompt, /Calm, dry, blunt, conversational/);
    assert.match(prompt, /unlock/);
    assert.match(prompt, /game-changer/);
    assert.match(prompt, /NEVER REUSE THE SUBJECT/i);
    assert.match(prompt, /Never use emojis or exclamation marks/);

    const emptyBannedPrompt = buildVoiceDnaPrompt({
      ...sampleProfile,
      wordsToAvoid: [],
      bannedWordsCustomized: true,
    });
    assert.equal(emptyBannedPrompt.includes('STRICTLY BANNED WORDS'), false);
  });

  it('multimodal analysis prompt strictly instructs Gemini to ignore factual topics & daily events', () => {
    const prompt = buildVoiceDnaMultimodalAnalysisPrompt([
      { stepLabel: 'Step 1', promptText: 'What did you do today?', durationSec: 42 },
    ]);
    assert.match(prompt, /ZERO-TOPIC-LEAKAGE/i);
    assert.match(prompt, /IGNORE the factual content/i);
    assert.match(prompt, /NEVER mention what the person did today/i);
    assert.match(prompt, /110 and 190 WPM/);
  });

  it('round-trips Voice DNA cleanly through compact HTTP header encoding', () => {
    const encoded = encodeVoiceDnaHeader(sampleProfile);
    assert.ok(encoded.length > 20);
    const decoded = decodeVoiceDnaHeader(encoded);
    assert.ok(decoded);
    assert.equal(decoded.measuredWpm, 132);
    assert.equal(decoded.enabled, true);
    assert.equal(decoded.toneAndEnergy, sampleProfile.toneAndEnergy);
    assert.ok(decoded.summaryRules.includes('Never use emojis or exclamation marks.'));
    // Disabled profile encodes to empty string
    assert.equal(encodeVoiceDnaHeader({ ...sampleProfile, enabled: false }), '');
  });

  it('cache signature changes when toggling enabled state or editing WPM/rules', () => {
    const sigOn = buildVoiceDnaCacheSignature(sampleProfile);
    const sigOff = buildVoiceDnaCacheSignature({ ...sampleProfile, enabled: false });
    const sigFast = buildVoiceDnaCacheSignature({ ...sampleProfile, measuredWpm: 175 });
    const sigNoBanned = buildVoiceDnaCacheSignature({
      ...sampleProfile,
      wordsToAvoid: [],
      bannedWordsCustomized: true,
    });
    assert.notEqual(sigOn, sigOff);
    assert.notEqual(sigOn, sigFast);
    assert.notEqual(sigOn, sigNoBanned);
  });

  it('detectInstagramStoryRequest catches real Story requests while ignoring storytelling Reel requests', () => {
    assert.equal(
      detectInstagramStoryRequest('give me sone story ideas based on this script @Script: Analog Film Halation'),
      true
    );
    assert.equal(detectInstagramStoryRequest('Give me 3 IG stories for today'), true);
    assert.equal(detectInstagramStoryRequest('Turn this into an Instagram story sequence'), true);
    assert.equal(detectInstagramStoryRequest('Write a storytelling Reel about lighting'), false);
    assert.equal(detectInstagramStoryRequest('Audit my currently open script'), false);
  });

  it('buildInstagramStorySequenceRules enforces raw 3-to-5-frame human Stories and rejects mini-scripts', () => {
    const rules = buildInstagramStorySequenceRules(sampleProfile);
    assert.match(rules, /3-to-5-frame/i);
    assert.match(rules, /Raw BTS photo/i);
    assert.match(rules, /NEVER pitch Reel concepts/i);
    assert.match(rules, /132 WPM/);
  });

  it('local text fallback extracts speaking style without leaking daily test events into summaryRules', () => {
    const fallback = buildLocalVoiceDnaFallbackFromText(
      'Honestly I woke up late, made scrambled eggs, walked my dog Rex around the park, and answered three emails. The thing is, I just like keeping mornings quiet.',
      32
    );
    assert.ok(fallback.measuredWpm >= 110 && fallback.measuredWpm <= 190);
    const rulesJoined = fallback.summaryRules.join(' ').toLowerCase();
    assert.equal(rulesJoined.includes('scrambled eggs'), false);
    assert.equal(rulesJoined.includes('rex'), false);
    assert.equal(rulesJoined.includes('park'), false);
  });

  it('calibrateScriptTimelineTimestamps honors creator Voice DNA measuredWpm (110–190 WPM)', () => {
    const beats = [
      {
        id: 'b1',
        timeSegment: '0:00 – 0:04',
        section: 'Visual Hook',
        spokenScript: 'Stop guessing your exposure settings every time you walk into a new room.',
      },
      {
        id: 'b2',
        timeSegment: '0:04 – 0:12',
        section: 'Step 1',
        spokenScript:
          'Lock your shutter speed to double your frame rate first, then expose for the brightest skin highlight in the frame so shadows stay clean.',
      },
    ];
    const slowCal = calibrateScriptTimelineTimestamps(beats, 115);
    const fastCal = calibrateScriptTimelineTimestamps(beats, 185);
    assert.ok(
      slowCal.totalAllocatedSeconds > fastCal.totalAllocatedSeconds,
      `Expected 115 WPM (${slowCal.totalAllocatedSeconds}s) > 185 WPM (${fastCal.totalAllocatedSeconds}s)`
    );
  });

  it('buildLocalVoiceDnaPreviewFallback produces 3–5 realistic raw Story frames with zero banned AI-slop words', () => {
    const preview = buildLocalVoiceDnaPreviewFallback(sampleProfile, 'scrapping a rough first edit');
    assert.ok(preview.storySequence.length >= 3 && preview.storySequence.length <= 5);
    assert.ok(preview.copilotReply.includes('132 WPM'));
    const combined = [
      preview.storyTitle,
      preview.copilotReply,
      ...preview.storySequence.map((f) => `${f.frameType} ${f.onScreenOrSpoken} ${f.optionalSticker || ''}`),
    ]
      .join(' ')
      .toLowerCase();
    for (const banned of ['unlock', 'elevate', 'game-changer', 'dive in', 'level up']) {
      assert.equal(combined.includes(banned), false, `Preview should never include "${banned}"`);
    }
  });

  it('mergeOnboardingAvoidedWordsIntoVoiceDna appends cleanly without re-adding defaults when bannedWordsCustomized is true', () => {
    // 1. User previously deleted all default banned words (bannedWordsCustomized: true)
    const customizedEmpty = applyVoiceDnaWordsPatch(sampleProfile, []);
    assert.deepEqual(customizedEmpty.wordsToAvoid, []);
    assert.equal(customizedEmpty.bannedWordsCustomized, true);

    const afterOnboarding = mergeOnboardingAvoidedWordsIntoVoiceDna(customizedEmpty, [
      'hustle culture',
      'guru language',
    ]);
    assert.ok(afterOnboarding);
    assert.equal(afterOnboarding.bannedWordsCustomized, true);
    assert.deepEqual(afterOnboarding.wordsToAvoid, ['hustle culture', 'guru language']);
    assert.equal(afterOnboarding.wordsToAvoid.includes('unlock'), false);

    // 2. Empty avoided words list is a strict no-op
    assert.equal(mergeOnboardingAvoidedWordsIntoVoiceDna(customizedEmpty, []), customizedEmpty);
    assert.equal(mergeOnboardingAvoidedWordsIntoVoiceDna(null, []), null);

    // 3. Brand-new user with null VoiceDna receives editable starter profile with their avoided terms included
    const seededFresh = mergeOnboardingAvoidedWordsIntoVoiceDna(null, ['clickbait hooks'], {
      toneAndEnergy: 'Calm Authority',
      uniquePerspective: 'Zero-hype breakdowns.',
    });
    assert.ok(seededFresh);
    assert.equal(seededFresh.wordsToAvoid.includes('clickbait hooks'), true);
    assert.equal(seededFresh.bannedWordsCustomized, false);
    assert.equal(seededFresh.toneAndEnergy, 'Calm Authority');
  });
});
