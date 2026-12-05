const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('path');

// Production tree shaking. Without it, barrel imports such as
// `import { Home } from 'lucide-react-native'` bundle and evaluate every module
// the barrel re-exports at launch (all ~1,700 icons, all of date-fns). Expo CLI
// reads these lazily after loading this file, so setting them here covers local
// exports, EAS builds (export:embed) and EAS Update alike. Development bundles
// are unaffected: Expo only optimizes the graph in production mode.
// Set either variable to 0 in the environment to opt out.
process.env.EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH ??= '1';
process.env.EXPO_UNSTABLE_TREE_SHAKING ??= '1';

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Exclude test files from the bundle
config.resolver.blockList = /.*\.(test|spec)\.(ts|tsx|js|jsx)$/;

// Watch all workspace packages
config.watchFolders = [monorepoRoot];

// Resolve packages from monorepo root node_modules first, then app-local
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

const finalConfig = withNativeWind(config, { input: './global.css' });

// Force React/React Native to always resolve from the monorepo root's single copy.
// Must be applied AFTER withNativeWind (which returns a new config object).
// resolveRequest overrides resolution unconditionally — unlike extraNodeModules
// which only acts as a fallback when normal resolution fails.
finalConfig.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    moduleName === 'react' ||
    moduleName === 'react/jsx-runtime' ||
    moduleName === 'react/jsx-dev-runtime'
  ) {
    return {
      filePath: require.resolve(moduleName, { paths: [monorepoRoot] }),
      type: 'sourceFile',
    };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = finalConfig;
