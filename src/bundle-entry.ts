type BundleGlobal = typeof globalThis & { __MIKU_CONFLUENCE_BUNDLE_ENTRY__?: boolean };

(globalThis as BundleGlobal).__MIKU_CONFLUENCE_BUNDLE_ENTRY__ = true;

const { main } = await import("./cli.js");
process.exitCode = await main();
