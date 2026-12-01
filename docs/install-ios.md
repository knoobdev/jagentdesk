# Installing the iOS app (IPA) with Sideloadly

The iOS build ships as an unsigned `.ipa`, so you install it on a real iPhone or iPad signed with your own
Apple ID. **Sideloadly** signs the IPA and installs it over USB.

1. **Install Sideloadly** from `sideloadly.io` (macOS and Windows). On Windows install **iTunes** and
   **iCloud** (the Apple.com versions, not the Microsoft Store ones) first so the device is detected.
2. **Connect your device** over USB, unlock it and tap **Trust** on "Trust This Computer?".
3. **Load the IPA:** drag the JAgentDesk `.ipa` onto the Sideloadly window.
4. **Enter your Apple ID** in the **Apple Account** field. A free Apple ID works for **7 days**; a paid
   **Apple Developer** account signs it for a year.
5. **Click Start.** With two-factor authentication, Sideloadly asks for an **app-specific password** —
   create one at `appleid.apple.com` (Sign-In and Security → App-Specific Passwords). Wait for **"Done"**
   in the log.
6. **Trust the developer on the device:** **Settings → General → VPN & Device Management** (older iOS:
   **Profiles & Device Management**) → your Apple ID under **Developer App** → **Trust**. Then launch
   JAgentDesk.

> The device must be online the first time you trust the certificate. Free Apple IDs allow only a few
> sideloaded apps and expire after 7 days — run Sideloadly again to refresh the signature.
