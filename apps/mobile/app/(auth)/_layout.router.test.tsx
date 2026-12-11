/**
 * Runs the real auth layout inside expo-router's test renderer, so the redirect
 * guard sees the segments the router actually reports when a root-level native
 * sheet is presented over profile setup (instead of mocked segments).
 */
import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Stack } from 'expo-router';
import { act, renderRouter, screen, fireEvent } from 'expo-router/testing-library';
import AuthLayout from './_layout';

let mockAuth: { session: object | null; loading: boolean } = {
  session: { user: { id: 'parent-1' } },
  loading: false,
};

// The shared jest.setup.js mock omits the contexts the router's native stack
// reads, so use the library's own complete mock here.
jest.mock(
  'react-native-safe-area-context',
  () =>
    jest.requireActual<{ default: object }>('react-native-safe-area-context/jest/mock')
      .default,
);

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { bg: '#ffffff' } }),
}));

// Mirrors the root layout's sheet registration in app/_layout.tsx.
function RootLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(app)" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen
        name="sheet-full"
        options={{ presentation: 'formSheet', sheetAllowedDetents: [1] }}
      />
    </Stack>
  );
}

// Stands in for the wizard: local state that a remount would lose.
function ProfileSetupStub() {
  const [childFirstName, setChildFirstName] = useState('');
  return (
    <View>
      <Text>Profile setup</Text>
      <TextInput
        testID="child-first-name"
        value={childFirstName}
        onChangeText={setChildFirstName}
      />
    </View>
  );
}

const routes = {
  _layout: RootLayout,
  '(app)/_layout': () => <Stack screenOptions={{ headerShown: false }} />,
  '(auth)/_layout': AuthLayout,
  '(auth)/profile-setup': ProfileSetupStub,
  '(auth)/login': () => <Text>Login</Text>,
  '(app)/(tabs)/index': () => <Text>Home</Text>,
  'sheet-full': () => <Text>Birth year picker</Text>,
};

describe('AuthLayout with the real router', () => {
  beforeEach(() => {
    mockAuth = { session: { user: { id: 'parent-1' } }, loading: false };
  });

  it('keeps profile setup and its state while a full-screen picker sheet is open', () => {
    renderRouter(routes, { initialUrl: '/profile-setup' });
    expect(screen).toHavePathname('/profile-setup');
    fireEvent.changeText(screen.getByTestId('child-first-name'), 'Ada');

    act(() => {
      require('expo-router').router.push('/sheet-full');
    });

    // Before the fix the layout saw ['sheet-full'] and replaced to Home here.
    expect(screen).toHaveSegments(['sheet-full']);
    expect(screen).toHavePathname('/sheet-full');
    expect(screen.queryByText('Home')).toBeNull();

    act(() => {
      require('expo-router').router.back();
    });

    expect(screen).toHavePathname('/profile-setup');
    expect(screen.getByTestId('child-first-name').props.value).toBe('Ada');
  });

  it('still sends a signed-in user from login to the app', () => {
    renderRouter(routes, { initialUrl: '/login' });
    expect(screen).toHavePathname('/');
    expect(screen.getByText('Home')).toBeTruthy();
  });

  it('does not redirect while the session is still loading', () => {
    mockAuth = { session: { user: { id: 'parent-1' } }, loading: true };
    renderRouter(routes, { initialUrl: '/login' });
    expect(screen).toHavePathname('/login');
  });
});
