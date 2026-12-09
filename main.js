const { app, BrowserWindow } = require('electron');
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

  // Handle Web Serial device selection automatically
  win.webContents.session.on(
    'select-serial-port',
    (event, portList, webContents, callback) => {
      event.preventDefault();
      if (portList && portList.length > 0) {
        callback(portList[0].portId);
      } else {
        callback('');
      }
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