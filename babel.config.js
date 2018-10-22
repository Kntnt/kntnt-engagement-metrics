module.exports = {
  presets: [
    [
      '@babel/env',
      {
        targets: {
          browsers: ['defaults'],
        },
        useBuiltIns: false, // Use Polyfill.io instead!
      },
    ],
  ],
};
