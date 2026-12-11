import React from 'react';
import { render } from '@testing-library/react-native';
import AuthLayout from './_layout';

const mockReplace = jest.fn();
let mockSegments: string[] = [];
let mockAuth: { session: object | null; loading: boolean } = {
  session: { user: { id: 'user-1' } },
  loading: false,
};

jest.mock('expo-router', () => {
  const Stack = () => null;
  return {
    Stack,
    useRouter: () => ({ replace: mockReplace }),
    useSegments: () => mockSegments,
  };
});

jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { bg: '#ffffff' } }),
}));

describe('AuthLayout', () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockAuth = { session: { user: { id: 'user-1' } }, loading: false };
  });

  it('keeps a signed-in parent on profile setup', () => {
    mockSegments = ['(auth)', 'profile-setup'];
    render(<AuthLayout />);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it.each(['sheet', 'sheet-full', 'sheet-expandable'])(
    'does not leave profile setup while a %s picker is open over it',
    (sheetRoute) => {
      mockSegments = [sheetRoute];
      render(<AuthLayout />);
      expect(mockReplace).not.toHaveBeenCalled();
    },
  );

  it('sends a signed-in user away from login and OTP', () => {
    mockSegments = ['(auth)', 'login'];
    render(<AuthLayout />);
    expect(mockReplace).toHaveBeenCalledWith('/(app)/(tabs)');

    mockReplace.mockClear();
    mockSegments = ['(auth)', 'otp'];
    render(<AuthLayout />);
    expect(mockReplace).toHaveBeenCalledWith('/(app)/(tabs)');
  });

  it('does nothing without a session', () => {
    mockAuth = { session: null, loading: false };
    mockSegments = ['(auth)', 'login'];
    render(<AuthLayout />);
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
