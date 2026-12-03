module.exports = function (api) {
  api.cache(true);

  const expoPreset = [
    "babel-preset-expo",
    {
      // Transform `import.meta` for ALL platforms (web + native)
      // Required for modern ESM deps like Zustand 5 that use import.meta.env
      unstable_transformImportMeta: true,
    },
  ];

  return {
    presets: [expoPreset],
    plugins: [
      // One module per Lucide icon instead of the whole set (babel/lucide-icon-imports.cjs).
      require.resolve("./babel/lucide-icon-imports.cjs"),
      [
        "react-native-unistyles/plugin",
        {
          root: "src",
          autoProcessPaths: ["/plugins/"],
        },
      ],
    ],
  };
};
