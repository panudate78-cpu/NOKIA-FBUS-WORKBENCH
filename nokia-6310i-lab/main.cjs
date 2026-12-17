const { app, BrowserWindow, dialog } = require('electron');
const path = require('node:path');

// This is a separate application, not an update to Nokia F-Bus Workbench.
app.setName('Nokia 6310i Lab');
app.setPath('userData', path.join(app.getPath('appData'), 'Nokia 6310i Lab'));
if (process.platform === 'win32') app.setAppUserModelId('com.nokia.fbus6310ilab');

function createWindow() {
  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 720,
    minHeight: 600,
    title: 'Nokia 6310i Lab — experimental',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  const session = win.webContents.session;
  session.on('select-serial-port', (event, ports, _contents, callback) => {
    event.preventDefault();
    if (!ports || !ports.length) return callback('');
    const labels = ports.map((port) => {
      const name = port.portName || 'Unknown port';
      return port.displayName && port.displayName !== name ? `${name} — ${port.displayName}` : name;
    });
    dialog.showMessageBox(win, {
      type: 'question',
      title: 'Select the 6310i cable',
      message: 'Choose the USB serial port for your Nokia cable',
      detail: 'Choose the COM port shown in Windows Device Manager, not a Bluetooth port.',
      buttons: [...labels, 'Cancel'],
      cancelId: labels.length,
      noLink: true,
    }).then(({ response }) => callback(ports[response]?.portId || ''))
      .catch(() => callback(''));
  });
  session.setPermissionCheckHandler((_contents, permission) => permission === 'serial');
  session.setDevicePermissionHandler((details) => details.deviceType === 'serial');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  void win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
