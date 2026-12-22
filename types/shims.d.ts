// Stand-ins for third-party packages that cannot be installed in the build sandbox. They are loose (`any` where the real API is
// large), so this check catches mistakes in OUR code (names, imports, fields, wrong shapes) but not misuse of the libraries.
// The real `npm run build` in apps/web is authoritative.
declare module 'postgres' { function postgres(...a: any[]): any; namespace postgres { type Sql = any; } export default postgres; }
declare module 'argon2' { const a: any; export default a; }
declare module 'jose' { export const SignJWT: any; export const jwtVerify: any; }
declare module 'zod' { export namespace z { type ZodTypeAny = { safeParse(v: unknown): any;[k: string]: any }; type infer<T> = any; } export const z: any; }
declare module '@vercel/node' { export type VercelRequest = any; export type VercelResponse = any; }
declare module '*.css';
declare module 'react' {
  export type ReactNode = any; export type ButtonHTMLAttributes<T> = any; export type InputHTMLAttributes<T> = any; export type FormEvent = any;
  export function useState<T>(i: T | (() => T)): [T, (v: T | ((p: T) => T)) => void];
  export function useEffect(f: () => void | (() => void), d?: any[]): void;
  export function useMemo<T>(f: () => T, d?: any[]): T;
  export function useRef<T>(i: T): { current: T };
  export function useRef<T>(i: null): { current: T | null };
  export const StrictMode: any;
}
declare module 'react-dom/client' { export function createRoot(e: any): { render(n: any): void }; }
declare module 'react/jsx-runtime';
declare module '@tanstack/react-query' {
  type Q = { invalidateQueries(a?: any): void; clear(): void };
  export class QueryClient { constructor(o?: any); }
  export const QueryClientProvider: any;
  export function useQueryClient(): Q;
  export function useQuery<T>(o: { queryKey: any[]; queryFn: () => Promise<T>;[k: string]: any }): { data: T | undefined; isPending: boolean; isError: boolean; error: any; refetch(): void };
  export function useMutation<T, V = void>(o: { mutationFn: (v: V) => Promise<T>; onSuccess?: (d: T) => void;[k: string]: any }): { mutate(v?: V): void; mutateAsync(v?: V): Promise<T>; isPending: boolean; isError: boolean; isSuccess: boolean; error: any; data: T | undefined; reset(): void };
  export function useInfiniteQuery<T>(o: { queryKey: any[]; queryFn: (c: { pageParam: any }) => Promise<T>;[k: string]: any }): { data: { pages: T[] } | undefined; isPending: boolean; hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage(): void };
}
declare namespace React { type SelectHTMLAttributes<T> = any; type InputHTMLAttributes<T> = any; type ReactNode = any; }
declare namespace JSX { interface IntrinsicElements { [k: string]: any } interface IntrinsicAttributes { key?: any } interface ElementChildrenAttribute { children: {} } type Element = any; }
interface ImportMetaEnv { VITE_SERVER_SIGNING_PUBKEY: string } interface ImportMeta { env: ImportMetaEnv }
