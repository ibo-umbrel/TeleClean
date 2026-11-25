const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
    { ignores: ["dist/**", "android/**", "ios/**", ".expo/**", ".pnpm-store/**"] },
    expoConfig,
]);
