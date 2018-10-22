module.exports = {
  presets: [
    [
      '@babel/env',
      {
        targets: {
          browsers: [
            'last 2 versions',
            'IE >= 11',
          ],
        },
        useBuiltIns: false, // Use Polyfill.io instead!
      },
    ],
  ],
};
