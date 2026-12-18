import { useSyncExternalStore } from "react";
const g = globalThis;
g.state ||= {
  account: { address: undefined, isConnected: false, chainId: undefined },
  writes: [],
  receipt: { isSuccess: false, isLoading: false, data: undefined },
  listeners: new Set(),
};
export const state = g.state;
export function setAccount(a){ g.state.account = { ...g.state.account, ...a }; for (const l of g.state.listeners) l(); }
g.__setAccount = setAccount;
const sub = (l) => { g.state.listeners.add(l); return () => g.state.listeners.delete(l); };
export function useAccount(){ return useSyncExternalStore(sub, () => g.state.account, () => g.state.account); }
const connectors = [{ uid: "inj", id: "injected", name: "Injected", type: "injected" }];
export function useConnect(){ return { connectors, connect(){}, error: null, isPending: false }; }
export function useDisconnect(){ return { disconnect(){ setAccount({ address: undefined, isConnected: false }); } }; }
export function useSwitchChain(){ return { switchChain(){}, error: null, isPending: false, reset(){} }; }
export function useWriteContract(){ return { writeContract(args){ g.state.writes.push(args); }, data: undefined, isPending: false, error: null, reset(){} }; }
export function useWaitForTransactionReceipt(){ return g.state.receipt; }
export function useSignMessage(){ return { signMessageAsync: async () => "0xsig", isPending: false }; }
export function WagmiProvider({ children }){ return children; }
export function createConfig(c){ return c; }
export function http(){ return {}; }
export function injected(){ return connectors[0]; }
