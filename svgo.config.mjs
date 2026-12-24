/** SVGO settings for repository artwork. Keep SVG viewBoxes and IDs intact. */
export default {
  multipass: true,
  plugins: [
    {
      name: "preset-default",
      params: {
        overrides: {
          cleanupIds: false,
        },
      },
    },
  ],
};
