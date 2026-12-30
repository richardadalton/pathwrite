---
"@daltonr/pathwrite-core": patch
"@daltonr/pathwrite-react": patch
"@daltonr/pathwrite-vue": patch
"@daltonr/pathwrite-svelte": patch
"@daltonr/pathwrite-solid": patch
"@daltonr/pathwrite-angular": patch
"@daltonr/pathwrite-react-native": patch
---

**Jest can find the packages.** An app that tests with Jest got "Cannot find module '@daltonr/pathwrite-core'", because the packages named an entry point only for `import`. They now have a default one too. The packages are ES modules, so Jest also has to compile them: add `@daltonr` to the exceptions in `transformIgnorePatterns`.
