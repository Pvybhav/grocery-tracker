import { useCallback } from 'react';
import {
  GoogleOneTapSignIn,
  isCancelledResponse,
  isNoSavedCredentialFoundResponse,
  isSuccessResponse,
} from 'react-native-nitro-google-signin';
import type {
  GoogleSignInHookResult,
  GoogleSignInOptions,
} from './googleSignIn.types';

let configuredWebClientId: string | undefined;

export function useGoogleSignIn({
  webClientId,
  onSignIn,
}: GoogleSignInOptions): GoogleSignInHookResult {
  const signInWithGoogle = useCallback(async () => {
    if (!webClientId) {
      throw new Error('Google Web OAuth client ID is not configured');
    }

    if (configuredWebClientId !== webClientId) {
      GoogleOneTapSignIn.configure({ webClientId });
      configuredWebClientId = webClientId;
    }

    await GoogleOneTapSignIn.checkPlayServices();

    let response = await GoogleOneTapSignIn.signIn();
    if (isNoSavedCredentialFoundResponse(response)) {
      response = await GoogleOneTapSignIn.createAccount();
    }
    if (isNoSavedCredentialFoundResponse(response)) {
      response = await GoogleOneTapSignIn.presentExplicitSignIn();
    }

    if (isCancelledResponse(response)) return;
    if (!isSuccessResponse(response)) {
      throw new Error('Google sign-in did not return a result');
    }
    if (!response.data.idToken) {
      throw new Error('Google did not return an ID token');
    }

    await onSignIn(response.data.idToken);
  }, [onSignIn, webClientId]);

  return {
    isReady: Boolean(webClientId),
    signInWithGoogle,
  };
}
