# Web frontend

Responsive public landing page at `/` (issue #40), with an accessible
entry to the existing React workspace at `/app`. Direct routes
`/request`, `/inbox` and `/recoveries` remain available.

Run `pnpm web:build` and `pnpm web:serve` from the repository root,
then open <http://127.0.0.1:4173> for the landing page and
<http://127.0.0.1:4173/app> for the workspace. This is a loopback-only
development preview; it is not a production deployment.

See [landing and integration notes](../../docs/issue-40-48-50-integration.md)
and [workspace notes](../../docs/react-workspace.md).
