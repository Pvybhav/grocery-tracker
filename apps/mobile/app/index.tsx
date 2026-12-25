import { Redirect } from 'expo-router';
import { useAuth } from '../src/auth/AuthProvider';

export default function IndexRoute() {
  const { user, households } = useAuth();
  return (
    <Redirect href={user && households.length > 0 ? '/(tabs)' : '/(auth)'} />
  );
}
