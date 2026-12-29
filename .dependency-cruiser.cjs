/**
 * Architecture rules for the FreeWorld monorepo (see docs/architecture/frontend.md).
 * All rules are path based, so they also apply to packages/dirs created later
 * (`packages/game-runtime`, `packages/protocol-types`, `apps/web/src/{entities,features,shared}/*`).
 *
 * `error` severity fails `pnpm run check:arch` and tests/architecture/depcruise.test.mjs.
 * `warn` rules are reported only; flip them to `error` once violations are fixed.
 */

const FRAMEWORK_LIBS = 'node_modules/(react|react-dom|@tanstack|radix-ui|@radix-ui|@phosphor-icons)/'

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: 'Circular dependencies are forbidden.',
      severity: 'error',
      from: { path: '^(packages|apps)/' },
      to: { circular: true },
    },
    {
      name: 'game-runtime-no-ui-or-three',
      comment:
        'game-runtime is framework-agnostic: React/TanStack/Radix/three are never imported directly (the renderer is injected through a port).',
      severity: 'error',
      from: { path: '^packages/game-runtime/' },
      to: { path: [FRAMEWORK_LIBS, 'node_modules/three/'] },
    },
    {
      name: 'game-runtime-no-renderer-or-apps',
      comment: 'game-runtime depends on a renderer port, never on renderer-three or apps.',
      severity: 'error',
      from: { path: '^packages/game-runtime/' },
      to: { path: '^(packages/renderer-three|apps)/' },
    },
    {
      name: 'protocol-types-no-runtime-imports',
      comment: 'protocol-types holds types/constants only: it imports nothing outside itself.',
      severity: 'error',
      from: { path: '^packages/protocol-types/src/' },
      to: { pathNot: '^packages/protocol-types/' },
    },
    {
      name: 'freenet-client-no-ui-or-renderer',
      comment: 'freenet-client is transport only: no UI, renderer, React or game layers.',
      severity: 'error',
      from: { path: '^packages/freenet-client/src/' },
      to: {
        path: [
          '^packages/(renderer-three|ui|game-runtime|world-client|chat-client)/',
          '^apps/',
          FRAMEWORK_LIBS,
          'node_modules/(three|zustand)/',
        ],
      },
    },
    {
      name: 'renderer-three-no-network',
      comment: 'The renderer never reaches into network clients, game runtime or React.',
      severity: 'error',
      from: { path: '^packages/renderer-three/src/' },
      to: {
        path: [
          '^packages/(freenet-client|world-client|chat-client|game-runtime)/',
          '^apps/',
          FRAMEWORK_LIBS,
        ],
      },
    },
    {
      name: 'packages-never-import-apps',
      comment: 'Packages (including ui view-models) never import from apps/*.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'packages-no-framework-ui-libs',
      comment: 'Only apps/web may use React/TanStack/Radix/Phosphor; packages stay framework-agnostic.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: FRAMEWORK_LIBS },
    },
    {
      name: 'cross-package-public-api',
      comment:
        'Packages import other packages only through their public entry (@freeworld/* or <pkg>/src/index.ts). TODO: flip to error once deep imports are removed.',
      severity: 'warn',
      from: { path: '^packages/([^/]+)/' },
      to: {
        path: '^packages/([^/]+)/',
        pathNot: ['^packages/$1/', '^packages/[^/]+/src/index\\.(ts|tsx|js)$', '^packages/[^/]+/package\\.json$'],
      },
    },
    {
      name: 'web-no-package-internals',
      comment: 'apps/web imports packages only through their public entry. TODO: flip to error.',
      severity: 'warn',
      from: { path: '^apps/web/' },
      to: {
        path: '^packages/[^/]+/',
        pathNot: ['^packages/[^/]+/src/index\\.(ts|tsx|js)$', '^packages/[^/]+/package\\.json$'],
      },
    },
    {
      name: 'features-isolated',
      comment: 'A feature imports another feature only through its index.ts public surface.',
      severity: 'error',
      from: { path: '^apps/web/src/features/([^/]+)/' },
      to: {
        path: '^apps/web/src/features/[^/]+/',
        pathNot: ['^apps/web/src/features/$1/', '^apps/web/src/features/[^/]+/index\\.(ts|tsx)$'],
      },
    },
    {
      name: 'shared-leaf-layer',
      comment: 'shared/ never imports entities, features, widgets, screens, routes or app.',
      severity: 'error',
      from: { path: '^apps/web/src/shared/' },
      to: { path: '^apps/web/src/(entities|features|widgets|screens|routes|app)/' },
    },
    {
      name: 'entities-layer-direction',
      comment: 'entities never import features, widgets, screens, routes or app.',
      severity: 'error',
      from: { path: '^apps/web/src/entities/' },
      to: { path: '^apps/web/src/(features|widgets|screens|routes|app)/' },
    },
    {
      name: 'features-layer-direction',
      comment: 'features never import widgets, screens, routes or app.',
      severity: 'error',
      from: { path: '^apps/web/src/features/' },
      to: { path: '^apps/web/src/(widgets|screens|routes|app)/', pathNot: '^apps/web/src/app/runtime\\.tsx$' },
    },
    {
      name: 'widgets-layer-direction',
      comment: 'widgets never import screens, routes or app.',
      severity: 'error',
      from: { path: '^apps/web/src/widgets/' },
      to: { path: '^apps/web/src/(screens|routes|app)/', pathNot: '^apps/web/src/app/runtime\\.tsx$' },
    },
    {
      name: 'screens-layer-direction',
      comment: 'screens never import routes or app.',
      severity: 'error',
      from: { path: '^apps/web/src/screens/' },
      to: { path: '^apps/web/src/(routes|app)/', pathNot: '^apps/web/src/app/runtime\\.tsx$' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    includeOnly: [
      '^(packages|apps)/',
      'node_modules/(react|react-dom|three|zustand|radix-ui|@radix-ui|@tanstack|@phosphor-icons)/',
    ],
    exclude: { path: '(^|/)(dist|target|\\.turbo)/|\\.d\\.ts$|routeTree\\.gen\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx', '.json'],
    },
  },
}
