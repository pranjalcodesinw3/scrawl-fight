/**
 * SCRAWL BRAWL — ambient module declaration for `poly-decomp` (spec §4.4).
 * The package ships no TypeScript types and none exist on @types; this is
 * the standard "untyped third-party JS" ambient-module pattern, not a cast
 * on our own code. matter-js's own .d.ts already types
 * `Common.setDecomp(decomp: any)`, so the `any` surface is contained there.
 */
declare module "poly-decomp";
