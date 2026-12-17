# 6310i operator-logo upload investigation

This document records the investigation behind the lab’s **experimental, unverified** upload introduced in version 0.1.7. The implementation is not a capture of LogoManager and has not been tested on a phone. See the README for precautions and the actual workflow; this document is not a safety guarantee.

## Evidence from this user's phone

- The phone identifies as NPL-1 V 5.10. The user confirmed LogoManager 1.3.2, using the DAU-9P, uploaded a logo that appeared on the 6310i. That establishes capability, not the command or format LogoManager used.
- The lab read a 72 × 14 operator-logo response with a 144-byte size field and four additional bytes in the assembled reply. Its preview matched the phone's displayed logo. This verifies the decoding of that example, not how it was written or what the extra bytes mean.
- After approximately 15–18 seconds idle, three manual reads succeeded with the lab's opt-in wake-before-read. Two later manual logo reads also succeeded after roughly 38 and 92 seconds idle. These observations do not verify IMEI reads with the option, arbitrary idle periods, or writes.
- A logo's MCC/MNC is its association, not proof of the network on which the phone is currently registered.

## Published implementation

The following observations are from gnokii revision [`93c43615e201e482e6326e24418363fe693b44b6`](https://github.com/pkot/gnokii/tree/93c43615e201e482e6326e24418363fe693b44b6); they are not a capture of LogoManager or proof of this phone's behavior:

- [`NK6510_IncomingNetwork` and `SetOperatorBitmap`](https://github.com/pkot/gnokii/blob/93c43615e201e482e6326e24418363fe693b44b6/common/phones/nk6510.c) associate logo setting with message type `0x0a`, request subtype `0x25` and reply subtype `0x26`. The code marks `0x26` as set OK, but neither that reply nor a transport ACK by itself proves that the right image was stored or displayed.
- The same driver defaults operator-logo dimensions to **78 × 21** and only changes to **72 × 14** for a different model, `NHM-7`, in its initialization. Its set routine checks the driver dimensions before sending. Our physical NPL-1 returned a 72 × 14 *read* response: this does **not** establish that the driver can write 72 × 14 on NPL-1, or that an 78 × 21 write would be appropriate for this phone.
- For its `GN_BMP_NewOperatorLogo` format, gnokii's [bitmap code](https://github.com/pkot/gnokii/blob/93c43615e201e482e6326e24418363fe693b44b6/common/gsm-bitmaps.c) packs vertical eight-pixel bands, least-significant bit at the top. That interpretation matched the user's one read-back example; using it for a write remains unverified.
- The example setter derives two-digit MNC bytes from five decimal digits. It treats `000 00` specially as a clearing operation. Any future UI must prevent accidental clear, validate the network code and avoid guessing three-digit MNC support from this implementation.
- gnokii's [F-Bus sender](https://github.com/pkot/gnokii/blob/93c43615e201e482e6326e24418363fe693b44b6/common/links/fbus.c) splits longer messages into parts; its [F-Bus header](https://github.com/pkot/gnokii/blob/93c43615e201e482e6326e24418363fe693b44b6/include/links/fbus.h) sets the content limit to 120 bytes. The original lab read-request method sends one frame. Version 0.1.7 adds a separate two-fragment upload sender with per-frame ACK gating; its tests use synthetic frames and do not establish real-phone pacing or ACK behavior.

## Offline multipart model

`research/offline-multipart.cjs` is an offline-only model, excluded from the installed app. It produces synthetic frames for tests, has no serial-port access and is not integrated with the lab's phone transport. Its tests use a synthetic message type and payload, not an upload or delete request.

The model splits up to three frames at 120-byte boundaries and exercises frame countdown, sequence wrap, checksums, address and ACK matching, and abort-without-retry. Its one-frame-at-a-time ACK gate is a proposed safety experiment: **gnokii's referenced sender does not establish that the phone requires this gating**. The model assumes an already-initialised session and does not handle gnokii's initial `0x20` flag. It has no real timeouts, serial errors, pacing or application-response verification. An old matching ACK cannot be distinguished from a current one, and `frames_acknowledged` is not upload success. The installed sender uses a similar experimental ACK gate, but requires independent review and physical verification.

## Remaining verification and precautions

1. Establish which dimensions, request and response the target NPL-1 actually uses. A LogoManager trace, if available and safely redacted, could help; do not share IMEI, phonebook, SMS or unrelated raw frames. A trace is sensitive, can include identifiers, and should not be committed.
2. Independently test and review bounded multipart transmission and strict response handling. Timeouts, errors or an ACK alone must be reported as **unknown**, not success; never blindly retry a write.
3. Design an explicit upload confirmation, reject clear/delete requests and unsupported network codes, and make the target network and replacement risk visible. Prepare a way to restore the user's known-good logo with LogoManager before the first hardware write.
4. Only with the user's explicit agreement, test a controlled write on the 6310i, read back the stored bitmap and network, and have the user check the phone display. A reply or read-back alone does not establish what is displayed on the registered network.

The lab now permits an explicitly confirmed experimental write despite these open questions. They are not a claim that a particular write is safe or functional.
