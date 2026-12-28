// expo-bare-kit packs the Bare workers listed in app.json with bare-stow
// whenever Metro starts, and resolves `expo-bare-kit/workers/<name>` imports.
const { getDefaultConfig } = require('expo/metro-config');
const withBareKit = require('expo-bare-kit/metro');

module.exports = withBareKit(getDefaultConfig(__dirname));
