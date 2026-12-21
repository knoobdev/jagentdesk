# Building releases

`.github/workflows/release.yml` runs on every semver tag (`v*.*.*`) and on manual dispatch. It builds the
desktop apps (macOS / Windows / Linux), an Android APK and an unsigned iOS IPA, and attaches them to the
GitHub release. To cut one:

```bash
# set "version" in the root package.json, then sync every workspace:
npm run version:sync-internal
git tag v0.13.0-beta.2
git push origin main --tags
```

The native build number follows from the version (`major × 1,000,000 + minor × 1,000 + patch`, so
0.10.0 is 10000). To re-cut only the Android APK, iOS IPA or Apple Silicon build of an existing release,
run the **Release** workflow manually with `tag` set and `only` set to `android`, `ios` or `macos-arm64`.
