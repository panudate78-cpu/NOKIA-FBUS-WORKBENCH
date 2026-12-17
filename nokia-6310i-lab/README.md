# Nokia 6310i Lab (experimental)

A **separate** Electron companion for cautious Nokia 6310i (NPL-1) experiments, including an unverified operator-logo upload. It does not modify the original Nokia F-Bus Workbench source, installation or data. It has a different application ID, installer name and `%APPDATA%\Nokia 6310i Lab` data directory.

## Build on Windows 11

Install Node.js, then in a terminal from the repository root:

```bat
cd nokia-6310i-lab
npm ci
npm test
npm run dist
```

The NSIS installer appears under `nokia-6310i-lab\dist`. Run the installer named **Nokia 6310i Lab**, not the original workbench installer. Use the default separate installation directory; if you choose a custom directory, do **not** choose the original workbench's directory. The existing workbench remains the place to use the 5110/7110.

To run without building an installer, use `npm start` from this directory. Close the other workbench first so it releases the COM port. Connect and power on the phone, click **Select port & identify**, and choose the cable's COM port shown in Windows Device Manager. DAU-9P has previously communicated with this user's 6310i; DLR-3P has not yet been confirmed. If identification times out, close the port and try restarting the phone. The bootstrap version request may not answer repeatedly.

## Experimental logo upload (version 0.1.7)

**This upload has not been tested on a phone.** Both 72 × 14 write dimensions and multipart sending are unverified; it may change or erase the saved logo. Keep the original logo backup and LogoManager/cable available to restore it. The gnokii driver normally expects 78 × 21 for this phone family, despite this phone returning a 72 × 14 read. There is no guarantee the proposed write works or is safe.

1. Close LogoManager, connect and identify the NPL-1. Consider reading the current logo first. If the phone has been idle, the existing **Wake before manual reads** option can also wake before the post-upload read-back; it does not wake before the write.
2. Select a PNG/JPEG/BMP image or a 72 × 14 NOL/NLM/OTA/OTB operator-logo file. Images are stretched to 72 × 14 and thresholded to black and white. Review the preview; blank logos are rejected. Files are prepared locally.
3. Enter the intended three-digit MCC and **two-digit** MNC (e.g. `234 10` for Cellnet/O2 UK). This code is not detected from the phone. Three-digit MNCs, MCC 000 and clear/delete are not supported.
4. Acknowledge the backup warning, choose **Upload logo…**, and review the final confirmation and network. Only **Confirm upload** starts the write. Cancel sends nothing. The app sends at most two fragments once, stopping on a missing matching ACK; there are no automatic write retries.
5. The app attempts one read-back after the write attempt, even when it was not confirmed. A matching read-back only means the returned bitmap and network match the request; the same logo might already have been stored. An ACK or set reply is not proof of a write. **Check the physical phone display.** A timeout, error, failed read-back or mismatch means the state is uncertain: inspect the phone and use your backup to restore if needed, rather than repeatedly uploading.

ACK gating and 72 × 14 writes have synthetic tests only. Late frames or replies can be mistaken for current ones, and no hardware success is claimed. A logo may not display if its network association differs from the registered network.

## Scope and limitations

- Sends a paced F-Bus wake preamble, version request, frame acknowledgements and, only after NPL-1 identification and a button click, IMEI or operator-logo read requests. Experimental uploads require the separate confirmation described above. No explicit logo delete, unlock, counter reset, service command or automatic keep-alive is implemented.
- **Run idle test** is opt-in: it re-identifies the NPL-1, requests the logo immediately, then after 1, 3 and 5 second gaps measured from the previous reply. It counts checksum-checked, matching replies even if the logo cannot be decoded, and stops on a failed request without retrying. Matching replies are not proof of valid logo data. It reports actual gaps. Stop cancels a pending wait; an in-progress request finishes or times out. Other controls are disabled while it runs. One successful run does not establish long-term reliability or explain a failure.
- **Run recovery test** is a separate opt-in experiment: re-identify, read a baseline, wait 5 seconds, then read again. If that request times out, send a paced wake-only preamble and read once. Only if that also times out, re-identify and try one final read. At most four logo requests; unrelated errors or a failed baseline stop the test. Stop cancels a pending wait and prevents any next operation, but an in-progress operation must finish or time out. Other controls are disabled during the test. There is no background keep-alive or automatic recovery outside the test.
- The user ran the recovery test three times on their 6310i: all three 5-second-gap reads timed out, then all three received a matching reply after the wake-only step. A later manual retry without wake also timed out, but used different timings. A late reply to an earlier request can match a subsequent request: the logo-response subtype does not provide a verified request identifier. These observations do **not** prove what caused recovery or establish long-term stability.
- **Wake before manual reads** is experimental and off each time the app starts. Once selected, it sends one paced wake preamble before each manual IMEI or logo read and before the upload read-back, without re-identification or retries. If the preamble fails, the read is not sent. Selecting the option itself sends nothing. It does not affect the controlled idle or recovery tests, and creates no background traffic. The user confirmed three successful manual logo reads with the option after roughly 15–18 seconds idle, and two more after roughly 38 and 92 seconds; IMEI reads with it and longer-term reliability remain unverified.
- If a matching logo reply cannot be decoded, only its body length, dimensions, declared size and available bitmap-byte count are reported to help diagnose the layout. No raw bytes, network code, IMEI or image data are logged.
- An ACK alone is not a successful read. A timeout or malformed reply means the phone's state is unknown, not that its logo is empty. An empty-logo response refers only to the requested location.
- IMEI is not saved or included in the activity log. Compare it privately with `*#06#`; redact it before sharing screenshots. The app has no raw monitor.
- Bitmap data and IMEI parsing follow gnokii's 6510-family layout and the earlier workbench experiment. The user confirmed NPL-1 identification and an empty-logo reply with version 0.1.0 on a physical 6310i; the idle test in 0.1.1 did not run because its script was missing from the page. Version 0.1.2 loaded the test, but the user's immediate logo response was rejected as an unrecognised bitmap layout. Version 0.1.3 reported matching replies after immediate, 1-second and 3-second intervals, with no matching reply after a 5-second interval. Those replies reported a 72×14 bitmap with a 144-byte size field and four additional bytes after it. Version 0.1.4 decodes that size using gnokii's vertical-band layout and leaves the extra bytes uninterpreted; the user confirmed its preview matches the logo on their physical phone. This confirms that example, not every possible logo. The cause of the timeout and long-term connection stability remain unverified. No ongoing traffic is sent to keep the connection alive.
- Tests use synthetic data unless noted, not a comprehensive hardware simulator. Serial framing, multipart responses, cable and driver behavior still need real-world validation.

Protocol references: [gnokii nk6510 driver](https://github.com/pkot/gnokii/blob/master/common/phones/nk6510.c), [gnokii bitmap handling](https://github.com/pkot/gnokii/blob/master/common/gsm-bitmaps.c), and [gnokii F-Bus transport](https://github.com/pkot/gnokii/blob/master/common/links/fbus.c). See [operator-logo upload research](docs/operator-logo-upload-research.md) for open questions and protocol references.
