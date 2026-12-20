const preview = document.getElementById('preview');
const emptyPreview = document.getElementById('emptyPreview');
const sourceName = document.getElementById('sourceName');
const sourceState = document.getElementById('sourceState');
const resolution = document.getElementById('resolution');
const previewLive = document.getElementById('previewLive');
const previewOverlay = document.getElementById('previewOverlay');
const sourceButton = document.getElementById('sourceButton');
const emptySourceButton = document.getElementById('emptySourceButton');
const stopSourceButton = document.getElementById('stopSourceButton');
const clipButton = document.getElementById('clipButton');
const clipLabel = document.getElementById('clipLabel');
const status = document.getElementById('status');
const statusText = document.getElementById('statusText');
const timer = document.getElementById('timer');
const timerLabel = document.getElementById('timerLabel');
const systemAudio = document.getElementById('systemAudio');
const microphone = document.getElementById('microphone');
const quality = document.getElementById('quality');
const toast = document.getElementById('toast');
const clipList = document.getElementById('clipList');
const emptyLibrary = document.getElementById('emptyLibrary');
const libraryCount = document.getElementById('libraryCount');
const navClipCount = document.getElementById('navClipCount');
const railButtons = [...document.querySelectorAll('.rail-button')];
const profileButton = document.getElementById('profileButton');
const studioView = document.getElementById('studioView');
const clipsView = document.getElementById('clipsView');
const settingsView = document.getElementById('settingsView');
const fullClipGrid = document.getElementById('fullClipGrid');
const fullEmptyLibrary = document.getElementById('fullEmptyLibrary');
const fullLibraryCount = document.getElementById('fullLibraryCount');
const settingsQuality = document.getElementById('settingsQuality');
const settingsSystemAudio = document.getElementById('settingsSystemAudio');
const settingsMicrophone = document.getElementById('settingsMicrophone');
const settingsRecordingSounds = document.getElementById('settingsRecordingSounds');
const shortcutRecorder = document.getElementById('shortcutRecorder');
const shortcutDisplay = document.getElementById('shortcutDisplay');

let screenStream = null;
let micStream = null;
let audioContext = null;
let recorder = null;
let chunks = [];
let startedAt = 0;
let timerId = null;
let toastId = null;
let heartbeatFailed = false;
let isStarting = false;
let isFinalizing = false;
let clips = [];
let editingClip = null;
let trimPreviewTimer = null;

const clipDbName = 'clipper-library';

function openClipDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(clipDbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveClipDb(clip) {
  if (!clip.blob) return;
  const db = await openClipDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('clips', 'readwrite');
    transaction.objectStore('clips').put({
      id: clip.id,
      name: clip.name,
      duration: clip.duration,
      blob: clip.blob,
      createdAt: clip.createdAt
    });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
}

async function removeClipDb(id) {
  const db = await openClipDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('clips', 'readwrite');
    transaction.objectStore('clips').delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  db.close();
}

async function loadPersistentClips() {
  try {
    const db = await openClipDb();
    const stored = await new Promise((resolve, reject) => {
      const transaction = db.transaction('clips', 'readonly');
      const request = transaction.objectStore('clips').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    clips = stored
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map(record => ({
        id: record.id,
        name: record.name,
        duration: record.duration,
        blob: record.blob,
        createdAt: record.createdAt,
        url: URL.createObjectURL(record.blob)
      }));
  } catch (error) {
    showToast(`Nie udało się odczytać zapisanych klipów: ${error.message}`, true);
  }
  updateLibrary();
}

systemAudio.checked = localStorage.getItem('clipper-system-audio') !== 'false';
microphone.checked = localStorage.getItem('clipper-microphone') === 'true';
const savedQuality = localStorage.getItem('clipper-quality');
quality.value = savedQuality === '60' ? '60' : '30';
settingsQuality.value = quality.value;
settingsSystemAudio.checked = systemAudio.checked;
settingsMicrophone.checked = microphone.checked;
settingsRecordingSounds.checked = localStorage.getItem('clipper-recording-sounds') !== 'false';

const defaultShortcut = { ctrl: true, alt: true, shift: false, key: 'C' };
let clipShortcut = null;
let recordingShortcut = false;

try {
  clipShortcut = JSON.parse(localStorage.getItem('clipper-shortcut')) || defaultShortcut;
} catch {
  clipShortcut = defaultShortcut;
}

function showToast(message, isError) {
  clearTimeout(toastId);
  toast.textContent = message;
  toast.className = `toast visible${isError ? ' error' : ''}`;
  toastId = setTimeout(() => {
    toast.className = 'toast';
  }, 4200);
}

function formatTime(seconds) {
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60).toString().padStart(2, '0');
  const remainder = (total % 60).toString().padStart(2, '0');
  const hours = Math.floor(total / 3600);
  return hours ? `${hours.toString().padStart(2, '0')}:${minutes}:${remainder}` : `${minutes}:${remainder}`;
}

let recordingSoundContext = null;

function playRecordingSound(starting) {
  if (settingsRecordingSounds.checked === false) return;

  fetch(starting ? '/__recording-started' : '/__recording-stopped', {
    method: 'POST',
    keepalive: true
  }).catch(() => {});

  try {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    if (!recordingSoundContext || recordingSoundContext.state === 'closed') {
      recordingSoundContext = new AudioEngine();
    }

    const context = recordingSoundContext;
    context.resume().catch(() => {});

    const notes = starting
      ? [660, 880]
      : [520, 390];

    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.07;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.11, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.1);
    });
  } catch {
    showToast('Nie udało się odtworzyć dźwięku nagrywania.', true);
  }
}

