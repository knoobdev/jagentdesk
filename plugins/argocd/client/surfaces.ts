// Everything this plugin loads when one of its surfaces first opens (spec 47.1). One module, so
// the web export puts these surfaces and the code they share in one chunk of their own.
export { ArgoCdInstancesScreen } from "./instances-screen";
export { ArgoCdAppsScreen } from "./apps-screen";
export { ArgoCdAppDetailScreen } from "./app-detail-screen";
export { SidebarArgoCdNav } from "./sidebar-argocd-nav";
