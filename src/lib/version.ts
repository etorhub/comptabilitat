import manifest from "../../package.json" with { type: "json" };

/** `package.json` is the only place the number lives. `scripts/release.ts` writes it. */
export const VERSION: string = manifest.version;
