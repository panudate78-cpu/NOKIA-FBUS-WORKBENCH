'use strict';

const $ = (id) => document.getElementById(id);
let link = null;
let busy = false;
let identity = null;
let idleController = null;
let recoveryController = null;
let uploadBits = null;
let uploadConfirmation = null;

function log(kind, message) {
  const entry = document.createElement('li');
  entry.className = kind;
  entry.textContent = `${new Date().toLocaleTimeString()}  ${message}`;
  $('log').append(entry);
  while ($('log').children.length > 200) $('log').firstElementChild.remove();
  $('log').scrollTop = $('log').scrollHeight;
}

function update() {
  const locked = busy || Boolean(uploadConfirmation);
  const open = Boolean(link?.isOpen);
  const identified = open && identity?.model === 'NPL-1';
  $('connect').disabled = locked || Boolean(link);
  $('disconnect').disabled = locked || !link;
  $('identify').disabled = locked || !open;
  $('readImei').disabled = locked || !identified;
  $('readLogo').disabled = locked || !identified;
  $('wakeBefore').disabled = locked || !identified;
  $('logoFile').disabled = locked;
  $('networkCode').disabled = locked;
  $('uploadRisk').disabled = locked;
  $('uploadLogo').disabled = locked || !identified || !uploadBits || !$('uploadRisk').checked;
  $('startIdle').disabled = locked || !identified;
  $('stopIdle').disabled = !idleController || idleController.signal.aborted;
  $('startRecovery').disabled = locked || !identified;
  $('stopRecovery').disabled = !recoveryController || recoveryController.signal.aborted;
  $('confirmUpload').disabled = busy || !uploadConfirmation;
  $('cancelUpload').disabled = busy || !uploadConfirmation;
  $('uploadConfirm').hidden = !uploadConfirmation;
  $('connection').textContent = open ? (identified ? 'NPL-1 identified · response not guaranteed' : 'Port open') : 'Port closed';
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
      uploadConfirmation = null;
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

async function prepareManualRead() {
  if (!$('wakeBefore').checked) return;
  $('message').textContent = 'Sending wake preamble before manual read…';
  await link.wake6310i();
}

$('readImei').addEventListener('click', () => run(async () => {
  $('imei').textContent = 'Reading…';
  try {
    await prepareManualRead();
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
    await prepareManualRead();
    const logo = await link.readLogo();
    if (logo.status === 'empty') {
      $('logoStatus').textContent = 'The phone returned an empty-logo response. This does not establish the contents of every possible slot.';
    } else {
      const canvas = $('preview');
      canvas.width = logo.width;
      canvas.height = logo.height;
      const ctx = canvas.getContext('2d');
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
    $('logoStatus').textContent = error instanceof Nokia6310i.LogoDecodeError
      ? 'A matching logo reply arrived, but it could not be decoded. The logo state is unknown.'
      : 'No usable logo response; the logo state is unknown.';
    throw error;
  }
}));


function paintUpload(bits) {
  const ctx = $('uploadPreview').getContext('2d');
  ctx.fillStyle = '#c3df95';
  ctx.fillRect(0, 0, 72, 14);
  ctx.fillStyle = '#203a18';
  for (let y = 0; y < 14; y++) for (let x = 0; x < 72; x++) {
    if (bits[y * 72 + x] === '1') ctx.fillRect(x, y, 1, 1);
  }
  $('uploadPreviewWrap').hidden = false;
}

async function imageBits(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = dataUrl;
  });
  const canvas = document.createElement('canvas');
  canvas.width = 72; canvas.height = 14;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 72, 14);
  ctx.drawImage(image, 0, 0, 72, 14);
  const pixels = ctx.getImageData(0, 0, 72, 14).data;
  let bits = '';
  for (let i = 0; i < pixels.length; i += 4) bits += (pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114) < 128 ? '1' : '0';
  return bits;
}

$('logoFile').addEventListener('change', () => run(async () => {
  uploadBits = null;
  $('uploadPreviewWrap').hidden = true;
  $('uploadRisk').checked = false;
  const file = $('logoFile').files?.[0];
  if (!file) { $('uploadStatus').textContent = 'Choose a logo file.'; return; }
  if (file.size > 5 * 1024 * 1024) throw new Error('Logo file is too large (maximum 5 MB).');
  try {
    const bits = /\.(nol|nlm|ota|otb)$/i.test(file.name)
      ? NokiaLogoUpload.parseContainer(new Uint8Array(await file.arrayBuffer()))
      : await imageBits(file);
    uploadBits = NokiaLogoUpload.validateBits(bits);
    paintUpload(uploadBits);
    $('uploadStatus').textContent = 'Preview ready. Check the image and network, then acknowledge the risk.';
  } catch (error) {
    $('uploadStatus').textContent = 'File could not be prepared; no upload is available.';
    throw error;
  }
}));

