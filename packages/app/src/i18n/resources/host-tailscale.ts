// Strings for Settings → Host → Tailscale (spec 15.12), under `hostTailscale.*`. Every locale
// spreads this English tree until it ships native translations.
export const hostTailscaleStrings = {
  // A product name, the same in every language.
  title: "Tailscale",
  offline: "Connect to this host to see its Tailscale status",
  updateHost: "Update this host to see its Tailscale status here.",
  rows: {
    status: "Status",
    nodeName: "Node name",
    nodeNameHint: "The name this machine shows under in your Tailscale admin console",
    magicDnsName: "MagicDNS name",
    magicDnsOff: "MagicDNS is off for this tailnet",
    tailnetAddress: "Tailnet address",
    tailnet: "Tailnet",
    account: "Account",
  },
  chips: {
    signed_out: "Signed out",
    needs_login: "Waiting for sign-in",
    starting: "Starting",
    running: "Running",
    needs_machine_auth: "Waiting for approval",
    stopped: "Stopped",
  },
  hints: {
    signed_out: "Sign in to Tailscale so other devices can reach this workstation.",
    needs_login: "Finish signing in from the browser window that just opened.",
    starting: "Connecting to your tailnet.",
    running: "This host is reachable at the address below.",
    needs_machine_auth:
      "Your Tailscale admin has to approve this machine before it can join the tailnet.",
    stopped: "Tailscale is signed in but turned off for this host.",
    nodeRemoved: "This machine was removed from your tailnet. Sign in again to rejoin.",
  },
  remoteUnavailable: "Remote access is unavailable. The app on this machine still works.",
  actions: {
    signIn: "Sign in",
    signInHint: "Sign in to Tailscale so other devices can reach this workstation.",
    cancel: "Cancel",
    signOut: "Sign out",
    signOutHint: "This host leaves your tailnet until you sign in again.",
    start: "Start",
    copy: "Copy",
  },
  signOutDialog: {
    title: "Sign out of Tailscale?",
    message:
      "{{hostLabel}} leaves your tailnet and cannot be reached from your other devices until you sign in again. Paired devices stay paired.",
    confirm: "Sign out",
    cancel: "Cancel",
  },
  errors: {
    localChannelRequired: "Sign in and sign out of Tailscale on the host itself.",
  },
  // The host page's Connections switch, under "Enable relay" (15.12, 2026-12-07).
  switch: {
    label: "Enable Tailscale",
  },
};
