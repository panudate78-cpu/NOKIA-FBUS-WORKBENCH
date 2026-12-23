# Nokia F-Bus Workbench

A desktop workbench for communicating with some classic Nokia DCT-3 phones using an F-Bus cable. It includes an operator-logo editor and tools for reading phone information, phonebook entries and messages. Support varies by phone, firmware and cable; **not every feature has been verified on every model**.

> **Before you start:** Back up anything you want to keep. Uploading, deleting, resetting or sending service commands can change or erase phone data. Some operations and their results are experimental. A transport ACK or an on-screen success message does not by itself prove that a phone stored or displayed the intended result. Use the tools only on devices you are authorised to work with.

The original workbench lives at the **repository root**. The [Nokia 6310i Lab](nokia-6310i-lab/README.md) is a separate experimental companion; its installer, settings and instructions are different. **Do not use the original DCT-3 workbench as a 6310i upload tool.** The Lab's 6310i upload is also experimental and has not yet been confirmed to work on a phone.

## Hardware and compatibility

- Windows 11 is the environment used by the maintainer. Other platforms and hardware configurations have not been equally tested.
- A powered-on compatible Nokia phone, a **DAU-9P F-Bus cable** suitable for that phone, and a USB-to-serial adapter with an installed Windows driver. A USB cable or an adapter alone is not necessarily an F-Bus cable.
- On Windows, find the adapter's **COM port** in Device Manager → **Ports (COM & LPT)**. Close LogoManager or any other program using that port before connecting.
- The maintainer has used the workbench with a **Nokia 7110 (NSE-5)**, including displaying an uploaded operator logo, and a **Nokia 5130 (NSK-1)**. Other DCT-3 models and particular functions may behave differently; do not assume compatibility based on the connector alone.

## Get the original workbench

There is currently **no prebuilt GitHub release** for this project. To make a Windows installer, build from source as follows. This requires an internet connection for npm dependencies and Electron build downloads.

### Build on Windows 11

1. Install [Node.js](https://nodejs.org/) **20.9 or newer** (a current supported LTS version is recommended) and [Git](https://git-scm.com/). Open PowerShell.
2. Choose a parent folder where you want a new checkout. Then run:

   ```powershell
   git clone https://github.com/panudate78-cpu/NOKIA-FBUS-WORKBENCH.git
   cd NOKIA-FBUS-WORKBENCH
   npm ci
   npm run dist
   ```

   Run these commands from the original repository root, **not** from `nokia-6310i-lab`. If a command fails, stop and resolve the error before continuing. `npm ci` installs the versions recorded in the lockfile; `npm run dist` creates a production build and invokes Electron Builder.
3. Look in the root **`dist`** folder and run the **Nokia F-Bus Workbench** Windows setup executable. The installer is separate from the 6310i Lab. Do not pick the Lab's installer or install either app into the other's directory.

After installing, launch **Nokia F-Bus Workbench** from Windows. You do not need a browser tab or a localhost address to use the installed desktop app. Node and Git are needed for building, not for running the installed application. The repository does not define an `npm start` script for the original workbench.

## How to use

### Connect and identify

1. Charge and switch on the phone. Attach the correct phone cable and USB-to-serial adapter. Close any other app that may have opened its COM port.
2. Open **Nokia F-Bus Workbench**. In the **Link** tab, choose the appropriate **Phone family**: `7110 / 6210 / 6250` for a 7110, or `DCT3 61xx / 51xx / 33xx` for the relevant classic models. Leave the other settings at their defaults initially: **115200**, 8 data bits, no parity, 1 stop bit, **DTR high** and **RTS low**.
3. Click **Select port & open**. Choose the adapter's COM port from the dialog, not a Bluetooth port. The app attempts a wake and identification after opening the port.
4. Check the **Identity** tab for the model and firmware. If necessary, use **Read version**. Identification and an open port are not a guarantee that every feature supports your phone.
5. When finished, return to **Link** and click **Close port** before disconnecting the cable or using another program.

### Work with an operator logo

1. Connect and identify the phone as above. Open **Logo Studio** and choose **Operator** under **Logo type**. The editor dimensions depend on the identified model.
2. Use **Upload image or .nol / .ngg** to load a suitable image or supported Nokia logo file, or draw in the pixel grid. Check the preview and select the intended **Network** (MCC/MNC). A logo associated with a different network may not appear on the phone.
3. Save a backup of any logo you need to keep using a known-working method before writing. Confirm you are using the correct handset and network; an upload can replace existing content. Click **Upload operator logo** only when you are ready.
4. Check the result in **Read back**, if the phone supports it, and inspect the actual phone display. The preview, an ACK, a success message or even a matching read-back alone does not establish that the phone displays the intended logo. If the result is uncertain, stop and investigate rather than repeatedly writing.

The **Clear all** and other delete/reset actions can erase phone content; read their warnings carefully. Ringtones, phonebook and SMS are available in their respective tabs, but successful operation depends on the handset and firmware. Some features send changes to the phone and may not be reversible.

## Troubleshooting and privacy

- **No port listed:** Check the adapter driver, physical connections and Windows Device Manager. Verify that the cable is appropriate for the phone and that no other program owns the COM port.
- **Port opens but no phone reply:** Check the selected family and default line settings, the phone's power and cable contacts. Close the port and, if needed, restart the phone before trying identification again. A timeout or echo alone is not proof of a successful operation.
- **Logo does not display:** Check that the network code and phone are correct, use **Read back** where supported, and inspect the handset. Do not assume the phone saved the logo because the app sent it.
- **Sharing diagnostics:** The app can retain session information and raw frames locally. Screenshots, exported logs and raw frames may contain IMEI, phone numbers, SMS, phonebook entries or other private data. Remove identifiers and entire sensitive raw frames before posting; if you cannot confidently redact them, do not share them publicly.

## Optional resources

- [Provider logos archive](https://github.com/user-attachments/files/36104746/Provider.logos.zip) — separate download; logo files are not bundled in this repository.
- [Nokring tunes list](https://microblocks.fun/mbtest/NokringTunes.txt) — external RTTTL resource.
- [Open an issue](https://github.com/panudate78-cpu/NOKIA-FBUS-WORKBENCH/issues) with the phone model, cable, operating system and a description of the issue. Do not post private information or unredacted raw traces.

## License

The earlier README described the project as MIT, but the repository does not currently contain a standalone license file. Contact the repository owner to clarify use and redistribution terms until the license text is added.

## Screenshots

<img width="1481" height="986" alt="Nokia F-Bus Workbench screenshot" src="https://github.com/user-attachments/assets/2a0c46e2-6161-45a6-88fc-e6f12d572410" />
<img width="1301" height="891" alt="Nokia F-Bus Workbench screenshot" src="https://github.com/user-attachments/assets/543dbf0e-9493-4245-9293-07a432bc36ad" />
<img width="1315" height="846" alt="Nokia F-Bus Workbench screenshot" src="https://github.com/user-attachments/assets/61b8e86e-ced3-4629-8a65-0d800e54f180" />
<img width="1295" height="625" alt="Nokia F-Bus Workbench screenshot" src="https://github.com/user-attachments/assets/17bbeb1b-e847-47db-abdc-d5c7c4fb61b0" />
