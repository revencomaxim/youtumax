import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GoogleAuthFlowError,
  PENDING_REDIRECT_TTL_MS,
  buildStandaloneGoogleSignInUrl,
  executeGoogleSignInWithFallback,
  formatFirebaseAuthErrorMessage,
  isPopupBlockedError,
  isPopupClosedByUserError,
  isRunningInsideIframe,
  parsePendingRedirect,
  readPendingUrlGoogleSignInAction,
  serializePendingRedirect,
  stripGoogleSignInQueryParam,
} from './googleAuthUtils';

test('classifies Firebase and GIS popup-blocked errors accurately', () => {
  assert.equal(isPopupBlockedError({ code: 'auth/popup-blocked', message: 'Blocked' }), true);
  assert.equal(isPopupBlockedError(new Error('popup_failed_to_open')), true);
  assert.equal(
    isPopupBlockedError(new Error('Your browser blocked the Google sign-in popup.')),
    true
  );
  assert.equal(isPopupBlockedError({ code: 'auth/popup-closed-by-user' }), false);
  assert.equal(isPopupClosedByUserError({ code: 'auth/popup-closed-by-user' }), true);
  assert.equal(isPopupClosedByUserError({ code: 'auth/cancelled-popup-request' }), true);
});

test('detects iframe context safely including cross-origin SecurityError', () => {
  const sameObj = {};
  assert.equal(isRunningInsideIframe({ self: sameObj, top: sameObj }), false);
  assert.equal(isRunningInsideIframe({ self: {}, top: {} }), true);
  const throwingWin = {
    self: {},
    get top() {
      throw new Error('SecurityError: Blocked a frame with origin');
    },
  };
  assert.equal(isRunningInsideIframe(throwingWin), true);
});

test('executeGoogleSignInWithFallback returns signed_in when popup succeeds', async () => {
  let redirectCalled = false;
  let savedCount = 0;

  const outcome = await executeGoogleSignInWithFallback({
    requireDocsScope: false,
    inIframe: false,
    signInPopup: async () => ({ user: { uid: 'u1' }, accessToken: null }),
    signInRedirect: async () => {
      redirectCalled = true;
    },
    savePendingRedirect: () => {
      savedCount += 1;
    },
    clearPendingRedirect: () => {},
  });

  assert.equal(outcome.status, 'signed_in');
  assert.deepEqual(outcome.user, { uid: 'u1' });
  assert.equal(redirectCalled, false);
  assert.equal(savedCount, 0);
});

test('executeGoogleSignInWithFallback automatically redirects top-level when popup is blocked', async () => {
  let savedState: unknown = null;
  let redirectCalled = false;
  let cleared = false;

  const outcome = await executeGoogleSignInWithFallback({
    requireDocsScope: true,
    inIframe: false,
    signInPopup: async () => {
      throw { code: 'auth/popup-blocked', message: 'Popup blocked by browser' };
    },
    signInRedirect: async () => {
      redirectCalled = true;
    },
    savePendingRedirect: (state) => {
      savedState = state;
    },
    clearPendingRedirect: () => {
      cleared = true;
    },
    nowMs: () => 1700000000000,
  });

  assert.equal(outcome.status, 'redirecting');
  assert.equal(redirectCalled, true);
  assert.equal(cleared, false);
  assert.deepEqual(savedState, { requireDocsScope: true, startedAt: 1700000000000 });
});

test('executeGoogleSignInWithFallback surfaces iframe new-tab error when blocked inside an iframe', async () => {
  let redirectCalled = false;

  await assert.rejects(
    async () =>
      executeGoogleSignInWithFallback({
        requireDocsScope: false,
        inIframe: true,
        signInPopup: async () => {
          throw { code: 'auth/popup-blocked', message: 'Popup blocked' };
        },
        signInRedirect: async () => {
          redirectCalled = true;
        },
        savePendingRedirect: () => {},
        clearPendingRedirect: () => {},
      }),
    (err: unknown) => {
      assert.ok(err instanceof GoogleAuthFlowError);
      assert.equal(err.isPopupBlocked, true);
      assert.equal(err.inIframe, true);
      assert.match(err.message, /new tab/i);
      return true;
    }
  );

  assert.equal(redirectCalled, false);
});

test('executeGoogleSignInWithFallback does not auto-redirect when user intentionally closed popup', async () => {
  let redirectCalled = false;

  await assert.rejects(
    async () =>
      executeGoogleSignInWithFallback({
        requireDocsScope: false,
        inIframe: false,
        signInPopup: async () => {
          throw { code: 'auth/popup-closed-by-user' };
        },
        signInRedirect: async () => {
          redirectCalled = true;
        },
        savePendingRedirect: () => {},
        clearPendingRedirect: () => {},
      }),
    (err: unknown) => {
      assert.ok(err instanceof GoogleAuthFlowError);
      assert.equal(err.isPopupClosedByUser, true);
      assert.equal(err.isPopupBlocked, false);
      return true;
    }
  );

  assert.equal(redirectCalled, false);
});

test('executeGoogleSignInWithFallback clears pending redirect if redirect initiation throws', async () => {
  let cleared = false;

  await assert.rejects(
    async () =>
      executeGoogleSignInWithFallback({
        requireDocsScope: false,
        inIframe: false,
        signInPopup: async () => {
          throw { code: 'auth/popup-blocked' };
        },
        signInRedirect: async () => {
          throw { code: 'auth/web-storage-unsupported', message: 'Storage disabled' };
        },
        savePendingRedirect: () => {},
        clearPendingRedirect: () => {
          cleared = true;
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof GoogleAuthFlowError);
      assert.match(err.message, /storage was blocked/i);
      return true;
    }
  );

  assert.equal(cleared, true);
});

test('standalone new-tab URL helpers build, parse, and strip query parameter cleanly', () => {
  const url = buildStandaloneGoogleSignInUrl('https://app.example.com/?tab=docs', true);
  assert.equal(url, 'https://app.example.com/?tab=docs&ytm_google_auth=docs');

  const parsedDocs = readPendingUrlGoogleSignInAction('?tab=docs&ytm_google_auth=docs');
  assert.deepEqual(parsedDocs, { requireDocsScope: true });

  const parsedSignIn = readPendingUrlGoogleSignInAction('?ytm_google_auth=signin');
  assert.deepEqual(parsedSignIn, { requireDocsScope: false });

  assert.equal(readPendingUrlGoogleSignInAction('?tab=docs'), null);
  assert.equal(stripGoogleSignInQueryParam(url), 'https://app.example.com/?tab=docs');
});

test('pending redirect storage serialization respects TTL', () => {
  const serialized = serializePendingRedirect({
    requireDocsScope: true,
    startedAt: 1_000_000,
  });
  assert.deepEqual(parsePendingRedirect(serialized, 1_005_000), {
    requireDocsScope: true,
    startedAt: 1_000_000,
  });
  assert.equal(parsePendingRedirect(serialized, 1_000_000 + PENDING_REDIRECT_TTL_MS + 1), null);
});

test('formatFirebaseAuthErrorMessage never points users at blocked popup dead-ends', () => {
  const topLevelMsg = formatFirebaseAuthErrorMessage(
    { code: 'auth/popup-blocked' },
    'google',
    { inIframe: false }
  );
  assert.match(topLevelMsg, /this tab/i);

  const iframeMsg = formatFirebaseAuthErrorMessage(
    { code: 'auth/popup-blocked' },
    'google',
    { inIframe: true }
  );
  assert.match(iframeMsg, /new tab/i);
});
