import * as SecureStore from 'expo-secure-store';
import axios from 'axios';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import type {
  AuthSession,
  HouseholdInvitation,
  HouseholdMembership,
  User,
} from '@grocery/shared';
import { axiosClient } from '../api/axios-client';

const tokenStorageKey = 'grocery-tracker-access-token';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  households: HouseholdMembership[];
  isLoading: boolean;
  householdsLoaded: boolean;
  error: string | null;
  signIn(email: string, password: string): Promise<void>;
  signUp(email: string, displayName: string, password: string): Promise<void>;
  signInWithProvider(
    provider: 'google' | 'apple',
    idToken: string,
    displayName?: string,
  ): Promise<void>;
  signOut(): Promise<void>;
  refreshHouseholds(): Promise<void>;
  createHousehold(name: string): Promise<void>;
  createInvitation(
    householdId: string,
    email: string,
  ): Promise<HouseholdInvitation>;
  acceptInvitation(token: string): Promise<void>;
  clearError(): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function messageFromError(error: unknown): string {
  if (axios.isAxiosError<{ error?: { message?: string } }>(error)) {
    return (
      error.response?.data.error?.message ??
      'Could not reach the server. Please try again.'
    );
  }
  return error instanceof Error
    ? error.message
    : 'Something went wrong. Please try again.';
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [households, setHouseholds] = useState<HouseholdMembership[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [householdsLoaded, setHouseholdsLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(
    async <T,>(
      method: 'get' | 'post',
      path: string,
      data?: unknown,
      authToken = token,
    ) => {
      const response = await axiosClient.request<{ data: T }>({
        method,
        url: path,
        data,
        headers: authToken
          ? { Authorization: `Bearer ${authToken}` }
          : undefined,
      });
      return response.data.data;
    },
    [token],
  );

  const refreshHouseholds = useCallback(async () => {
    if (!token) {
      setHouseholds([]);
      setHouseholdsLoaded(true);
      return;
    }
    const result = await request<HouseholdMembership[]>('get', '/households');
    setHouseholds(result);
    setHouseholdsLoaded(true);
  }, [request, token]);

  const completeSignIn = useCallback(
    async (session: AuthSession) => {
      await SecureStore.setItemAsync(tokenStorageKey, session.accessToken);
      setToken(session.accessToken);
      setUser(session.user);
      setHouseholds([]);
      setHouseholdsLoaded(false);
      setError(null);
      const result = await request<HouseholdMembership[]>(
        'get',
        '/households',
        undefined,
        session.accessToken,
      );
      setHouseholds(result);
      setHouseholdsLoaded(true);
    },
    [request],
  );

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        const savedToken = await SecureStore.getItemAsync(tokenStorageKey);
        if (!savedToken) return;
        const profile = await axiosClient.get<{ data: User }>('/auth/me', {
          headers: { Authorization: `Bearer ${savedToken}` },
        });
        if (!active) return;
        setToken(savedToken);
        setUser(profile.data.data);
        const memberships = await axiosClient.get<{
          data: HouseholdMembership[];
        }>('/households', {
          headers: { Authorization: `Bearer ${savedToken}` },
        });
        if (!active) return;
        setHouseholds(memberships.data.data);
        setHouseholdsLoaded(true);
      } catch (restoreError) {
        if (!active) return;
        if (
          axios.isAxiosError(restoreError) &&
          restoreError.response?.status === 401
        ) {
          await SecureStore.deleteItemAsync(tokenStorageKey);
          setToken(null);
          setUser(null);
          setHouseholds([]);
          setHouseholdsLoaded(true);
        } else {
          setError(messageFromError(restoreError));
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }
    void restoreSession();
    return () => {
      active = false;
    };
  }, []);

  const runAuth = useCallback(
    async (path: string, body: unknown) => {
      setError(null);
      try {
        const session = await request<AuthSession>('post', path, body, null);
        await completeSignIn(session);
      } catch (authError) {
        setError(messageFromError(authError));
        throw authError;
      }
    },
    [completeSignIn, request],
  );

  const signIn = useCallback(
    (email: string, password: string) =>
      runAuth('/auth/signin', { email: email.trim(), password }),
    [runAuth],
  );
  const signUp = useCallback(
    (email: string, displayName: string, password: string) =>
      runAuth('/auth/signup', {
        email: email.trim(),
        displayName: displayName.trim(),
        password,
      }),
    [runAuth],
  );
  const signInWithProvider = useCallback(
    (provider: 'google' | 'apple', idToken: string, displayName?: string) =>
      runAuth('/auth/provider', { provider, idToken, displayName }),
    [runAuth],
  );

  const signOut = useCallback(async () => {
    let signOutError: unknown;
    try {
      if (token) {
        await axiosClient.post('/auth/signout', undefined, {
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch (error) {
      signOutError = error;
    } finally {
      await SecureStore.deleteItemAsync(tokenStorageKey);
      setToken(null);
      setUser(null);
      setHouseholds([]);
      setHouseholdsLoaded(true);
    }
    setError(signOutError ? messageFromError(signOutError) : null);
    if (signOutError) throw signOutError;
  }, [token]);

  const createHousehold = useCallback(
    async (name: string) => {
      if (!token) throw new Error('Sign in before creating a household');
      setError(null);
      try {
        await request<HouseholdMembership>('post', '/households', {
          name: name.trim(),
        });
        await refreshHouseholds();
      } catch (householdError) {
        setError(messageFromError(householdError));
        throw householdError;
      }
    },
    [refreshHouseholds, request, token],
  );

  const createInvitation = useCallback(
    async (householdId: string, email: string) => {
      if (!token) throw new Error('Sign in before inviting a member');
      setError(null);
      try {
        return await request<HouseholdInvitation>(
          'post',
          `/households/${householdId}/invitations`,
          { email: email.trim() },
        );
      } catch (invitationError) {
        setError(messageFromError(invitationError));
        throw invitationError;
      }
    },
    [request, token],
  );

  const acceptInvitation = useCallback(
    async (invitationToken: string) => {
      if (!token) throw new Error('Sign in before accepting an invitation');
      setError(null);
      try {
        await request<HouseholdMembership>('post', '/invitations/accept', {
          token: invitationToken.trim(),
        });
        await refreshHouseholds();
      } catch (invitationError) {
        setError(messageFromError(invitationError));
        throw invitationError;
      }
    },
    [refreshHouseholds, request, token],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      households,
      isLoading,
      householdsLoaded,
      error,
      signIn,
      signUp,
      signInWithProvider,
      signOut,
      refreshHouseholds,
      createHousehold,
      createInvitation,
      acceptInvitation,
      clearError: () => setError(null),
    }),
    [
      user,
      token,
      households,
      isLoading,
      householdsLoaded,
      error,
      signIn,
      signUp,
      signInWithProvider,
      signOut,
      refreshHouseholds,
      createHousehold,
      createInvitation,
      acceptInvitation,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
