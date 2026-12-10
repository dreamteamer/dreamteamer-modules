// The workspace's engine, for the env values this package reads (cr-dt-012). The reader itself lives in
// lib/voiceMemos/layers.ts, so the Voice Memos code that reads a setting (the folder, the personal marker, the
// inbox, 0.2.x's paths) reaches it without leaving lib/voiceMemos/, the folder the agent's installed copy carries;
// this file keeps the name every other caller and test imports.
export * from "./voiceMemos/layers.ts"
