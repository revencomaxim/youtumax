import test from 'node:test';
import assert from 'node:assert/strict';
import { getWorkspaceScrollStageClassName } from './workspaceNavigation';

test('getWorkspaceScrollStageClassName applies proximity snap classes ONLY on Discover -> VideoRadar', () => {
  const radarClass = getWorkspaceScrollStageClassName({
    fullViewportContent: false,
    activeSection: 'discover',
    discoverSubTab: 'videoradar',
  });
  assert.match(radarClass, /\boverflow-y-auto\b/);
  assert.match(radarClass, /\btouch-pan-y\b/);
  assert.match(radarClass, /\bsnap-y\b/);
  assert.match(radarClass, /\bsnap-proximity\b/);
  assert.match(radarClass, /\bmd:snap-none\b/);
  assert.match(radarClass, /\bscroll-pt-3\b/);
  assert.doesNotMatch(radarClass, /\bsnap-mandatory\b/);

  for (const [activeSection, discoverSubTab] of [
    ['discover', 'sounds'],
    ['discover', 'tracked'],
    ['vault', 'videoradar'],
    ['studio', 'videoradar'],
    ['pipeline', 'videoradar'],
    ['dna', 'videoradar'],
  ] as const) {
    const otherClass = getWorkspaceScrollStageClassName({
      fullViewportContent: false,
      activeSection,
      discoverSubTab,
    });
    assert.match(otherClass, /\boverflow-y-auto\b/);
    assert.doesNotMatch(otherClass, /\bsnap-y\b/);
    assert.doesNotMatch(otherClass, /\bsnap-proximity\b/);
    assert.doesNotMatch(otherClass, /\bsnap-mandatory\b/);
  }
});
