const presets = [
  [
    "@babel/env",
    {
      targets: {
        "browsers": ["defaults"]
      },
      useBuiltIns: "usage",
    },
  ],
];

module.exports = { presets };
