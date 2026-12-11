import {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  User,
} from 'firebase/auth';
import { auth } from './firebase';
import { hasRequiredScope } from '../utils/scriptUtils';
import {
  GoogleAuthFlowError,
  GoogleSignInOutcome,
  PENDING_REDIRECT_STORAGE_KEY,
  PendingGoogleRedirectState,
  buildStandaloneGoogleSignInUrl,
  createGoogleFlowError,
  executeGoogleSignInWithFallback,
  formatFirebaseAuthErrorMessage,
  isRunningInsideIframe,
  parsePendingRedirect,
  readPendingUrlGoogleSignInAction,
  serializePendingRedirect,
  stripGoogleSignInQueryParam,
} from './googleAuthUtils';

export {
  GoogleAuthFlowError,
  buildStandaloneGoogleSignInUrl,
  isRunningInsideIframe,
  readPendingUrlGoogleSignInAction,
  stripGoogleSignInQueryParam,
};
export type { GoogleSignInOutcome };

export const SCOPES = ['https://www.googleapis.com/auth/documents'];

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let redirectResultConsumed = false;

function savePendingRedirectState(state: PendingGoogleRedirectState): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(PENDING_REDIRECT_STORAGE_KEY, serializePendingRedirect(state));
    }
  } catch {
    // Ignore storage access errors (e.g. strict Safari Private Browsing)
  }
}

function readPendingRedirectState(): PendingGoogleRedirectState | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    return parsePendingRedirect(window.sessionStorage.getItem(PENDING_REDIRECT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function clearPendingRedirectState(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(PENDING_REDIRECT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

function createGoogleProvider(options?: {
  includeDocsScope?: boolean;
  forceConsent?: boolean;
}): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  if (options?.includeDocsScope) {
    for (const scope of SCOPES) {
      provider.addScope(scope);
    }
  }
  const params: Record<string, string> = {
    include_granted_scopes: 'true',
  };
  if (options?.forceConsent) {
    params.prompt = 'consent select_account';
  }
  provider.setCustomParameters(params);
  return provider;
}

async function verifyDocsScope(accessToken: string): Promise<boolean> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) {
      return true;
    }
    const data = (await res.json()) as { scope?: string };
    if (typeof data.scope === 'string') {
      return SCOPES.every((required) => hasRequiredScope(data.scope, required));
    }
    return true;
  } catch {
    return true;
  }
}

export function formatFirebaseAuthError(
  error: unknown,
  context: 'google' | 'email' = 'email'
): string {
  return formatFirebaseAuthErrorMessage(error, context, {
    inIframe: isRunningInsideIframe(),
  });
}

async function finalizeGoogleCredentialResult(
  result: Awaited<ReturnType<typeof signInWithPopup>>,
  requireDocsScope: boolean
): Promise<{ user: User; accessToken: string | null }> {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken ?? null;

  if (requireDocsScope) {
    if (!token) {
      cachedAccessToken = null;
      throw new GoogleAuthFlowError(
        'Google sign-in completed, but no Google Docs access token was returned.',
        {
          code: 'auth/missing-docs-token',
          isPopupBlocked: false,
          isPopupClosedByUser: false,
          inIframe: isRunningInsideIframe(),
        }
      );
    }
    const hasScope = await verifyDocsScope(token);
    if (!hasScope) {
      cachedAccessToken = null;
      throw new GoogleAuthFlowError(
        'Google Docs permission was not granted during sign-in. Click "Authorize Google Docs Export" again and check the Google Docs permission box.',
        {
          code: 'auth/missing-docs-scope',
          isPopupBlocked: false,
          isPopupClosedByUser: false,
          inIframe: isRunningInsideIframe(),
        }
      );
    }
    cachedAccessToken = token;
  } else if (token) {
    // Opportunistically retain any granted token if present
    cachedAccessToken = cachedAccessToken ?? token;
  }

  return { user: result.user, accessToken: cachedAccessToken };
}

/**
 * Resolves any pending Firebase redirect sign-in result once on app boot,
 * and watches Firebase Auth persistence across reloads.
 */
export const initAuth = (
  onAuthState: (user: User | null, accessToken: string | null) => void,
  onAuthError?: (error: GoogleAuthFlowError) => void
) => {
  const pendingRedirect = readPendingRedirectState();
  let redirectSettled = redirectResultConsumed;

  const finishRedirectCheck = (async () => {
    if (redirectResultConsumed) return;
    redirectResultConsumed = true;
    try {
      await auth.authStateReady();
      const result = await getRedirectResult(auth, browserPopupRedirectResolver);
      if (result) {
        const requireDocs = pendingRedirect?.requireDocsScope ?? false;
        clearPendingRedirectState();
        const finalized = await finalizeGoogleCredentialResult(result, requireDocs);
        onAuthState(finalized.user, finalized.accessToken);
      } else {
        clearPendingRedirectState();
      }
    } catch (err) {
      clearPendingRedirectState();
      onAuthError?.(createGoogleFlowError(err, { inIframe: isRunningInsideIframe() }));
    } finally {
      redirectSettled = true;
    }
  })();

  const unsubscribe = onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      onAuthState(user, cachedAccessToken);
      return;
    }

    if (isSigningIn) return;

    if (!redirectSettled && pendingRedirect) {
      void finishRedirectCheck.finally(() => {
        if (!auth.currentUser && !isSigningIn) {
          cachedAccessToken = null;
          onAuthState(null, null);
        }
      });
      return;
    }

    cachedAccessToken = null;
    onAuthState(null, null);
  });

  return unsubscribe;
};

