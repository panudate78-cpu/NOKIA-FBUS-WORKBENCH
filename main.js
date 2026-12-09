const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  // The order of this list is not stable: Bluetooth ports can precede the
  // USB adapter. Ask the user instead of silently opening the first entry.
  win.webContents.session.on(
    'select-serial-port',
    (event, portList, webContents, callback) => {
      event.preventDefault();
      if (!portList || portList.length === 0) {
        callback('');
        return;
      }

      const labels = portList.map((port) => {
        const name = port.portName || 'Unknown port';
        return port.displayName && port.displayName !== name
          ? `${name} — ${port.displayName}`
          : name;
      });
      dialog.showMessageBox(win, {
        type: 'question',
        title: 'Select serial port',
        message: 'Choose the port for your Nokia cable',
        detail: 'On Windows, select the USB Serial Port COM number shown in Device Manager. Do not choose a Bluetooth port.',
        buttons: [...labels, 'Cancel'],
        cancelId: labels.length,
        noLink: true,
      }).then(({ response }) => {
        callback(portList[response]?.portId || '');
      }).catch((error) => {
        console.error('Could not display serial port selection:', error);
        callback('');
      });
    }
  );

  // Grant session permissions for Web Serial API
  win.webContents.session.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'serial';
  });

  win.webContents.session.setDevicePermissionHandler((details) => {
    return details.deviceType === 'serial';
  });

  // RESOLVE PATH VIA app.getAppPath() FOR PORTABLE EXE SUPPORT
  const indexPath = path.join(app.getAppPath(), 'out', 'index.html');
  win.loadFile(indexPath);
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});