const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  globalIgnores(['dist/**']),
  {
    files: ['src/hooks/use-color-scheme.web.ts'],
    // Keep the server and the initial client render in sync until hydration.
    rules: { 'react-hooks/set-state-in-effect': 'off' },
  },
]);