function formatShortcut(shortcut) {
  const parts = [];
  if (shortcut.ctrl) parts.push('Ctrl');
  if (shortcut.alt) parts.push('Alt');
  if (shortcut.shift) parts.push('Shift');
  parts.push(shortcut.key);
  return parts.join(' + ');
}

function updateShortcutDisplay() {
  shortcutDisplay.textContent = formatShortcut(clipShortcut);
  document.querySelectorAll('.hotkey kbd').forEach((item, index) => {
    const parts = [];
    if (clipShortcut.ctrl) parts.push('CTRL');
    if (clipShortcut.alt) parts.push('ALT');
    if (clipShortcut.shift) parts.push('SHIFT');
    parts.push(clipShortcut.key);
    item.textContent = parts[index] || '';
  });
  document.querySelectorAll('.hotkey kbd').forEach(item => {
    if (!item.textContent) item.remove();
  });
  const hotkeyContainer = document.querySelector('.hotkey div');
  hotkeyContainer.replaceChildren();
  const parts = [];
  if (clipShortcut.ctrl) parts.push('CTRL');
  if (clipShortcut.alt) parts.push('ALT');
  if (clipShortcut.shift) parts.push('SHIFT');
  parts.push(clipShortcut.key);
  parts.forEach(part => {
    const kbd = document.createElement('kbd');
    kbd.textContent = part;
    hotkeyContainer.appendChild(kbd);
  });
}

async function syncGlobalShortcut() {
  try {
    await fetch('/__shortcut', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(clipShortcut)
    });
  } catch (error) {
    showToast(`Nie udało się aktywować globalnego skrótu: ${error.message}`, true);
  }
}

function startGlobalShortcutListener() {
  if (!window.EventSource) return;
  const events = new EventSource('/__events');
  events.addEventListener('toggle', () => toggleClip());
  events.onerror = () => {};
}

function eventMatchesShortcut(event) {
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return Boolean(
    event.ctrlKey === Boolean(clipShortcut.ctrl) &&
    event.altKey === Boolean(clipShortcut.alt) &&
    event.shiftKey === Boolean(clipShortcut.shift) &&
    key === clipShortcut.key
  );
}

function updateTimer() {
  timer.textContent = formatTime((Date.now() - startedAt) / 1000);
}

function updateControls() {
  const recording = recorder?.state === 'recording';
  const timerRing = status;
  if (timerRing) timerRing.className = `timer-ring ${recording ? 'recording' : 'idle'}`;
  if (statusText) statusText.textContent = recording ? 'Nagrywam' : screenStream ? 'Źródło aktywne' : 'Gotowy';
  clipButton.className = `record-button${recording ? ' recording' : ''}`;
  clipButton.disabled = !screenStream || isStarting || isFinalizing;
  clipLabel.textContent = recording ? 'Zakończ i zapisz klip' : isStarting ? 'Przygotowuję nagranie…' : isFinalizing ? 'Zapisuję klip…' : 'Rozpocznij nagrywanie';
  if (timerLabel) timerLabel.textContent = recording ? 'REC' : 'READY';
  previewOverlay.classList.toggle('hidden', !recording);
  sourceButton.disabled = recording || isStarting || isFinalizing;
  if (stopSourceButton) stopSourceButton.disabled = recording || isStarting || isFinalizing || !screenStream;
  systemAudio.disabled = recording || isStarting || isFinalizing;
  microphone.disabled = recording || isStarting || isFinalizing;
  quality.disabled = recording || isStarting || isFinalizing;
}