$('uploadRisk').addEventListener('change', update);
$('uploadLogo').addEventListener('click', () => run(async () => {
  if (!identity || identity.model !== 'NPL-1' || !uploadBits || !$('uploadRisk').checked) throw new Error('Identify an NPL-1, choose a logo and acknowledge the risk first.');
  const code = NokiaLogoUpload.networkCode($('networkCode').value);
  uploadConfirmation = { bits: uploadBits, code };
  $('uploadConfirmText').textContent = `Replace the stored operator logo for network ${code}? The 72 × 14 write is untested and could erase or alter your existing logo. Confirm only if you have a backup.`;
  $('uploadStatus').textContent = 'Waiting for final confirmation; nothing has been sent.';
}));

$('cancelUpload').addEventListener('click', () => {
  if (busy || !uploadConfirmation) return;
  uploadConfirmation = null;
  $('uploadRisk').checked = false;
  $('uploadStatus').textContent = 'Cancelled. No upload was sent.';
  update();
});

$('confirmUpload').addEventListener('click', () => run(async () => {
  if (!uploadConfirmation || !link?.isOpen || identity?.model !== 'NPL-1') throw new Error('No confirmed NPL-1 upload is ready.');
  const { bits, code } = uploadConfirmation;
  uploadConfirmation = null;
  $('uploadRisk').checked = false;
  $('uploadStatus').textContent = 'Sending experimental upload once…';
  let result;
  try {
    result = await link.writeOperatorLogo(bits, code);
    $('uploadStatus').textContent = 'Set reply received; checking the stored logo…';
  } catch (error) {
    result = null;
    log('warning', error.message || 'Upload not confirmed; phone state unknown.');
    $('uploadStatus').textContent = 'Upload not confirmed. Attempting one read-back; no write retry…';
  }
  try {
    await prepareManualRead();
    const logo = await link.readLogo();
    const matches = logo.status === 'present' && logo.width === 72 && logo.height === 14 && logo.network === code && logo.bits === bits;
    $('uploadStatus').textContent = matches
      ? `${result ? 'Set reply received. ' : 'Upload was not confirmed. '}Read-back matches the requested bitmap and network. This does not prove the display changed; inspect the phone. A previous identical logo can also match.`
      : `${result ? 'Set reply received. ' : 'Upload was not confirmed. '}Read-back does not match the requested bitmap and network. Phone state is uncertain; inspect the phone and restore your backup if needed.`;
    log(matches ? 'info' : 'warning', matches ? 'Read-back matched; inspect the phone display.' : 'Read-back did not match; inspect phone and backup.');
  } catch (error) {
    $('uploadStatus').textContent = `${result ? 'Set reply received, but' : 'Upload was not confirmed, and'} read-back failed. Phone state is unknown. Inspect the phone and read manually before deciding what to do; no write retry was sent.`;
    log('warning', `Read-back failed: ${error.message || 'unknown error'}`);
  }
  $('message').textContent = 'Upload attempt finished; see the upload status and inspect the phone display.';
}));

function idleGap(event) {
  if (event.index === 1) return 'Immediate';
  return `${event.targetMs / 1000}s gap (actual ${(event.actualMs / 1000).toFixed(2)}s)`;
}

