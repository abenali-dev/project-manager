(() => {
  const MAX_BYTES = 15 * 1024 * 1024;
  let recorder = null, stream = null, chunks = [], startedAt = 0, timer = null, blob = null;
  const $ = id => document.getElementById(id);
  const status = message => { const el = $('audioStatus'); if (el) el.textContent = message; };
  const setButtons = (recording, ready) => {
    if ($('audioStart')) $('audioStart').disabled = recording;
    if ($('audioStop')) $('audioStop').disabled = !recording;
    if ($('audioTranscribe')) $('audioTranscribe').disabled = recording || !ready;
  };
  function formatTime(ms) {
    const n = Math.floor(ms / 1000);
    return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  }
  function supportedMime() {
    if (!window.MediaRecorder) return '';
    return ['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus']
      .find(type => MediaRecorder.isTypeSupported(type)) || '';
  }
  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      status('Recording is not supported by this browser. Try a recent version of Safari or Chrome.');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = supportedMime();
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks = []; blob = null; startedAt = Date.now();
      recorder.ondataavailable = event => { if (event.data && event.data.size) chunks.push(event.data); };
      recorder.onerror = () => status('Recording error. Please try again.');
      recorder.onstop = () => {
        clearInterval(timer);
        stream?.getTracks().forEach(track => track.stop()); stream = null;
        blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        chunks = [];
        if (blob.size > MAX_BYTES) {
          blob = null; status('Recording exceeds 15 MB. Please make a shorter recording.');
          setButtons(false, false); return;
        }
        $('audioTimer').textContent = formatTime(Date.now() - startedAt);
        status('Recording ready. You can now transcribe it.');
        setButtons(false, true);
      };
      recorder.start(1000);
      setButtons(true, false);
      status('Recording in progress. Keep AppDel open and the screen awake.');
      timer = setInterval(() => {
        if ($('audioTimer')) $('audioTimer').textContent = formatTime(Date.now() - startedAt);
        if (chunks.reduce((sum, part) => sum + part.size, 0) > MAX_BYTES) { status('Recording reached the 15 MB limit. Stopping now.'); stop(); }\n        if (Date.now() - startedAt > 90 * 60 * 1000) stop();
      }, 1000);
    } catch (error) {
      status(error?.name === 'NotAllowedError' ? 'Microphone access was denied.' : 'Unable to start recording: ' + (error.message || 'unknown error'));
      stream?.getTracks().forEach(track => track.stop()); stream = null;
    }
  }
  function stop() {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }
  async function transcribe() {
    if (!blob) return;
    const projectId = $('audioStart')?.dataset.project;
    const form = new FormData();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    form.append('audio', blob, 'meeting.' + ext);
    form.append('projectId', projectId || '');
    status('Sending audio for transcription…');
    setButtons(false, false);
    try {
      const response = await fetch('/api/transcribe', { method: 'POST', body: form, credentials: 'same-origin' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Transcription failed (' + response.status + ')');
      const area = $('audioTranscript');
      area.value = data.text || '';
      area.hidden = false;
      $('audioTranscriptActions').hidden = false;
      status('Transcription complete. Review and correct the text before adding it to your notes.');
    } catch (error) {
      status(error.message || 'Transcription failed.');
    } finally {
      setButtons(false, true);
    }
  }
  function insertTranscript(replace) {
    const editor = $('meetingEditor'), area = $('audioTranscript');
    if (!editor || !area || !area.value.trim()) return;
    const text = area.value.trim();
    const safe = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\n/g,'<br>');
    if (replace) editor.innerHTML = '<p>' + safe + '</p>';
    else editor.innerHTML += (editor.innerHTML.trim() ? '<p><br></p>' : '') + '<p>' + safe + '</p>';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    if (typeof queueMeetingSave === 'function') queueMeetingSave();
    status(replace ? 'Notes replaced with the transcript.' : 'Transcript added to the notes.');
  }
  document.addEventListener('click', event => {
    const id = event.target?.id;
    if (id === 'audioStart') start();
    if (id === 'audioStop') stop();
    if (id === 'audioTranscribe') transcribe();
    if (id === 'audioAppend') insertTranscript(false);
    if (id === 'audioReplace') {
      if (confirm('Replace all existing meeting notes with this transcript?')) insertTranscript(true);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && recorder && recorder.state === 'recording') status('Recording continues only while the browser allows it. Keep AppDel open and in the foreground.');
  });
  document.addEventListener('DOMContentLoaded', () => setButtons(false, false));
})();