import { lazy, Suspense, type ComponentType, type ReactNode } from "react";

/**
 * A component whose code loads the first time it renders (spec 47.1 "load when needed"). Pass an
 * `import()` of its module so Metro's web export moves that module to its own chunk: the startup
 * bundle then carries only this wrapper. Native bundles still include the module, but it is not
 * evaluated until the component first renders. A module that something else imports statically
 * stays in the startup bundle, so import such modules only through here.
 *
 * Built-in plugins register screens, left panels, settings sections and inspector tabs this way
 * (`lazyBuiltin` in the host API). Keep everything that must work before a surface opens
 * (destinations, routes, stores read by `route()`, host mounts, composer items, timeline rows)
 * on static imports.
 */
export function lazyComponent<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: ReactNode = null,
): ComponentType<P> {
  const Loaded = lazy(async () => ({ default: await load() }));
  function LazyComponent(props: P) {
    return (
      <Suspense fallback={fallback}>
        <Loaded {...props} />
      </Suspense>
    );
  }
  return LazyComponent;
}