$('startIdle').addEventListener('click', () => run(async () => {
  const controller = new AbortController();
  idleController = controller;
  $('idleResults').textContent = '';
  $('idleStatus').textContent = 'Re-identifying before the test…';
  update();
  let identifiedForTest = false;
  try {
    await identify();
    identifiedForTest = true;
    if (controller.signal.aborted) {
      $('idleStatus').textContent = 'Stopped after identification; no test reads sent.';
      return;
    }
    const outcome = await NokiaIdleTest.run({
      signal: controller.signal,
      read: () => link.probeLogo(),
      onEvent: (event) => {
        if (event.type === 'waiting') $('idleStatus').textContent = `Waiting ${event.targetMs / 1000} seconds before read ${event.index} of 4…`;
        if (event.type === 'reading') $('idleStatus').textContent = `Reading ${event.index} of 4…`;
        if (event.type === 'passed' || event.type === 'failed') {
          const entry = document.createElement('li');
          const description = event.type === 'failed' ? `no matching response: ${event.message}`
            : event.logoStatus === 'unrecognised' ? `matching reply received, not decoded: ${event.diagnostic}`
              : `matching reply received (${event.logoStatus} logo response)`;
          entry.textContent = `${idleGap(event)}: ${description}`;
          $('idleResults').append(entry);
          log(event.type === 'passed' ? 'ok' : 'warning', `Idle test — ${entry.textContent}`);
        }
      },
    });
    if (outcome.status === 'completed') $('idleStatus').textContent = `Completed: ${outcome.passed} of 4 reads returned matching replies. A reply is not proof the logo decoded or of long-term stability.`;
    else if (outcome.status === 'stopped') $('idleStatus').textContent = `Stopped: ${outcome.passed} matching replies. No further test reads will be sent.`;
    else $('idleStatus').textContent = `Stopped at first failed read: ${outcome.passed} of 4 matching replies. Phone state and cause are unknown.`;
  } catch (error) {
    $('idleStatus').textContent = identifiedForTest ? 'Test stopped unexpectedly; further reads were not sent.' : 'Identification failed; no test reads were sent.';
    throw error;
  } finally {
    idleController = null;
  }
}));

$('stopIdle').addEventListener('click', () => {
  if (!idleController) return;
  idleController.abort();
  $('idleStatus').textContent = 'Stopping. An identification or read already in progress must finish or time out.';
  update();
});

$('startRecovery').addEventListener('click', () => run(async () => {
  const controller = new AbortController();
  recoveryController = controller;
  $('recoveryResults').textContent = '';
  $('recoveryStatus').textContent = 'Re-identifying before the recovery test…';
  update();
  let ready = false;
  const labels = {
    baseline: 'Immediate baseline', idle: 'After 5-second gap',
    wake: 'After wake preamble only', reidentify: 'After re-identification',
  };
  try {
    await identify();
    ready = true;
    const outcome = await NokiaIdleTest.runRecovery({
      signal: controller.signal,
      read: () => link.probeLogo(),
      wake: () => link.wake6310i(),
      identify,
      isTimeout: (error) => error instanceof Nokia6310i.NoMatchingReplyError,
      onEvent: (event) => {
        if (event.type === 'waiting') $('recoveryStatus').textContent = 'Waiting 5 seconds after baseline reply…';
        if (event.type === 'waking') $('recoveryStatus').textContent = 'Sending wake preamble only…';
        if (event.type === 'identifying') $('recoveryStatus').textContent = 'Re-identifying after the wake-only read timed out…';
        if (event.type === 'reading') $('recoveryStatus').textContent = `${labels[event.stage]}: requesting logo…`;
        if (event.type === 'reply' || event.type === 'timeout') {
          const entry = document.createElement('li');
          const gap = event.stage === 'idle' ? ` (actual ${(event.actualMs / 1000).toFixed(2)}s)` : '';
          const outcomeText = event.type === 'timeout' ? 'no matching reply (timed out)'
            : event.logoStatus === 'unrecognised' ? `matching reply, not decoded: ${event.diagnostic}`
              : `matching reply (${event.logoStatus} logo response)`;
          entry.textContent = `${labels[event.stage]}${gap}: ${outcomeText}.`;
          $('recoveryResults').append(entry);
          log(event.type === 'reply' ? 'ok' : 'warning', `Recovery test — ${entry.textContent}`);
        }
      },
    });
    const summaries = {
      stopped: 'Stopped. No further test requests will be sent.',
      no_baseline: 'No baseline reply; recovery steps were not attempted.',
      replied_after_idle: 'The phone replied after the 5-second gap; recovery was not needed on this run.',
      replied_after_wake: 'A reply arrived after the wake-only step.',
      replied_after_reidentify: 'A reply arrived after re-identification.',
      no_recovery_reply: 'No matching logo reply after the recovery steps.',
    };
    $('recoveryStatus').textContent = `${summaries[outcome.status]} A late reply may match a later request; this test cannot prove the cause.`;
  } catch (error) {
    $('recoveryStatus').textContent = ready
      ? 'The test stopped on an error; no further requests were sent.'
      : 'Initial identification failed; no test reads were sent.';
    throw error;
  } finally {
    recoveryController = null;
  }
}));

$('stopRecovery').addEventListener('click', () => {
  if (!recoveryController) return;
  recoveryController.abort();
  $('recoveryStatus').textContent = 'Stopping. An operation already in progress must finish or time out.';
  update();
});

$('clearLog').addEventListener('click', () => { $('log').textContent = ''; });
update();
