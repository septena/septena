// Rust target for the shared core (ADR 0025). Constants only: the core reads
// the registry through these, never through JSON at run time.
export const rustConstName = (s) => s
  .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
  .replace(/[^A-Za-z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "")
  .toUpperCase()
  .replace(/^([0-9])/, "_$1");
export const rustModName = (s) => rustConstName(s).toLowerCase();
export const rustStr = (s) => JSON.stringify(s);
