import React, { Component, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { navigation, resolveRoute, type WorkspaceRoute } from './routes.js';
import { RecoveryForm } from './components/RecoveryForm.js';
import { RecipientInboxPreview } from './components/RecipientInboxPreview.js';
import { WalletWorkspace } from './components/WalletWorkspace.js';

const safetyNotice = 'Stellar payments cannot be reversed. Returning funds is always voluntary. Accepting a recovery request does not transfer funds.';

type BoundaryState = { hasError: boolean };

/** Keeps unexpected render failures from blanking the entire workspace. */
export class WorkspaceErrorBoundary extends Component<{ children?: unknown }, BoundaryState> {
  state: BoundaryState = { hasError: false };

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="container" role="alert">
          <h1>Something went wrong</h1>
          <p>This view could not be displayed. No wallet action has been performed.</p>
          <button type="button" onClick={() => window.location.reload()}>Reload workspace</button>
        </main>
      );
    }
    return this.props.children;
  }
}

function useWorkspaceRoute(): [WorkspaceRoute, (path: string) => void] {
  const [route, setRoute] = useState(() => resolveRoute(window.location.pathname));
  useEffect(() => {
    const onPopState = () => setRoute(resolveRoute(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const navigate = (path: string) => {
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    setRoute(resolveRoute(path));
  };
  return [route, navigate];
}

function WorkspaceHeader({ route, navigate }: { route: WorkspaceRoute; navigate: (path: string) => void }) {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <a className="brand" href="/app" onClick={(event: any) => { event.preventDefault(); navigate('/app'); }} aria-label="Stellar Reclaim overview">
          <span className="brand-mark" aria-hidden="true">✦</span> Stellar Reclaim
        </a>
        <nav aria-label="Main navigation" className="nav-links">
          {navigation.map(({ path, label }) => (
            <a key={path} href={path} aria-current={route.path === path ? 'page' : undefined}
              onClick={(event: any) => { event.preventDefault(); navigate(path); }}>{label}</a>
          ))}
        </nav>
      </div>
    </header>
  );
}

function Overview({ navigate }: { navigate: (path: string) => void }) {
  return (
    <section className="panel hero">
      <p className="eyebrow">TESTNET DEVELOPMENT PREVIEW</p>
      <h1 id="page-title" tabIndex={-1}>A safer way to coordinate voluntary payment recovery.</h1>
      <p className="lead">Stellar Reclaim helps senders request a return and gives recipients full control over their response. A secure Testnet wallet flow is available when the pinned Freighter extension and local v2 API are configured. It is not a production service and never reverses payments.</p>
      <button type="button" onClick={() => navigate('/request')}>Explore recovery requests</button>
    </section>
  );
}

function Placeholder({ title, description }: { title: string; description: string }) {
  return (
    <section className="panel" aria-labelledby="page-title">
      <p className="eyebrow">WORKSPACE PREVIEW</p>
      <h1 id="page-title" tabIndex={-1}>{title}</h1>
      <p className="lead">{description}</p>
      <div className="empty-state" role="status">
        <strong>Integration pending</strong>
        <p>This route is a placeholder. No wallet connection, request submission, recipient decision, or blockchain verification is available in this view.</p>
      </div>
    </section>
  );
}

function RouteContent({ route, navigate }: { route: WorkspaceRoute; navigate: (path: string) => void }) {
  switch (route.kind) {
    case 'home': return <Overview navigate={navigate} />;
    case 'request': return <WalletWorkspace key={route.path} screen="request" />;
    case 'inbox': return <WalletWorkspace key={route.path} screen="inbox" />;
    case 'recoveries': return <WalletWorkspace key={route.path} screen="recoveries" />;
    case 'receipt': return <Placeholder title="Recovery receipt" description="Receipt details require verified access. Connect your wallet and enter the 64-character request digest on the Recoveries screen. No private receipt is loaded automatically." />;
    case 'not-found': return (
      <section className="panel" role="status">
        <h1 id="page-title" tabIndex={-1}>Page not found</h1>
        <p>This workspace route does not exist.</p>
        <button type="button" onClick={() => navigate('/app')}>Return to overview</button>
      </section>
    );
  }
}

function App() {
  const [route, navigate] = useWorkspaceRoute();
  useEffect(() => {
    const heading = document.getElementById('page-title');
    heading?.focus();
    document.title = 'Stellar Reclaim · ' + (heading?.textContent ?? 'Workspace');
  }, [route.path]);
  return (
    <>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <WorkspaceHeader route={route} navigate={navigate} />
      <main id="main-content" tabIndex={-1} className="container page-content">
        <div className="safety-notice" role="note"><strong>Important:</strong> {safetyNotice}</div>
        <RouteContent route={route} navigate={navigate} />
        <p className="footer-note">Non-custodial · Testnet-first · No automatic transfers · Not production-ready</p>
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing React root element');
createRoot(root).render(<WorkspaceErrorBoundary><App /></WorkspaceErrorBoundary>);
