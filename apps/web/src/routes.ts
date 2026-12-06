export type WorkspaceRoute =
  | { readonly kind: 'home'; readonly path: '/' | '/app' }
  | { readonly kind: 'request'; readonly path: '/request' }
  | { readonly kind: 'inbox'; readonly path: '/inbox' }
  | { readonly kind: 'recoveries'; readonly path: '/recoveries' }
  | { readonly kind: 'receipt'; readonly path: string; readonly id: string }
  | { readonly kind: 'not-found'; readonly path: string };

export const navigation = [
  { path: '/app', label: 'Overview' },
  { path: '/request', label: 'Request recovery' },
  { path: '/inbox', label: 'Inbox' },
  { path: '/recoveries', label: 'Receipts' },
] as const;

export function resolveRoute(pathname: string): WorkspaceRoute {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (path === '/' || path === '/app') return { kind: 'home', path: path === '/' ? '/' : '/app' };
  if (path === '/request') return { kind: 'request', path };
  if (path === '/inbox') return { kind: 'inbox', path };
  if (path === '/recoveries') return { kind: 'recoveries', path };

  const receipt = /^\/recoveries\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(path);
  if (receipt?.[1]) return { kind: 'receipt', path, id: receipt[1] };
  return { kind: 'not-found', path };
}
