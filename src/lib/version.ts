import manifest from "../../package.json" with { type: "json" };

/** `package.json` is the only place the number lives. release-please writes it. */
export const VERSION: string = manifest.version;
