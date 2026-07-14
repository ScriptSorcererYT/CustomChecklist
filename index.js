let entries = [];      // {id, type: 'text'|'image', content: string, checked: bool}
let mode = 'edit';     // 'edit' | 'use'
let recordMode = false; // when true, a "Select" button appears under every entry to record its check animation
let editingId = null;  // id of entry being edited, null when adding
let pendingType = 'text';
let pendingContent = '';

const startScreen = document.getElementById('startScreen');
const appScreen = document.getElementById('appScreen');
const grid = document.getElementById('grid');
const overlay = document.getElementById('overlay');
const modal = document.getElementById('modal');

// ---------- check-animation recording ----------
// These values mirror the .entry rule in index.css. If you change the entry's
// size/colors/radius in the CSS, update them here too so recordings stay in sync.
const ENTRY_STYLE = {
  width: 200,
  height: 300,
  radius: 75,
  borderWidth: 5,
  bgUnchecked: '#ffffff',
  borderUnchecked: 'rgb(153,159,184)',
  bgChecked: 'rgb(210,245,210)',
  borderChecked: 'rgb(60,140,60)'
};

const imageElCache = new Map();

// If an imported image is exactly 16x16, redraw it larger using nearest-neighbor
// scaling (no smoothing) so it's stored crisp rather than as a tiny 16x16 source
// that browsers might blur when displayed. Anything else passes through unchanged.
function upscaleIfPixelArt(dataUrl, callback) {
  const img = new Image();
  img.onload = () => {
    if (img.naturalWidth === 16 && img.naturalHeight === 16) {
      const scale = 20;
      const canvas = document.createElement('canvas');
      canvas.width = 16 * scale;
      canvas.height = 16 * scale;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      callback(canvas.toDataURL('image/png'));
    } else {
      callback(dataUrl);
    }
  };
  img.src = dataUrl;
}
function getImageEl(entry) {
  if (!imageElCache.has(entry.content)) {
    const img = new Image();
    img.src = entry.content;
    imageElCache.set(entry.content, img);
  }
  return imageElCache.get(entry.content);
}

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((l, i) => ctx.fillText(l, x, startY + i * lineHeight));
}

// Bounce keyframes matching the .bounce CSS animation (translateY at each %)
function bounceOffset(t) {
  const kf = [[0, 0], [0.3, -18], [0.55, 0], [0.75, -7], [1, 0]];
  for (let i = 0; i < kf.length - 1; i++) {
    const [t0, y0] = kf[i];
    const [t1, y1] = kf[i + 1];
    if (t >= t0 && t <= t1) {
      return y0 + (y1 - y0) * ((t - t0) / (t1 - t0));
    }
  }
  return 0;
}

function drawEntryFrame(ctx, entry, img, offsetY, checked) {
  const { width: w, height: h, radius: r, borderWidth: bw } = ENTRY_STYLE;
  const canvasH = h + 40; // extra headroom so the upward bounce doesn't clip
  ctx.save();
  ctx.clearRect(0, 0, w, canvasH); // transparent instead of a solid backdrop - only the entry itself is drawn
  ctx.translate(0, offsetY + 20);

  roundRectPath(ctx, bw / 2, bw / 2, w - bw, h - bw, r);
  ctx.fillStyle = checked ? ENTRY_STYLE.bgChecked : ENTRY_STYLE.bgUnchecked;
  ctx.fill();
  ctx.lineWidth = bw;
  ctx.strokeStyle = checked ? ENTRY_STYLE.borderChecked : ENTRY_STYLE.borderUnchecked;
  ctx.stroke();

  ctx.save();
  roundRectPath(ctx, bw / 2, bw / 2, w - bw, h - bw, r);
  ctx.clip();
  const padding = 30;
  if (entry.type === 'image' && img && img.complete && img.naturalWidth) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const maxW = w - padding * 2, maxH = h - padding * 2 - 50;
    const scale = Math.min(maxW / iw, maxH / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.imageSmoothingEnabled = false; // keep pixel art crisp, same as the CSS
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2 - 20, dw, dh);
  } else if (entry.type !== 'image') {
    ctx.fillStyle = '#000';
    ctx.font = '16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    wrapCanvasText(ctx, entry.content || '(empty)', w / 2, h / 2 - 20, w - padding * 2, 20);
  }
  ctx.restore();

  const boxSize = 44, boxX = w / 2 - boxSize / 2, boxY = h - padding - boxSize + 10;
  roundRectPath(ctx, boxX, boxY, boxSize, boxSize, 8);
  ctx.fillStyle = checked ? 'rgb(230,250,230)' : '#fff';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = checked ? ENTRY_STYLE.borderChecked : ENTRY_STYLE.borderUnchecked;
  ctx.stroke();
  if (checked) {
    ctx.fillStyle = ENTRY_STYLE.borderChecked;
    ctx.font = '26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('\u2713', boxX + boxSize / 2, boxY + boxSize / 2 + 2);
  }
  ctx.restore();
}

