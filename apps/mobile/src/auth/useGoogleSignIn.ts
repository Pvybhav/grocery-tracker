import { useCallback } from 'react';
import * as Google from 'expo-auth-session/providers/google';
import type {
  GoogleSignInHookResult,
  GoogleSignInOptions,
} from './googleSignIn.types';

export function useGoogleSignIn({
  webClientId,
  iosClientId,
  androidClientId,
  onSignIn,
}: GoogleSignInOptions): GoogleSignInHookResult {
  const [googleRequest, , promptGoogle] = Google.useIdTokenAuthRequest({
    webClientId,
    iosClientId,
    androidClientId,
  });

  const signInWithGoogle = useCallback(async () => {
    if (!googleRequest) {
      throw new Error('Google sign-in request is not ready');
    }

    const result = await promptGoogle();
    if (result.type === 'error') {
      throw result.error ?? new Error('Google sign-in failed');
    }
    if (result.type !== 'success') return;

    const idToken = result.params.id_token;
    if (!idToken) throw new Error('Google did not return an ID token');
    await onSignIn(idToken);
  }, [googleRequest, onSignIn, promptGoogle]);

  return {
    isReady: Boolean(googleRequest),
    signInWithGoogle,
  };
}