/**
 * Direct same-tab redirect sign-in (bypasses all browser popup blockers when running top-level).
 */
export const googleSignInWithRedirect = async (options?: {
  requireDocsScope?: boolean;
}): Promise<GoogleSignInOutcome<User>> => {
  const requireDocs = options?.requireDocsScope ?? false;
  const inIframe = isRunningInsideIframe();

  if (inIframe) {
    throw createGoogleFlowError(
      { code: 'auth/popup-blocked', message: 'Popup blocked inside embedded preview.' },
      { inIframe: true }
    );
  }

  try {
    isSigningIn = true;
    savePendingRedirectState({
      requireDocsScope: requireDocs,
      startedAt: Date.now(),
    });
    const provider = createGoogleProvider({
      includeDocsScope: requireDocs,
      forceConsent: requireDocs,
    });
    await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
    return { status: 'redirecting', user: null, accessToken: null };
  } catch (err) {
    clearPendingRedirectState();
    isSigningIn = false;
    throw createGoogleFlowError(err, { inIframe: false });
  }
};

/**
 * Explicit popup sign-in attempt (kept for compatibility; falls back to same-tab redirect if blocked top-level).
 */
export const googleSignInWithPopup = async (options?: {
  requireDocsScope?: boolean;
}): Promise<{ user: User; accessToken: string | null }> => {
  const requireDocs = options?.requireDocsScope ?? false;
  const inIframe = isRunningInsideIframe();
  try {
    isSigningIn = true;
    const provider = createGoogleProvider({
      includeDocsScope: requireDocs,
      forceConsent: requireDocs,
    });
    const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
    return await finalizeGoogleCredentialResult(result, requireDocs);
  } catch (err) {
    throw createGoogleFlowError(err, { inIframe });
  } finally {
    isSigningIn = false;
  }
};

/**
 * Primary Google Sign-In flow:
 * 1. Opens Firebase popup synchronously inside the user's click gesture.
 * 2. If a browser popup blocker rejects the popup (`auth/popup-blocked`) while running in a top-level tab,
 *    automatically falls back to `signInWithRedirect` in the same tab so the user never gets stuck.
 * 3. If running inside an embedded iframe where both popups are blocked and framing Google is disallowed,
 *    throws a structured `GoogleAuthFlowError` (`inIframe: true, isPopupBlocked: true`) so the UI renders
 *    a direct `<a target="_blank">` new-tab link that auto-triggers non-popup redirect sign-in.
 */
export const googleSignIn = async (options?: {
  requireDocsScope?: boolean;
}): Promise<GoogleSignInOutcome<User>> => {
  const requireDocs = options?.requireDocsScope ?? false;
  const inIframe = isRunningInsideIframe();

  const provider = createGoogleProvider({
    includeDocsScope: requireDocs,
    forceConsent: requireDocs,
  });

  isSigningIn = true;
  try {
    const outcome = await executeGoogleSignInWithFallback<User>({
      requireDocsScope: requireDocs,
      inIframe,
      signInPopup: async () => {
        const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
        return finalizeGoogleCredentialResult(result, requireDocs);
      },
      signInRedirect: async () => {
        await signInWithRedirect(auth, provider, browserPopupRedirectResolver);
      },
      savePendingRedirect: savePendingRedirectState,
      clearPendingRedirect: clearPendingRedirectState,
    });
    if (outcome.status === 'signed_in') {
      isSigningIn = false;
    }
    return outcome;
  } catch (err) {
    isSigningIn = false;
    throw createGoogleFlowError(err, { inIframe });
  }
};

/**
 * Registers a new creator account with email & password and sends an email verification link.
 */
export const registerWithEmail = async (
  displayName: string,
  email: string,
  password: string
): Promise<{ user: User; verificationSent: boolean }> => {
  try {
    isSigningIn = true;
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    const cleanName = displayName.trim();
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName });
    }
    let verificationSent = false;
    try {
      await sendEmailVerification(cred.user);
      verificationSent = true;
    } catch {
      // Verification email can be re-sent from the in-app verification notice
    }
    return { user: cred.user, verificationSent };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

/**
 * Signs in an existing creator account with email & password.
 */
export const signInWithEmail = async (email: string, password: string): Promise<User> => {
  try {
    isSigningIn = true;
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    return cred.user;
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

/**
 * Sends a password reset email to the given address.
 */
export const resetPassword = async (email: string): Promise<void> => {
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
};

/**
 * Resends the email verification link for the currently signed-in user.
 */
export const resendVerificationEmail = async (): Promise<void> => {
  if (!auth.currentUser) {
    throw new Error('Sign in first to resend the verification email.');
  }
  try {
    await sendEmailVerification(auth.currentUser);
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  }
};

/**
 * Reloads the signed-in user profile and forces a fresh ID token so Firestore picks up email_verified immediately.
 */
export const reloadCurrentUser = async (): Promise<User | null> => {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
};

export const getAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const getCurrentUser = (): User | null => {
  return auth.currentUser;
};

export const logout = async (): Promise<void> => {
  cachedAccessToken = null;
  clearPendingRedirectState();
  await auth.signOut();
};
