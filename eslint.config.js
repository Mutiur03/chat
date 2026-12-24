const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  // Screens load their data in effects; state is set only after the request returns.
  { rules: { 'react-hooks/set-state-in-effect': 'off' } },
  { ignores: ['dist/*', 'android/*', 'ios/*', 'convex/_generated/*'] },
]);