function recordCheckAnimation(entry) {
  if (typeof MediaRecorder === 'undefined') {
    alert('Recording is not supported in this browser.');
    return;
  }

  entry.checked = false;
  render();

  const img = entry.type === 'image' ? getImageEl(entry) : null;

  // Render at higher-than-display resolution. Low pixel counts make VP9's
  // block-based compression very visible right at the alpha edge, so we
  // scale everything up before drawing and let the context handle the math.
  const RECORD_SCALE = 3;

  const canvas = document.createElement('canvas');
  canvas.width = ENTRY_STYLE.width * RECORD_SCALE;
  canvas.height = (ENTRY_STYLE.height + 40) * RECORD_SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(RECORD_SCALE, RECORD_SCALE);

  const start = () => {
    const stream = canvas.captureStream(30);
    // VP9 is the codec that reliably preserves per-pixel transparency when
    // recording a canvas with transparent regions; VP8/default webm often
    // flattens transparency to black. Fall back gracefully if unsupported.
    let mimeType = 'video/webm';
    if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9')) {
      mimeType = 'video/webm;codecs=vp9';
    } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
      mimeType = 'video/webm;codecs=vp8';
    }
    // A generous bitrate matters more than usual here: compression artifacts
    // are most visible right at the transparent/opaque edge of the shape.
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 12_000_000 });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'check-animation.webm';
      a.click();
      URL.revokeObjectURL(url);
      entry.checked = true;
      render();
    };

    recorder.start();

    const bounceStart = 60;   // ms of still "unchecked" frame before the check happens
    const bounceDuration = 400;
    const totalDuration = 550; // small hold at the end
    const startTime = performance.now();

    function frame(now) {
      const elapsed = now - startTime;
      let checked = elapsed >= bounceStart;
      let offsetY = 0;
      if (checked) {
        const t = Math.min((elapsed - bounceStart) / bounceDuration, 1);
        offsetY = bounceOffset(t);
      }
      drawEntryFrame(ctx, entry, img, offsetY, checked);
      if (elapsed < totalDuration) {
        requestAnimationFrame(frame);
      } else {
        recorder.stop();
      }
    }
    requestAnimationFrame(frame);
  };

  if (img && !img.complete) {
    img.onload = start;
  } else {
    start();
  }
}

document.getElementById('startBlankBtn').onclick = () => {
  entries = [];
  showApp();
};

document.getElementById('startImportBtn').onclick = () => {
  document.getElementById('importFileInput').click();
};

document.getElementById('importFileInput').onchange = (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      entries = Array.isArray(data.entries) ? data.entries : Array.isArray(data) ? data : [];
      showApp();
    } catch (err) {
      alert('Could not read that file as a valid checklist JSON.');
    }
  };
  reader.readAsText(file);
};

function showApp() {
  startScreen.style.display = 'none';
  appScreen.style.display = 'block';
  setMode('edit');
}

document.getElementById('editModeBtn').onclick = () => setMode('edit');
document.getElementById('useModeBtn').onclick = () => setMode('use');

document.getElementById('recordToggleBtn').onclick = () => {
  recordMode = !recordMode;
  document.getElementById('recordToggleBtn').classList.toggle('active', recordMode);
  render();
};

function setMode(m) {
  mode = m;
  document.getElementById('editModeBtn').classList.toggle('active', mode === 'edit');
  document.getElementById('useModeBtn').classList.toggle('active', mode === 'use');
  render();
}

