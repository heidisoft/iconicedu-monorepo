import { render } from '@testing-library/react-native';
import AuthLayout from './_layout';

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
let mockSegments: string[];

jest.mock('expo-router', () => ({
  Stack: () => null,
  useRouter: () => mockRouter,
  useSegments: () => mockSegments,
}));
jest.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ session: { user: { id: 'test-user' } }, loading: false }),
}));
jest.mock('@/providers/theme-provider', () => ({
  useTheme: () => ({ colors: { bg: '#fff' } }),
}));

beforeEach(() => mockReplace.mockClear());

it('keeps profile setup mounted while a picker sheet opens and closes', () => {
  mockSegments = ['(auth)', 'profile-setup'];
  const { rerender } = render(<AuthLayout />);
  mockSegments = ['sheet-full'];
  rerender(<AuthLayout />);
  mockSegments = ['(auth)', 'profile-setup'];
  rerender(<AuthLayout />);
  expect(mockReplace).not.toHaveBeenCalled();
});

it.each(['login', 'otp'])('redirects signed-in users from %s', (screen) => {
  mockSegments = ['(auth)', screen];
  render(<AuthLayout />);
  expect(mockReplace).toHaveBeenCalledWith('/(app)/(tabs)');
});
