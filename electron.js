const { app, BrowserWindow } = require("electron");

app.commandLine.appendSwitch("disable-serial-blocklist");

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const ses = win.webContents.session;

  // Handle navigator.serial.requestPort()
  ses.on("select-serial-port", (event, portList, webContents, callback) => {
    event.preventDefault();

    console.log("========== SERIAL PORTS ==========");
    console.log(portList);

    // Look for FTDI first
    const ftdi = portList.find((port) => {
      return (
        port.vendorId === "0403" ||
        port.vendorId === 0x0403
      );
    });

    if (ftdi) {
      console.log("Auto-selected FTDI:", ftdi);
      callback(ftdi.portId);
      return;
    }

    // Fall back to first available port
    if (portList.length > 0) {
      console.log("Auto-selected first port:", portList[0]);
      callback(portList[0].portId);
      return;
    }

    console.log("No serial ports available");
    callback("");
  });

  ses.setPermissionCheckHandler((webContents, permission) => {
    if (permission === "serial") {
      return true;
    }
    return true;
  });

  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType === "serial") {
      return true;
    }
    return true;
  });

  

  win.loadURL("https://www.google.com");
}

app.whenReady().then(() => {
  createWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});