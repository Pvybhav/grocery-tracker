export type GoogleSignInOptions = {
  webClientId?: string;
  iosClientId?: string;
  androidClientId?: string;
  onSignIn(idToken: string): Promise<void>;
};

export type GoogleSignInHookResult = {
  isReady: boolean;
  signInWithGoogle(): Promise<void>;
};