function updateSourcePreview(stream) {
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) throw new Error('Nie znaleziono obrazu z wybranego źródła.');

  const settings = videoTrack.getSettings();
  preview.srcObject = stream;
  preview.style.display = 'block';
  emptyPreview.classList.add('hidden');
  sourceName.textContent = settings.displaySurface === 'window'
    ? 'Udostępnione okno'
    : settings.displaySurface === 'browser'
      ? 'Udostępniona karta'
      : 'Udostępniony ekran';
  if (sourceState) sourceState.textContent = 'Podgląd aktywny';
  if (sourceState) {
    const audioState = stream.getAudioTracks().length
      ? ' · audio systemowe włączone'
      : ' · bez dźwięku systemowego';
    sourceState.textContent += audioState;
  }
  resolution.textContent = settings.width && settings.height
    ? `${settings.width} × ${settings.height}${settings.frameRate ? ` · ${Math.round(settings.frameRate)} FPS` : ''}`
    : 'Podgląd na żywo';
  if (previewLive) {
    previewLive.className = 'preview-status active';
    previewLive.innerHTML = '<i></i> Na żywo';
  }
  document.querySelector('.stream-dot')?.classList.add('active');
  clipButton.disabled = false;
}

async function selectSource() {
  if (recorder?.state === 'recording' || isStarting || isFinalizing) return;
  if (!navigator.mediaDevices?.getDisplayMedia) {
    showToast('Ta przeglądarka nie obsługuje przechwytywania ekranu.', true);
    return;
  }

  sourceButton.disabled = true;
  sourceButton.textContent = 'Otwieram wybór źródła…';
  try {
    const nextStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: systemAudio.checked
    });

    const previousStream = screenStream;
    screenStream = nextStream;
    previousStream?.getTracks().forEach(track => track.stop());
    updateSourcePreview(nextStream);

    const videoTrack = nextStream.getVideoTracks()[0];
    videoTrack.addEventListener('ended', () => {
      if (screenStream === nextStream) stopSource();
    }, { once: true });

    if (systemAudio.checked && nextStream.getAudioTracks().length === 0) {
      showToast('Wybrane źródło nie udostępnia dźwięku systemowego.', false);
    } else {
      showToast('Źródło gotowe. Naciśnij Ctrl + Alt + C, aby nagrać klip.', false);
    }
  } catch (error) {
    if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') {
      showToast(`Nie udało się wybrać źródła: ${error.message}`, true);
    }
  } finally {
    sourceButton.innerHTML = screenStream
      ? '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg> Zmień źródło'
      : '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg> Wybierz źródło';
    sourceButton.disabled = false;
    updateControls();
  }
}

function stopSource() {
  if (recorder?.state === 'recording') stopClip();
  const previousStream = screenStream;
  screenStream = null;
  previousStream?.getTracks().forEach(track => track.stop());
  preview.srcObject = null;
  preview.style.display = 'none';
  emptyPreview.classList.remove('hidden');
  sourceName.textContent = 'Nie wybrano źródła';
  if (sourceState) sourceState.textContent = 'Brak aktywnego źródła';
  resolution.textContent = 'Podgląd na żywo';
  if (previewLive) {
    previewLive.className = 'preview-status';
    previewLive.innerHTML = '<i></i> Gotowy';
  }
  document.querySelector('.stream-dot')?.classList.remove('active');
  sourceButton.innerHTML = '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg> Wybierz źródło';
  updateControls();
}

