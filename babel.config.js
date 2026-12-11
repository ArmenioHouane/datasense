module.exports = function (api) {
  api.cache(true);
  // unstable_transformImportMeta: o zustand (ESM) usa import.meta — necessário no bundle web.
  return { presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]] };
};
