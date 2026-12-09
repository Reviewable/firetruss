# Certification of a superseded sign-in

Two Chrome tabs shared a Firebase Auth emulator session. One tab held certification of the first sign-in while the other tab signed the same UID in again. Once released, the delayed certification saw the first sign-in's extras were gone. Both tabs kept the second sign-in with the companion worker change.

```json
{
  "differentSignIns": true,
  "delayedRefusal": "missingExtra",
  "writerKeptSecond": true,
  "peerAcceptedSecond": true,
  "writerEvents": [
    "accepted",
    "accepted"
  ],
  "peerEvents": [
    "held",
    "refused",
    "accepted"
  ]
}
```

## A sign-in queued behind another tab

Two Chrome tabs signed the same UID in with different sign-in IDs. The second tab's request reached the shared worker while the first request was paused. The second tab refused the first identity and accepted its own.

Before this revision

```json
{
  "sameUid": true,
  "differentSignIns": true,
  "firstTabOutcome": "accepted",
  "queuedTabOutcome": "AUTH_REJECTED",
  "queuedTabPublishedOwnSignIn": true
}
```

With this revision

```json
{
  "sameUid": true,
  "differentSignIns": true,
  "firstTabOutcome": "accepted",
  "queuedTabOutcome": "accepted",
  "queuedTabPublishedOwnSignIn": true
}
```

## A sibling interceptor installs a key after sign-out

A certification interceptor refused the candidate while a sibling waited. The other tab signed out. The sibling then installed a test key in FireCrypt and finished. The probe encrypted and decrypted a string with the shared worker's current configuration.

Before this revision

```json
{
  "keyAfterOtherTabSignedOut": "NO_KEY",
  "keyAfterLateInstallation": "usable",
  "keyAfterRefusalSettled": "usable",
  "workerSignedIn": false
}
```

With this revision

```json
{
  "keyAfterOtherTabSignedOut": "NO_KEY",
  "keyAfterLateInstallation": "usable",
  "keyAfterRefusalSettled": "NO_KEY",
  "workerSignedIn": false
}
```

The delayed tab counted calls to Reviewable's post-sign-out hook, which can release the encryption key. It then explicitly signed out.

```json
{
  "refusalTag": "missingExtra",
  "signOutHooksAfterStaleRefusal": 0,
  "signOutHooksAfterExplicitLogout": 1,
  "bothTabsSignedOut": true
}
```
