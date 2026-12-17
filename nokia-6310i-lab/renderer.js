'use strict';

const $ = (id) => document.getElementById(id);
let link = null;
let busy = false;
let identity = null;

function log(kind, message) {
  const entry = document.createElement('li');
  entry.className = kind;
  entry.textContent = `${new Date().toLocaleTimeString()}  ${message}`;
  $('log').append(entry);
  while ($('log').children.length > 200) $('log').firstElementChild.remove();
  $('log').scrollTop = $('log').scrollHeight;
}

function update() {
  const open = Boolean(link?.isOpen);
  const identified = open && identity?.model === 'NPL-1';
  $('connect').disabled = busy || Boolean(link);
  $('disconnect').disabled = busy || !link;
  $('identify').disabled = busy || !open;
  $('readImei').disabled = busy || !identified;
  $('readLogo').disabled = busy || !identified;
  $('connection').textContent = open ? (identified ? 'NPL-1 identified' : 'Port open') : 'Port closed';
  $('dot').classList.toggle('open', open);
}

function resetIdentity() {
  identity = null;
  $('model').textContent = '—';
  $('version').textContent = '—';
  $('date').textContent = '—';
  $('imei').textContent = 'Not requested';
  $('logoStatus').textContent = 'Identify the phone to read its operator logo.';
  $('previewWrap').hidden = true;
}

function showError(error) {
  const message = error?.message || 'An unexpected error occurred.';
  $('message').textContent = message;
  log('warning', message);
}

async function run(task) {
  if (busy) return;
  busy = true;
  update();
  try { await task(); } catch (error) { showError(error); }
  finally { busy = false; update(); }
}

async function identify() {
  resetIdentity();
  update();
  $('message').textContent = 'Identifying phone…';
  const current = link;
  const result = await current.identify();
  if (current !== link || !current.isOpen) throw new Error('The port closed during identification.');
  identity = result;
  $('model').textContent = result.model;
  $('version').textContent = result.version;
  $('date').textContent = result.date;
  $('message').textContent = 'NPL-1 identified. You can request the IMEI or operator logo.';
  $('logoStatus').textContent = 'Ready to request the operator logo.';
  log('ok', 'NPL-1 identified.');
}

$('connect').addEventListener('click', () => run(async () => {
  if (!navigator.serial) throw new Error('Web Serial is unavailable in this Electron environment.');
  const port = await navigator.serial.requestPort();
  const current = new Nokia6310i.Fbus6310i(port, {
    log,
    onDisconnect: () => {
      if (link !== current) return;
      resetIdentity();
      $('message').textContent = 'Serial input stopped. Close the port before reconnecting.';
      update();
    },
  });
  link = current;
  try { await current.open(); } catch (error) { link = null; throw error; }
  await identify();
}));

$('disconnect').addEventListener('click', () => run(async () => {
  const current = link;
  if (current) await current.close();
  link = null;
  resetIdentity();
  $('message').textContent = 'Port closed.';
}));

$('identify').addEventListener('click', () => run(identify));
$('readImei').addEventListener('click', () => run(async () => {
  $('imei').textContent = 'Reading…';
  try {
    $('imei').textContent = await link.readImei();
    $('message').textContent = 'IMEI received. Compare privately with *#06# on the phone.';
    log('ok', 'IMEI received (not recorded in activity).');
  } catch (error) {
    $('imei').textContent = 'Unavailable';
    throw error;
  }
}));

$('readLogo').addEventListener('click', () => run(async () => {
  $('previewWrap').hidden = true;
  $('logoStatus').textContent = 'Reading operator logo…';
  try {
    const logo = await link.readLogo();
    if (logo.status === 'empty') {
      $('logoStatus').textContent = 'The phone returned an empty-logo response. This does not establish the contents of every possible slot.';
    } else {
      const ctx = $('preview').getContext('2d');
      ctx.fillStyle = '#c3df95';
      ctx.fillRect(0, 0, logo.width, logo.height);
      ctx.fillStyle = '#203a18';
      for (let y = 0; y < logo.height; y++) for (let x = 0; x < logo.width; x++) {
        if (logo.bits[y * logo.width + x] === '1') ctx.fillRect(x, y, 1, 1);
      }
      $('logoMeta').textContent = `${logo.width} × ${logo.height} · network ${logo.network}`;
      $('previewWrap').hidden = false;
      $('logoStatus').textContent = 'The phone returned a logo. Bitmap decoding is experimental.';
    }
    $('message').textContent = 'Operator-logo read completed.';
    log('ok', `Operator-logo response: ${logo.status}.`);
  } catch (error) {
    $('logoStatus').textContent = 'No usable logo response; the logo state is unknown.';
    throw error;
  }
}));

$('clearLog').addEventListener('click', () => { $('log').textContent = ''; });
update();