document.getElementById('saveBtn').onclick = () => {
  const blob = new Blob([JSON.stringify({ entries }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'checklist.json';
  a.click();
  URL.revokeObjectURL(url);
};

function render() {
  grid.innerHTML = '';

  entries.forEach(entry => {
    const wrapper = document.createElement('div');
    wrapper.className = 'entry-wrapper';

    const box = document.createElement('div');
    box.className = 'entry' + (entry.checked ? ' checked' : '');

    const content = document.createElement('div');
    content.className = 'entry-content';

    if (entry.type === 'image' && entry.content) {
      const img = document.createElement('img');
      img.src = entry.content;
      content.appendChild(img);
    } else {
      const p = document.createElement('p');
      p.textContent = entry.content || '(empty)';
      content.appendChild(p);
    }
    box.appendChild(content);

    if (mode === 'use') {
      const checkBox = document.createElement('div');
      checkBox.className = 'checkBox' + (entry.checked ? ' checked' : '');
      checkBox.textContent = entry.checked ? '\u2713' : '';
      box.appendChild(checkBox);

      box.onclick = () => {
        const wasChecked = entry.checked;
        entry.checked = !entry.checked;
        render();
        if (!wasChecked) {
          const newBox = grid.querySelector(`[data-id="${entry.id}"]`);
          if (newBox) {
            newBox.classList.add('bounce');
            newBox.addEventListener('animationend', () => newBox.classList.remove('bounce'), { once: true });
          }
        }
      };
    }

    box.dataset.id = entry.id;
    wrapper.appendChild(box);

    const controls = document.createElement('div');
    controls.className = 'entry-controls';

    if (recordMode) {
      const selectBtn = document.createElement('button');
      selectBtn.textContent = 'Select';
      selectBtn.onclick = () => recordCheckAnimation(entry);
      controls.appendChild(selectBtn);
      wrapper.appendChild(controls);
    } else if (mode === 'edit') {
      const editBtn = document.createElement('button');
      editBtn.textContent = 'Edit';
      editBtn.onclick = () => openModal(entry.id);
      controls.appendChild(editBtn);
      wrapper.appendChild(controls);
    }

    grid.appendChild(wrapper);
  });

  if (mode === 'edit') {
    const addWrapper = document.createElement('div');
    addWrapper.className = 'entry-wrapper';
    const addBox = document.createElement('div');
    addBox.className = 'entry add-entry';
    addBox.id = 'addEntryButton';
    addBox.textContent = '+';
    addBox.onclick = () => openModal(null);
    addWrapper.appendChild(addBox);
    grid.appendChild(addWrapper);
  }
}

function openModal(id) {
  editingId = id;
  const existing = id ? entries.find(e => e.id === id) : null;
  pendingType = existing ? existing.type : 'text';
  pendingContent = existing ? existing.content : '';
  renderModal();
  overlay.style.display = 'flex';
}

function closeModal() {
  overlay.style.display = 'none';
  editingId = null;
}

function renderModal() {
  modal.innerHTML = '';

  const title = document.createElement('h2');
  title.textContent = editingId ? 'Edit Entry' : 'New Entry';
  modal.appendChild(title);

  const typeSelect = document.createElement('div');
  typeSelect.className = 'typeSelect';
  ['text', 'image'].forEach(t => {
    const btn = document.createElement('button');
    btn.textContent = t === 'text' ? 'Text' : 'Image';
    btn.className = pendingType === t ? 'active' : '';
    btn.onclick = () => { pendingType = t; renderModal(); };
    typeSelect.appendChild(btn);
  });
  modal.appendChild(typeSelect);

  if (pendingType === 'text') {
    const textarea = document.createElement('textarea');
    textarea.placeholder = 'Entry text...';
    textarea.value = pendingContent || '';
    textarea.oninput = (e) => pendingContent = e.target.value;
    modal.appendChild(textarea);
  } else {
    const preview = document.createElement('div');
    preview.className = 'previewBox';
    if (pendingContent) {
      const img = document.createElement('img');
      img.src = pendingContent;
      preview.appendChild(img);
    } else {
      preview.textContent = 'No image selected';
    }
    modal.appendChild(preview);

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        upscaleIfPixelArt(reader.result, (finalDataUrl) => {
          pendingContent = finalDataUrl;
          renderModal();
        });
      };
      reader.readAsDataURL(file);
    };
    modal.appendChild(fileInput);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';

  if (editingId) {
    const delBtn = document.createElement('button');
    delBtn.textContent = 'Delete';
    delBtn.className = 'danger';
    delBtn.onclick = () => {
      entries = entries.filter(e => e.id !== editingId);
      closeModal();
      render();
    };
    actions.appendChild(delBtn);
  }

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = closeModal;
  actions.appendChild(cancelBtn);

  const saveBtn = document.createElement('button');
  saveBtn.textContent = editingId ? 'Save' : 'Add';
  saveBtn.className = 'primary';
  saveBtn.onclick = () => {
    if (editingId) {
      const entry = entries.find(e => e.id === editingId);
      entry.type = pendingType;
      entry.content = pendingContent;
    } else {
      entries.push({
        id: 'e' + Date.now() + Math.random().toString(36).slice(2, 7),
        type: pendingType,
        content: pendingContent,
        checked: false
      });
    }
    closeModal();
    render();
  };
  actions.appendChild(saveBtn);

  modal.appendChild(actions);
}

overlay.addEventListener('click', (e) => {
  if (e.target === overlay) closeModal();
});