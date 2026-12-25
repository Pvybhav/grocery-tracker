import { useEffect, useState } from 'react';
import { Pressable, Platform, Text, TextInput, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import { Card } from '../../src/components/Card';
import { Screen } from '../../src/components/Screen';
import { SectionHeading } from '../../src/components/SectionHeading';
import { useAuth } from '../../src/auth/AuthProvider';
import { useGoogleSignIn } from '../../src/auth/useGoogleSignIn';

WebBrowser.maybeCompleteAuthSession();

const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const googleAndroidClientId = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;

function ActionButton({
  label,
  onPress,
  disabled = false,
  secondary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      className={`mt-4 items-center rounded-2xl px-5 py-4 ${
        secondary
          ? 'border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
          : 'bg-brand-600'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <Text
        className={`font-semibold ${
          secondary ? 'text-slate-800 dark:text-white' : 'text-white'
        }`}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  autoCapitalize = 'none',
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText(value: string): void;
  placeholder: string;
  secureTextEntry?: boolean;
  autoCapitalize?: 'none' | 'sentences';
  keyboardType?: 'email-address' | 'default';
}) {
  return (
    <View className="mt-4">
      <Text className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={autoCapitalize}
        autoComplete={
          secureTextEntry
            ? 'password'
            : keyboardType === 'email-address'
              ? 'email'
              : 'off'
        }
        className="rounded-2xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#849084"
        secureTextEntry={secureTextEntry}
        value={value}
      />
    </View>
  );
}

function GoogleSignInButton({
  disabled,
  run,
  clearError,
  onSignIn,
}: {
  disabled: boolean;
  run(action: () => Promise<void>): void;
  clearError(): void;
  webClientId?: string;
  iosClientId?: string;
  androidClientId?: string;
  onSignIn(idToken: string): Promise<void>;
}) {
  const { isReady, signInWithGoogle } = useGoogleSignIn({
    webClientId: googleWebClientId,
    iosClientId: googleIosClientId,
    androidClientId: googleAndroidClientId,
    onSignIn,
  });

  return (
    <ActionButton
      label="Continue with Google"
      secondary
      disabled={disabled || !isReady}
      onPress={() => {
        clearError();
        run(signInWithGoogle);
      }}
    />
  );
}

function HouseholdSetup() {
  const router = useRouter();
  const {
    user,
    error,
    clearError,
    createHousehold,
    acceptInvitation,
    signOut,
  } = useAuth();
  const [householdName, setHouseholdName] = useState('');
  const [invitationToken, setInvitationToken] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!user) return null;

  const run = async (action: () => Promise<void>) => {
    setSubmitting(true);
    try {
      await action();
      router.replace('/(tabs)');
    } catch {
      // The auth provider exposes server errors in the screen.
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow="YOUR HOUSEHOLD"
        title={`Welcome, ${user.displayName}`}
        subtitle="Create a shared grocery space or join one with an invitation code."
      />
      {error ? (
        <Text accessibilityRole="alert" className="mt-4 text-sm text-red-600">
          {error}
        </Text>
      ) : null}
      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Create a household
        </Text>
        <Field
          label="Household name"
          value={householdName}
          onChangeText={setHouseholdName}
          placeholder="e.g. The Rivera kitchen"
          autoCapitalize="sentences"
        />
        <ActionButton
          label={submitting ? 'Please wait…' : 'Create household'}
          disabled={submitting || householdName.trim().length === 0}
          onPress={() => {
            clearError();
            void run(() => createHousehold(householdName));
          }}
        />
      </Card>
      <Card className="mt-4">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Join a household
        </Text>
        <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
          Paste the invitation code shared with you. It expires after 7 days.
        </Text>
        <Field
          label="Invitation code"
          value={invitationToken}
          onChangeText={setInvitationToken}
          placeholder="Paste invitation code"
        />
        <ActionButton
          label={submitting ? 'Please wait…' : 'Accept invitation'}
          disabled={submitting || invitationToken.trim().length === 0}
          onPress={() => {
            clearError();
            void run(() => acceptInvitation(invitationToken));
          }}
        />
      </Card>
      <ActionButton label="Sign out" secondary onPress={() => void signOut()} />
    </Screen>
  );
}

export default function AuthenticationScreen() {
  const {
    user,
    households,
    householdsLoaded,
    isOfflineMode,
    error,
    clearError,
    continueOffline,
    signIn,
    signUp,
    signInWithProvider,
  } = useAuth();
  const [isSignUp, setIsSignUp] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [startingOffline, setStartingOffline] = useState(false);

  useEffect(() => {
    void AppleAuthentication.isAvailableAsync()
      .then(setAppleAvailable)
      .catch(() => {
        setAppleAvailable(false);
      });
  }, []);

  if (user && householdsLoaded && households.length > 0) {
    return <Redirect href="/(tabs)" />;
  }
  if (user && !householdsLoaded && !isOfflineMode) {
    return (
      <Screen>
        <SectionHeading
          eyebrow="ACCOUNT"
          title={`Welcome, ${user.displayName}`}
          subtitle="Your account is signed in. You can use the local pantry while household details connect."
        />
        {error ? (
          <Text accessibilityRole="alert" className="mt-4 text-sm text-red-600">
            {error}
          </Text>
        ) : null}
        <ActionButton
          label={startingOffline ? 'Opening local pantry…' : 'Continue offline'}
          disabled={startingOffline}
          onPress={() => {
            setStartingOffline(true);
            void continueOffline()
              .catch((offlineError: unknown) => {
                setLocalError(
                  offlineError instanceof Error
                    ? offlineError.message
                    : 'Could not open the local pantry.',
                );
              })
              .finally(() => setStartingOffline(false));
          }}
        />
        {localError ? (
          <Text accessibilityRole="alert" className="mt-3 text-sm text-red-600">
            {localError}
          </Text>
        ) : null}
      </Screen>
    );
  }
  if (user) return <HouseholdSetup />;

  const perform = async (action: () => Promise<void>) => {
    setSubmitting(true);
    setLocalError(null);
    try {
      await action();
    } catch (actionError) {
      if (!error && actionError instanceof Error)
        setLocalError(actionError.message);
    } finally {
      setSubmitting(false);
    }
  };

  const googleConfigured =
    Platform.OS === 'android'
      ? Boolean(googleWebClientId)
      : Platform.OS === 'ios'
        ? Boolean(googleIosClientId)
        : Boolean(googleWebClientId);

  const signInWithApple = async () => {
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
      ],
    });
    if (!credential.identityToken) {
      throw new Error('Apple did not return an identity token');
    }
    const name = credential.fullName
      ? AppleAuthentication.formatFullName(credential.fullName)
      : undefined;
    await signInWithProvider('apple', credential.identityToken, name);
  };

  return (
    <Screen>
      <SectionHeading
        eyebrow="WELCOME"
        title="Your grocery space"
        subtitle="Sign in to sync and share, or use a private pantry stored on this device."
      />
      <Card className="mt-6">
        {isSignUp ? (
          <Field
            label="Name"
            value={displayName}
            onChangeText={setDisplayName}
            placeholder="Your name"
            autoCapitalize="sentences"
          />
        ) : null}
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
        />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder={isSignUp ? 'At least 10 characters' : 'Your password'}
          secureTextEntry
        />
        {error || localError ? (
          <Text
            accessibilityRole="alert"
            className="mt-4 text-sm leading-5 text-red-600"
          >
            {error ?? localError}
          </Text>
        ) : null}
        <ActionButton
          label={
            submitting
              ? 'Please wait…'
              : isSignUp
                ? 'Create account'
                : 'Sign in'
          }
          disabled={
            submitting ||
            !email.trim() ||
            !password ||
            (isSignUp && !displayName.trim())
          }
          onPress={() => {
            clearError();
            void perform(() =>
              isSignUp
                ? signUp(email, displayName, password)
                : signIn(email, password),
            );
          }}
        />
        <Pressable
          accessibilityRole="button"
          className="mt-5 items-center"
          onPress={() => {
            clearError();
            setLocalError(null);
            setIsSignUp(!isSignUp);
          }}
        >
          <Text className="font-semibold text-brand-700 dark:text-brand-200">
            {isSignUp
              ? 'Already have an account? Sign in'
              : 'New here? Create an account'}
          </Text>
        </Pressable>
      </Card>

      <View className="mt-6">
        <Text className="text-center text-sm text-slate-500 dark:text-slate-400">
          OR CONTINUE WITH
        </Text>
        {googleConfigured ? (
          <GoogleSignInButton
            disabled={submitting}
            run={(action) => void perform(action)}
            clearError={clearError}
            webClientId={googleWebClientId}
            iosClientId={googleIosClientId}
            androidClientId={googleAndroidClientId}
            onSignIn={(idToken) => signInWithProvider('google', idToken)}
          />
        ) : (
          <Text className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
            Configure a Google OAuth client ID for this platform to enable
            Google sign-in.
          </Text>
        )}
        {appleAvailable ? (
          <ActionButton
            label="Continue with Apple"
            secondary
            disabled={submitting}
            onPress={() => {
              clearError();
              void perform(signInWithApple);
            }}
          />
        ) : null}
      </View>
      <Card className="mt-6">
        <Text className="text-lg font-semibold text-slate-900 dark:text-white">
          Use without an account
        </Text>
        <Text className="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-300">
          Your pantry and shopping lists stay on this device and work offline.
          They are not automatically transferred to a cloud household if you
          sign in later.
        </Text>
        {error || localError ? (
          <Text
            accessibilityRole="alert"
            className="mt-3 text-sm leading-5 text-red-600"
          >
            {localError ?? error}
          </Text>
        ) : null}
        <ActionButton
          label={startingOffline ? 'Opening local pantry…' : 'Continue offline'}
          disabled={submitting || startingOffline}
          onPress={() => {
            setStartingOffline(true);
            setLocalError(null);
            void continueOffline()
              .catch((offlineError: unknown) => {
                setLocalError(
                  offlineError instanceof Error
                    ? offlineError.message
                    : 'Could not open the local pantry.',
                );
              })
              .finally(() => setStartingOffline(false));
          }}
        />
      </Card>
    </Screen>
  );
}
