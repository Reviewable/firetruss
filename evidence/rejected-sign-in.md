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

The delayed tab counted calls to Reviewable's post-sign-out hook, which can release the encryption key. It then explicitly signed out.

```json
{
  "refusalTag": "missingExtra",
  "signOutHooksAfterStaleRefusal": 0,
  "signOutHooksAfterExplicitLogout": 1,
  "bothTabsSignedOut": true
}
```