async function createAudioMix() {
  const sourceAudioTracks = screenStream.getAudioTracks();
  let micTracks = [];
  if (microphone.checked) {
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });
      micTracks = micStream.getAudioTracks();
      if (micTracks.length) {
        showToast('Mikrofon podłączony i dodawany do klipu.', false);
      }
    } catch (error) {
      micStream = null;
      showToast(`Nie udało się aktywować mikrofonu: ${error.message}. Nagranie będzie kontynuowane bez głosu.`, true);
    }
  }

  const tracks = [...sourceAudioTracks, ...micTracks];
  if (tracks.length === 0) return null;

  audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();
  for (const [index, track] of tracks.entries()) {
    const source = audioContext.createMediaStreamSource(new MediaStream([track]));
    const gain = audioContext.createGain();
    gain.gain.value = tracks.length > 1
      ? (index === 0 ? 0.8 : 1)
      : 1;
    source.connect(gain);
    gain.connect(destination);
  }
  await audioContext.resume();
  return destination.stream.getAudioTracks()[0];
}

async function releaseAudio() {
  micStream?.getTracks().forEach(track => track.stop());
  micStream = null;
  const context = audioContext;
  audioContext = null;
  if (context && context.state !== 'closed') {
    try {
      await context.close();
    } catch (error) {
      showToast(`Nie udało się zamknąć miksera audio: ${error.message}`, true);
    }
  }
}

function downloadClip(clip) {
  const link = document.createElement('a');
  link.href = clip.url;
  link.download = clip.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function readBlobDuration(blob, fallback) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.src = url;
    const finish = duration => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) && duration > 0 ? duration : fallback);
    };
    probe.onloadedmetadata = () => finish(probe.duration);
    probe.onerror = () => finish(fallback);
    setTimeout(() => finish(fallback), 3000);
  });
}

function updateLibrary() {
  clipList.replaceChildren();
  const count = clips.length;
  libraryCount.textContent = `${count} ${count === 1 ? 'klip' : count >= 2 && count <= 4 ? 'klipy' : 'klipów'}`;
  fullLibraryCount.textContent = `${count} ${count === 1 ? 'klip' : count >= 2 && count <= 4 ? 'klipy' : 'klipów'}`;
  if (navClipCount) navClipCount.textContent = count;
  if (!count) {
    clipList.appendChild(emptyLibrary);
    fullClipGrid.replaceChildren(fullEmptyLibrary);
    return;
  }

  fullClipGrid.replaceChildren();
  for (const clip of clips) {
    clipList.appendChild(createClipCard(clip));
    fullClipGrid.appendChild(createClipCard(clip));
  }
}

function createClipCard(clip) {
  const card = document.createElement('article');
  card.className = 'clip-card';

  const thumb = document.createElement('button');
  thumb.type = 'button';
  thumb.className = 'clip-thumb';
  thumb.innerHTML = '<span>▶</span>';
  thumb.setAttribute('aria-label', 'Odtwórz klip');
  thumb.addEventListener('click', () => openClip(clip));

  const meta = document.createElement('div');
  meta.className = 'clip-meta';
  const name = document.createElement('span');
  name.textContent = clip.name.replace(/\.(webm|mp4)$/i, '');
  const duration = document.createElement('span');
  duration.textContent = formatTime(clip.duration);
  meta.append(name, duration);

  const actions = document.createElement('div');
  actions.className = 'clip-actions';
  const download = document.createElement('button');
  download.type = 'button';
  download.textContent = 'Pobierz';
  download.addEventListener('click', () => downloadClip(clip));
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Edytuj';
  edit.addEventListener('click', () => openClipEditor(clip));
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'delete-clip';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Usuń klip z listy');
  remove.addEventListener('click', () => {
    URL.revokeObjectURL(clip.url);
    clips = clips.filter(item => item !== clip);
    removeClipDb(clip.id).catch(() => {});
    updateLibrary();
  });
  actions.append(download, edit, remove);
  card.append(thumb, meta, actions);
  return card;
}

function openClip(clip) {
  const player = document.getElementById('clipPlayback');
  player.src = clip.url;
  document.getElementById('clipDialog').showModal();
  document.getElementById('editorPanel').classList.remove('editor-visible');
  player.play().catch(() => {});
}

