// Font size for stream metadata (timestamps, durations, live elapsed timer).
// Lives between theme.fontSize.xs (12) and theme.fontSize.sm (14); no token.
//
// A module of its own: message.tsx reaches the built-in plugins, which reach the transcript and
// turn-footer.tsx again, and a style sheet reads this while those modules are still loading.
export const STREAM_METADATA_FONT_SIZE = 13;
