/** Browser setup checks. Safe to call during render only after mount. */

export const PRIMUS_MIN_VERSION = "0.3.31";

declare global {
  interface Window {
    primus?: unknown;
    ethereum?: unknown;
  }
}

export function hasInjectedWallet(): boolean {
  return typeof window !== "undefined" && typeof window.ethereum !== "undefined";
}

/** Official JS SDK: `this.isInstalled = !!window.primus`. */
export function hasPrimusExtension(): boolean {
  return typeof window !== "undefined" && !!window.primus;
}