async function openClipEditor(clip) {
  editingClip = clip;
  const dialog = document.getElementById('clipDialog');
  const player = document.getElementById('clipPlayback');
  const nameInput = document.getElementById('clipNameInput');
  const trimStart = document.getElementById('trimStart');
  const trimEnd = document.getElementById('trimEnd');
  const trimStartLabel = document.getElementById('trimStartLabel');
  const trimEndLabel = document.getElementById('trimEndLabel');
  const editorDuration = document.getElementById('editorDuration');

  player.src = clip.url;
  nameInput.value = clip.name.replace(/\.(webm|mp4)$/i, '');
  dialog.showModal();
  const duration = Math.max(0.2, Number.isFinite(player.duration) ? player.duration : clip.duration);
  trimStart.max = duration;
  trimEnd.max = duration;
  trimStart.value = 0;
  trimEnd.value = duration;
  trimStartLabel.textContent = formatTime(0);
  trimEndLabel.textContent = formatTime(duration);
  editorDuration.textContent = formatTime(duration);
  document.getElementById('editorPanel').classList.add('editor-visible');

  player.addEventListener('loadedmetadata', () => {
    if (editingClip !== clip || !Number.isFinite(player.duration)) return;
    const realDuration = player.duration;
    trimStart.max = realDuration;
    trimEnd.max = realDuration;
    trimEnd.value = realDuration;
    trimEndLabel.textContent = formatTime(realDuration);
    editorDuration.textContent = formatTime(realDuration);
  }, { once: true });
}

document.getElementById('trimStart')?.addEventListener('input', event => {
  const trimStart = event.currentTarget;
  const trimEnd = document.getElementById('trimEnd');
  if (Number(trimStart.value) > Number(trimEnd.value) - 0.2) {
    trimStart.value = Math.max(0, Number(trimEnd.value) - 0.2);
  }
  document.getElementById('trimStartLabel').textContent = formatTime(Number(trimStart.value));
});

document.getElementById('trimEnd')?.addEventListener('input', event => {
  const trimEnd = event.currentTarget;
  const trimStart = document.getElementById('trimStart');
  if (Number(trimEnd.value) < Number(trimStart.value) + 0.2) {
    trimEnd.value = Math.min(Number(trimEnd.max), Number(trimStart.value) + 0.2);
  }
  document.getElementById('trimEndLabel').textContent = formatTime(Number(trimEnd.value));
});

document.getElementById('previewTrim')?.addEventListener('click', () => {
  if (!editingClip) return;
  const player = document.getElementById('clipPlayback');
  const start = Number(document.getElementById('trimStart').value);
  const end = Number(document.getElementById('trimEnd').value);
  clearTimeout(trimPreviewTimer);
  player.currentTime = start;
  player.play().catch(() => {});
  trimPreviewTimer = setTimeout(() => {
    player.pause();
    player.currentTime = end;
  }, Math.max(0, (end - start) * 1000));
});

