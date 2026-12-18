globalThis.__pgParams ||= { current: {} }; export const params = globalThis.__pgParams;
export function useParams(){ return globalThis.__pgParams.current; }
export function usePathname(){ return "/"; }
export function useRouter(){ return { push(){}, replace(){}, back(){}, refresh(){} }; }
export function useSearchParams(){ return new URLSearchParams(); }
