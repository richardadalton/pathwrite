/**
 * Jest runs only the real-React-Native suite (files named *.native.test.tsx under test/),
 * through React Native's own preset, which handles React Native's Flow source,
 * mocks its native modules and sets up its test environment. Vitest cannot
 * load React Native's source, and it runs everything else, against the stub in
 * test/__mocks__ (and skips *.native.test.tsx). See
 * docs/proposals/real-react-native.md.
 */
module.exports = {
  preset: "react-native",
  rootDir: __dirname,
  testMatch: ["<rootDir>/test/**/*.native.test.tsx"],
  // Jest treats any __mocks__/react-native.ts under its roots as a mock of the
  // real module, which would quietly put the Vitest stub back under this suite.
  modulePathIgnorePatterns: ["<rootDir>/test/__mocks__"],
  // Tests run against source, as the Vitest suites do.
  moduleNameMapper: {
    "^@daltonr/pathwrite-core$": "<rootDir>/../core/src/index.ts",
    // Core's source imports these by the names they have once built, as TypeScript
    // requires. The built package, which apps load, really has these .js files.
    "^\\./(check-path|services|shell-labels|shell-focus)\\.js$": "<rootDir>/../core/src/$1.ts",
  },
};