document.getElementById('saveClipEdit')?.addEventListener('click', async () => {
  if (!editingClip) return;
  const nameInput = document.getElementById('clipNameInput');
  const cleanName = nameInput.value.trim().replace(/[<>:"/\\|?*\x00-\x1F]/g, '-');
  const start = Number(document.getElementById('trimStart').value);
  const end = Number(document.getElementById('trimEnd').value);
  const saveButton = document.getElementById('saveClipEdit');
  const player = document.getElementById('clipPlayback');
  saveButton.disabled = true;
  saveButton.textContent = 'Przycinam...';

  try {
    if (typeof player.captureStream !== 'function' && typeof player.mozCaptureStream !== 'function') {
      throw new Error('Ta przeglądarka nie obsługuje przycinania wideo.');
    }

    await new Promise((resolve, reject) => {
      if (Number.isFinite(player.duration) && player.duration > 0) resolve();
      else player.addEventListener('loadedmetadata', resolve, { once: true });
      setTimeout(() => reject(new Error('Nie udało się odczytać długości klipu.')), 3000);
    });

    player.currentTime = start;
    await new Promise(resolve => {
      if (player.readyState >= 2) resolve();
      else player.addEventListener('seeked', resolve, { once: true });
    });

    const captureStream = player.captureStream ? player.captureStream.bind(player) : player.mozCaptureStream.bind(player);
    const stream = captureStream();
    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    const mimeType = candidates.find(type => MediaRecorder.isTypeSupported(type));
    const chunks = [];
    const exporter = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

    exporter.addEventListener('dataavailable', event => {
      if (event.data.size) chunks.push(event.data);
    });
    const finished = new Promise(resolve => {
      exporter.addEventListener('stop', () => resolve(new Blob(chunks, { type: exporter.mimeType || 'video/webm' })), { once: true });
    });

    exporter.start(500);
    await player.play();
    await new Promise(resolve => setTimeout(resolve, Math.max(200, (end - start) * 1000)));
    player.pause();
    exporter.stop();
    const blob = await finished;

    if (editingClip.url) URL.revokeObjectURL(editingClip.url);
    editingClip.url = URL.createObjectURL(blob);
    editingClip.blob = blob;
    const editedExtension = (exporter.mimeType || blob.type).includes('mp4') ? 'mp4' : 'webm';
    editingClip.name = `${cleanName || 'clip-edytowany'}.${editedExtension}`;
    editingClip.duration = Math.max(0.2, end - start);
    editingClip.trimStart = start;
    editingClip.trimEnd = end;
    editingClip.edited = true;
    updateLibrary();
    saveClipDb(editingClip).catch(error => {
      showToast(`Nie udało się zapisać edycji w bibliotece: ${error.message}`, true);
    });
    showToast('Klip został przycięty i nazwa została zmieniona.', false);
  } catch (error) {
    showToast(`Nie udało się zapisać edycji: ${error.message}`, true);
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = 'Zapisz edycję';
  }
});

async function startClip() {
  if (!screenStream || isStarting || isFinalizing || recorder?.state === 'recording') return;
  const systemAudioAvailable = screenStream.getAudioTracks().length > 0;
  if (systemAudio.checked && !systemAudioAvailable) {
    showToast('Zaznaczono dźwięk gry, ale źródło go nie udostępnia. Wybierz ekran/okno ponownie i zaznacz „Udostępnij dźwięk”.', true);
  }
  if (microphone.checked && (!micStream || micStream.getAudioTracks().length === 0)) {
    showToast('Mikrofon jest włączony, ale nie został jeszcze skonfigurowany. Przy nagrywaniu zostanie poproszony o zgodę.', false);
  }
  isStarting = true;
  updateControls();

  try {
    const videoTrack = screenStream.getVideoTracks()[0];
    const targetFps = Number(quality.value);
    try {
      const settings = videoTrack.getSettings();
      const sourceFps = settings.frameRate || 30;
      const effectiveFps = targetFps === 60 && sourceFps >= 50 ? 60 : 30;
      await videoTrack.applyConstraints({
        frameRate: effectiveFps === 60
          ? { ideal: 60, max: 60 }
          : { ideal: 30, max: 30 }
      });
    } catch {
      showToast('Używam liczby klatek obsługiwanej przez wybrane źródło.', false);
    }

    const mixedAudioTrack = await createAudioMix();
    const tracks = [...screenStream.getVideoTracks()];
    if (mixedAudioTrack) tracks.push(mixedAudioTrack);

    const candidates = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    const mimeType = candidates.find(type => MediaRecorder.isTypeSupported(type));
    const recorderStream = new MediaStream(tracks);
    recorderStream.getAudioTracks().forEach(track => {
      track.enabled = true;
    });
    const settings = videoTrack.getSettings();
    const pixelWidth = settings.width || 1920;
    const pixelHeight = settings.height || 1080;
    const targetQuality = targetFps === 60
      ? { videoBitsPerSecond: 7000000, audioBitsPerSecond: 160000 }
      : { videoBitsPerSecond: 4000000, audioBitsPerSecond: 128000 };
    const resolutionScale = targetFps === 30
      ? Math.min(0.75, pixelWidth * pixelHeight / (1920 * 1080))
      : Math.min(1.25, pixelWidth * pixelHeight / (1920 * 1080));
    const videoBitrate = targetFps === 60
      ? Math.round(Math.min(9000000, targetQuality.videoBitsPerSecond * resolutionScale))
      : Math.round(Math.min(6000000, targetQuality.videoBitsPerSecond * resolutionScale));
    const activeRecorder = new MediaRecorder(recorderStream, mimeType
      ? {
          mimeType,
          audioBitsPerSecond: targetQuality.audioBitsPerSecond,
          videoBitsPerSecond: videoBitrate
        }
      : undefined);
    recorder = activeRecorder;
    chunks = [];
    startedAt = Date.now();
    timer.textContent = '00:00';

    activeRecorder.addEventListener('dataavailable', event => {
      if (event.data.size) chunks.push(event.data);
    });
    activeRecorder.addEventListener('error', () => {
      showToast('Wystąpił błąd podczas nagrywania. Spróbuj ponownie.', true);
    });
    activeRecorder.addEventListener('stop', async () => {
      const fallbackDuration = (Date.now() - startedAt) / 1000;
      const blob = new Blob(chunks, { type: activeRecorder.mimeType || 'video/webm' });
      if (blob.size > 0) {
        const fileExtension = activeRecorder.mimeType.includes('mp4') ? 'mp4' : 'webm';
        const duration = await readBlobDuration(blob, fallbackDuration);
        const clip = {
          id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: `clip-${new Date().toISOString().replace(/[:.]/g, '-')}.${fileExtension}`,
          url: URL.createObjectURL(blob),
          blob,
          duration,
          createdAt: Date.now()
        };
        clips.unshift(clip);
        saveClipDb(clip).catch(error => {
          showToast(`Nie udało się zapisać klipu w bibliotece: ${error.message}`, true);
        });
        updateLibrary();
        downloadClip(clip);
        showToast('Klip zapisany. Znajdziesz go też w „Ostatnich klipach”.', false);
      } else {
        showToast('Nagranie było puste i nie zostało zapisane.', true);
      }
      try {
        await releaseAudio();
      } finally {
        if (recorder === activeRecorder) recorder = null;
        isFinalizing = false;
        updateControls();
      }
    }, { once: true });

    activeRecorder.start(250);
    timerId = setInterval(updateTimer, 250);
    playRecordingSound(true);
    showToast('Nagrywanie rozpoczęte.', false);
  } catch (error) {
    await releaseAudio();
    recorder = null;
    showToast(`Nie udało się rozpocząć nagrywania: ${error.message}`, true);
  } finally {
    isStarting = false;
    updateControls();
  }
}

function stopClip() {
  if (!recorder || recorder.state !== 'recording') return;
  clearInterval(timerId);
  isFinalizing = true;
  playRecordingSound(false);
  recorder.stop();
  updateControls();
}

function toggleClip() {
  if (!screenStream || isStarting || isFinalizing) return;
  if (recorder?.state === 'recording') stopClip();
  else startClip();
}

sourceButton.addEventListener('click', selectSource);
emptySourceButton.addEventListener('click', selectSource);
stopSourceButton.addEventListener('click', stopSource);
clipButton.addEventListener('click', toggleClip);

systemAudio.addEventListener('change', () => {
  localStorage.setItem('clipper-system-audio', systemAudio.checked);
  if (screenStream) showToast('Zmień źródło, aby zastosować ustawienie audio.', false);
});
microphone.addEventListener('change', () => {
  localStorage.setItem('clipper-microphone', microphone.checked);
});
quality.addEventListener('change', () => {
  localStorage.setItem('clipper-quality', quality.value);
});

window.addEventListener('keydown', event => {
  if (recordingShortcut) {
    event.preventDefault();
    if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;

    clipShortcut = {
      ctrl: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
      key: event.key.length === 1 ? event.key.toUpperCase() : event.key
    };
    localStorage.setItem('clipper-shortcut', JSON.stringify(clipShortcut));
    recordingShortcut = false;
    shortcutRecorder.classList.remove('recording-shortcut');
    shortcutDisplay.textContent = formatShortcut(clipShortcut);
    updateShortcutDisplay();
    syncGlobalShortcut();
    showToast(`Skrót zmieniony na ${formatShortcut(clipShortcut)}.`, false);
    return;
  }

  if (eventMatchesShortcut(event)) {
    event.preventDefault();
    toggleClip();
  }
});

shortcutRecorder.addEventListener('click', () => {
  recordingShortcut = true;
  shortcutRecorder.classList.add('recording-shortcut');
  shortcutDisplay.textContent = 'Naciśnij klawisze…';
  showToast('Naciśnij teraz pełną kombinację nowego skrótu.', false);
});

window.addEventListener('blur', () => {
  if (!recordingShortcut) return;
  recordingShortcut = false;
  shortcutRecorder.classList.remove('recording-shortcut');
  updateShortcutDisplay();
});

document.getElementById('clipDialog').addEventListener('close', event => {
  const player = event.currentTarget.querySelector('video');
  player.pause();
  player.removeAttribute('src');
  player.load();
});
document.getElementById('closeDialog').addEventListener('click', () => {
  document.getElementById('clipDialog').close();
});

window.addEventListener('pagehide', () => {
  for (const clip of clips) URL.revokeObjectURL(clip.url);
});

function setActiveRail(button) {
  railButtons.forEach(item => item.classList.remove('active'));
  button.classList.add('active');
}

function showView(viewName) {
  studioView.classList.remove('active-view');
  clipsView.classList.remove('active-view');
  settingsView.classList.remove('active-view');

  if (viewName === 'clips') clipsView.classList.add('active-view');
  else if (viewName === 'settings') settingsView.classList.add('active-view');
  else studioView.classList.add('active-view');

  const viewTitle = document.querySelector('.topbar-title b');
  if (viewTitle) viewTitle.textContent = viewName === 'clips' ? 'MOJE KLIPY' : viewName === 'settings' ? 'USTAWIENIA' : 'CLIPPER';
  document.querySelector('.main').scrollTo({ top: 0, behavior: 'smooth' });
}

function openMostRecentClip() {
  if (!clips.length) {
    showToast('Najpierw nagraj lub pobierz jeden klip.', false);
    document.getElementById('library').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  openClip(clips[0]);
}

railButtons.forEach(button => {
  button.addEventListener('click', () => {
    setActiveRail(button);
    switch (button.dataset.nav) {
      case 'studio':
        showView('studio');
        break;
      case 'clips':
        showView('clips');
        break;
      case 'editor':
        openMostRecentClip();
        break;
      case 'settings':
        showView('settings');
        break;
    }
  });
});

profileButton?.addEventListener('click', () => {
  railButtons.forEach(item => item.classList.remove('active'));
  showToast('Tryb lokalny: nagrania pozostają na tym urządzeniu.', false);
});

const clipperBanner = document.getElementById('clipperBanner');
document.getElementById('bannerClose').addEventListener('click', () => {
  clipperBanner.classList.add('hidden-banner');
});

document.getElementById('bannerCta').addEventListener('click', () => {
  const studioButton = railButtons.find(button => button.dataset.nav === 'studio');
  studioButton?.click();
  sourceButton.focus();
  sourceButton.click();
});

document.querySelector('.rail-brand')?.addEventListener('click', () => {
  railButtons.find(button => button.dataset.nav === 'studio')?.click();
});

document.getElementById('shortcutButton')?.addEventListener('click', () => {
  railButtons.find(button => button.dataset.nav === 'settings')?.click();
  setTimeout(() => shortcutRecorder.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
});

settingsQuality.addEventListener('change', () => {
  quality.value = settingsQuality.value;
  quality.dispatchEvent(new Event('change'));
});

settingsSystemAudio.addEventListener('change', () => {
  systemAudio.checked = settingsSystemAudio.checked;
  systemAudio.dispatchEvent(new Event('change'));
});

settingsMicrophone.addEventListener('change', () => {
  microphone.checked = settingsMicrophone.checked;
  microphone.dispatchEvent(new Event('change'));
});

settingsRecordingSounds.addEventListener('change', () => {
  localStorage.setItem('clipper-recording-sounds', settingsRecordingSounds.checked);
  if (settingsRecordingSounds.checked) playRecordingSound(true);
  showToast(settingsRecordingSounds.checked
    ? 'Dźwięki nagrywania włączone.'
    : 'Dźwięki nagrywania wyłączone.', false);
});

quality.addEventListener('change', () => {
  settingsQuality.value = quality.value;
});

systemAudio.addEventListener('change', () => {
  settingsSystemAudio.checked = systemAudio.checked;
});

microphone.addEventListener('change', () => {
  settingsMicrophone.checked = microphone.checked;
});

document.getElementById('recordFromLibrary').addEventListener('click', () => {
  const studioButton = railButtons.find(button => button.dataset.nav === 'studio');
  if (studioButton) studioButton.click();
  sourceButton.focus();
});

document.getElementById('goToStudio').addEventListener('click', () => {
  const studioButton = railButtons.find(button => button.dataset.nav === 'studio');
  if (studioButton) studioButton.click();
});

document.querySelectorAll('.settings-menu button').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.settings-menu button').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    if (button.dataset.info) showToast(button.dataset.info, false);
  });
});

setInterval(async () => {
  try {
    const response = await fetch('/__heartbeat', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    heartbeatFailed = false;
  } catch {
    if (!heartbeatFailed) showToast('Utracono połączenie z lokalnym serwerem Clippera.', true);
    heartbeatFailed = true;
  }
}, 10000);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(() => {}));
}

updateLibrary();
updateControls();
updateShortcutDisplay();
syncGlobalShortcut();
startGlobalShortcutListener();
loadPersistentClips();
