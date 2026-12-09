# Nokia FBUS Workbench

A modern, cross-platform Electron desktop suite for communicating with classic **Nokia DCT-3** mobile phones over a serial **DAU-9P (FBUS)** cable.

Built from scratch to replace legacy Windows 98/XP utilities like *LogoManager* and *NokTool* on modern operating systems using standard USB-to-RS232 adapters.

---

## Features

* **1. Link & FBUS Monitor:** Automated paced `0x55` wake-up burst (`16 × 0x55` spaced 4 ms apart at `115200 8N1` with `DTR=1, RTS=0`), live frame decoding, echo filtering, and sequence-number deduplication.
* **2. Identity:** Multi-route handset identification (`0x1B` repeatable routes with automatic fallback to `0x40/0xC8 0x01` and one-shot `0xD1` bootstrap) with raw hex inspection.
* **3. PM / EEPROM Read:** Safe, read-only `0x40` service/factory memory dump (IMEI, product code, production serial, hardware/COBBA/ASIC versions, PPM pack, PPS bits, and SIM lock counters) with JSON export.
* **4. Security:** NokTool-style SP-lock status & attempt counter reader (`NCK`, `NSCK`, `SPCK`, `CCK`), 7110/DCT-3 security code reader (`0x7A / EE 1C`), NetMonitor (`0x7E`) toggle, and UI/counter reset tools.
* **5. Phonebook:** Family-aware reader supporting both `7110 / 6210 / 6250` tagged UCS-2 sub-blocks (`0x03 / 0x0107`) and classic DCT-3 flat 8-bit records (`00 01 00 07`), with local database save and CSV export.
* **6. SMS:** Raw GSM 03.40 TPDU sender (`0x02`) and folder reader (`0x14`) with 7-bit GSM septet packing, SMSC configuration, and delivery report support.
* **7. Operator Logo Studio:** Pixel editor with live idle-screen preview (`96×65` for 7110 `78×21` logos and `84×48` for standard `72×14` DCT-3 logos), threshold image importer, and `.nol`, `.ngg`, `.nlm`, and OTA hex import/export.
* **8. Ringtones:** Built-in RTTTL compiler with live Web Audio browser preview, `.ott` / `.nrt` binary import, and direct user-slot writing over FBUS.
* **9. Command Templates:** Editable FBUS frame templates with live payload placeholders (`{BITMAP}`, `{NETCODE}`, `{RINGTONE}`, etc.) for testing and reverse-engineering new firmware variants.
* **10. History:** Persistent session-by-session frame recorder with TX/RX byte telemetry and one-click trace export.

---

## Tested Hardware & Handsets

* **Cable:** Standard Nokia **DAU-9P** serial cable connected via a USB-to-RS232 adapter (`115200 baud`, `DTR=1`, `RTS=0`).
* **Verified Handsets:**
  * **Nokia 7110 (`NSE-5`)** — Tested on `V 04.88` (Full support across all 10 tabs)
  * **Nokia 5130 (`NSK-1`)** — Early DCT-3 bootstrap, identity, logos, and ringtones verified

> **Have another DCT-3 phone?** Models like the **3210, 3310, 3330, 5110, 6110, 6150, 6210, and 8210** also use the DAU-9P interface. Feel free to run the Identity route prober, export a session log from the **History** tab, and open an Issue or Pull Request!

---

## Bundled Extras

* **`/logos`:** A collection of classic `.nol`, `.ngg`, and `.nlm` operator and group graphics ready to load straight into **Operator Logo Studio**.
* **Ringtones:** Looking for more RTTTL melodies? Browse classic RTTTL archives online (link in `/ringtones/README.md`) and paste them straight into the **Ringtones** tab.

---

## Getting Started

### Prerequisites
* [Node.js](https://nodejs.org) (v18 or newer)
* A USB-to-Serial adapter (`FTDI`, `Prolific`, or `CH340`) + Nokia DAU-9P cable

### Installation & Run
```bash
git clone https://github.com<your-username>/nokia-fbus-workbench.git
cd nokia-fbus-workbench
npm install
npm start
```

---

## Contributing

Contributions, bug reports, and FBUS frame captures from other DCT-3 models are very welcome:
1. Connect your handset and run **Probe every identify route** on the **Identity** tab.
2. Copy your trace from the **History** tab (make sure to scrub your IMEI or personal phone numbers if sharing publicly).
3. Open a GitHub Issue with your phone model (`*#0000#` string) and trace, or submit a PR with updated **Command Templates**.

## License

MIT
[Provider logos.zip](https://github.com/user-attachments/files/36104746/Provider.logos.zip)
https://microblocks.fun/mbtest/NokringTunes.txt
<img width="1481" height="986" alt="Screenshot 2026-12-09 152051" src="https://github.com/user-attachments/assets/2a0c46e2-6161-45a6-88fc-e6f12d572410" />
<img width="1301" height="891" alt="Screenshot 2026-12-09 153336" src="https://github.com/user-attachments/assets/543dbf0e-9493-4245-9293-07a432bc36ad" />
<img width="1315" height="846" alt="Screenshot 2026-12-09 153156" src="https://github.com/user-attachments/assets/61b8e86e-ced3-4629-8a65-0d800e54f180" />
<img width="1295" height="625" alt="Screenshot 2026-12-09 153353" src="https://github.com/user-attachments/assets/17bbeb1b-e847-47db-abdc-d5c7c4fb61b0" />

