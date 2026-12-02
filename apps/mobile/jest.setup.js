/**
 * jest-expo setup compatibility patch.
 *
 * jest-expo's setup.js does:
 *   require('react-native/Libraries/BatchedBridge/NativeModules').default
 * and expects UIManager to be an object on that default export.
 *
 * When the RN jest mock isn't applied correctly (common in monorepos),
 * the require returns the real module whose .default is undefined.
 * This setup file runs between RN's setup and jest-expo's setup to
 * ensure the mock is registered with UIManager.
 */
'use strict';

let mockNativeModules;
try {
  mockNativeModules = jest.requireActual('react-native/jest/mocks/NativeModules').default;
} catch {
  mockNativeModules = {};
}

if (!mockNativeModules || typeof mockNativeModules !== 'object') {
  mockNativeModules = {};
}
if (!mockNativeModules.UIManager || typeof mockNativeModules.UIManager !== 'object') {
  mockNativeModules.UIManager = {};
}

// Re-register the mock with a proper default export so that
// require('react-native/Libraries/BatchedBridge/NativeModules').default works
jest.mock('react-native/Libraries/BatchedBridge/NativeModules', () => ({
  __esModule: true,
  default: mockNativeModules,
}));

// Provide a lightweight mock for expo-audio in Jest/node environments where
// native audio modules are unavailable.
jest.mock('expo-audio', () => {
  const mockPlayer = {
    play: jest.fn(),
    pause: jest.fn(),
    seekTo: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn(),
    playing: false,
    currentTime: 0,
    duration: 0,
    addListener: jest.fn().mockReturnValue({ remove: jest.fn() }),
  };
  const mockRecorder = {
    prepareToRecordAsync: jest.fn().mockResolvedValue(undefined),
    record: jest.fn(),
    stop: jest.fn().mockResolvedValue(undefined),
    uri: 'file:///mock-audio.m4a',
    currentTime: 0,
    isRecording: false,
    addListener: jest.fn().mockReturnValue({ remove: jest.fn() }),
  };
  return {
    requestRecordingPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
    setAudioModeAsync: jest.fn().mockResolvedValue(undefined),
    createAudioPlayer: jest.fn().mockReturnValue(mockPlayer),
    AudioModule: {
      AudioPlayer: jest.fn().mockImplementation(() => mockPlayer),
      AudioRecorder: jest.fn().mockImplementation(() => mockRecorder),
    },
    RecordingPresets: {
      HIGH_QUALITY: {},
      LOW_QUALITY: {},
    },
    useAudioRecorderPermissions: jest
      .fn()
      .mockReturnValue([
        { granted: true },
        jest.fn().mockResolvedValue({ granted: true }),
      ]),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const { View } = require('react-native');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaProvider: ({ children }) => children,
    SafeAreaConsumer: ({ children }) => children(insets),
    SafeAreaView: ({ children, ...props }) => React.createElement(View, props, children),
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
  };
});

jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const { Image, View } = require('react-native');
  const passthroughBuilder = {
    withInitialValues: () => ({
      duration: () => undefined,
    }),
    duration: () => undefined,
  };

  const AnimatedComponent = React.forwardRef((props, ref) =>
    React.createElement(View, { ...props, ref }, props.children),
  );
  const AnimatedImage = React.forwardRef((props, ref) =>
    React.createElement(Image, { ...props, ref }),
  );
  const LayoutAnimationConfig = ({ children }) => children;

  return {
    __esModule: true,
    default: {
      View: AnimatedComponent,
      Text: AnimatedComponent,
      Image: AnimatedImage,
      createAnimatedComponent: () => AnimatedComponent,
    },
    View: AnimatedComponent,
    Image: AnimatedImage,
    LayoutAnimationConfig,
    createAnimatedComponent: () => AnimatedComponent,
    FadeIn: passthroughBuilder,
    FadeInDown: passthroughBuilder,
    FadeInUp: passthroughBuilder,
    FadeOut: passthroughBuilder,
    FadeOutUp: passthroughBuilder,
    LinearTransition: {
      duration: () => undefined,
    },
    clamp: (value, lowerBound, upperBound) =>
      Math.min(Math.max(value, lowerBound), upperBound),
    useSharedValue: (initialValue) => ({ value: initialValue }),
    useAnimatedRef: () => {
      const ref = (node) => {
        ref.current = node;
      };
      ref.current = null;
      ref.observe = () => () => undefined;
      return ref;
    },
    useAnimatedScrollHandler: () => ({}),
    useAnimatedReaction: () => undefined,
    useReducedMotion: () => false,
    runOnJS: (fn) => fn,
    scrollTo: () => undefined,
    cancelAnimation: () => undefined,
    withSpring: (value) => value,
    useDerivedValue: (updater) => ({ value: updater() }),
    useAnimatedStyle: (updater) => updater(),
    // Snaps to the target and reports the animation finished, so completion
    // callbacks (e.g. unmounting after a collapse) run in tests.
    withTiming: (value, _config, callback) => {
      if (callback) callback(true);
      return value;
    },
    // Real Reanimated wraps these as worklets; tests never actually run the
    // easing curve (withTiming above just snaps to the target value), so an
    // identity stand-in is enough to satisfy call sites like
    // `Easing.out(Easing.cubic)` without crashing.
    Easing: {
      linear: (t) => t,
      ease: (t) => t,
      cubic: (t) => t,
      out: (fn) => fn,
      in: (fn) => fn,
      inOut: (fn) => fn,
    },
  };
});

jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const { View } = require('react-native');

  const chainableGesture = {
    runOnJS: jest.fn().mockReturnThis(),
    minDistance: jest.fn().mockReturnThis(),
    onBegin: jest.fn().mockReturnThis(),
    onUpdate: jest.fn().mockReturnThis(),
    onEnd: jest.fn().mockReturnThis(),
    onFinalize: jest.fn().mockReturnThis(),
    onStart: jest.fn().mockReturnThis(),
    enabled: jest.fn().mockReturnThis(),
  };

  return {
    GestureHandlerRootView: ({ children, ...props }) =>
      React.createElement(View, props, children),
    GestureDetector: ({ children }) => children,
    Gesture: {
      Pinch: jest.fn(() => ({ ...chainableGesture })),
      Pan: jest.fn(() => ({ ...chainableGesture })),
      Tap: jest.fn(() => ({ ...chainableGesture })),
      Race: jest.fn((...gestures) => gestures[0]),
      Simultaneous: jest.fn((...gestures) => gestures[0]),
      Exclusive: jest.fn((...gestures) => gestures[0]),
    },
  };
});

jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    WebView: ({ children, ...props }) => React.createElement(View, props, children),
  };
});

jest.mock('@react-native-community/datetimepicker', () => {
  const React = require('react');
  const { View } = require('react-native');

  const MockDateTimePicker = (props) =>
    React.createElement(View, { testID: props.testID ?? 'mock-datetimepicker' });

  return {
    __esModule: true,
    default: MockDateTimePicker,
    DateTimePickerAndroid: {
      open: jest.fn(),
      dismiss: jest.fn(),
    },
  };
});

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('react-native-pdf', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockPdf = ({ children, ...props }) =>
    React.createElement(
      View,
      { ...props, testID: props.testID ?? 'mock-pdf-view' },
      children,
    );

  return {
    __esModule: true,
    default: MockPdf,
  };
});

// <NativeSheet> presents through an expo-router form-sheet route on device. In
// component tests, render its content inline while visible and report the
// dismissal once it closes, like the real sheet's onDidDismiss.
jest.mock('@/components/sheets/native-sheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  function NativeSheet({ visible, onDidDismiss, children }) {
    const wasVisible = React.useRef(visible);
    React.useEffect(() => {
      if (wasVisible.current && !visible) onDidDismiss?.();
      wasVisible.current = visible;
    }, [visible, onDidDismiss]);
    return visible
      ? React.createElement(View, { testID: 'native-sheet' }, children)
      : null;
  }
  return {
    __esModule: true,
    NativeSheet,
    NATIVE_SHEET_ROUTE: '/sheet',
    NATIVE_SHEET_FULL_ROUTE: '/sheet-full',
    NATIVE_SHEET_EXPANDABLE_ROUTE: '/sheet-expandable',
    EXPANDABLE_SHEET_MEDIUM_DETENT: 0.6,
  };
});
