/** Minimal, local type surface for the pinned CDN React runtime.
 * Replace with @types/react and installed packages during the bundler migration.
 */
declare module 'react' {
  export type ReactNode = unknown;
  export type ErrorInfo = { componentStack: string };
  export function useState<S>(initialState: S | (() => S)): [S, (value: S | ((previous: S) => S)) => void];
  export function useRef<T>(initialValue: T): {current:T};
  export function useEffect(effect: () => void | (() => void), dependencies?: readonly unknown[]): void;
  export class Component<P = Record<string, never>, S = Record<string, never>> {
    constructor(props: P);
    props: Readonly<P>;
    state: Readonly<S>;
    setState(state: Partial<S> | ((previous: Readonly<S>) => Partial<S>)): void;
    render(): ReactNode;
  }
  const React: {
    createElement: (...args: unknown[]) => ReactNode;
    Component: typeof Component;
  };
  export default React;
}

declare module 'react-dom/client' {
  export function createRoot(container: Element): {
    render(children: unknown): void;
    unmount(): void;
  };
}

declare namespace JSX {
  interface Element {}
  interface IntrinsicAttributes { key?: string | number }
  interface IntrinsicElements {
    [elementName: string]: any;
  }
}
