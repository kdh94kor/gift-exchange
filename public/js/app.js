(function () {
  const socket = io();
  const STORAGE_KEY = 'year_end_gift_exchange_session_v1';

  const params = new URLSearchParams(window.location.search);
  const urlRoomRaw = (params.get('room') || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
  let roomId = urlRoomRaw || '';

  let joinMode = urlRoomRaw ? 'join' : 'create';
  let myParticipantId = null;
  let reconnectToken = null;
  let isSpectator = false;
  let selectedGender = 'male';
  let pendingPhotoDataUrl = null;
  let latestRoomState = null;
  let lastRenderedPhase = null;

  // Spin animation tracking so state refreshes don't restart an active spin
  let activeSpinStartedAt = null;
  let spinRafId = null;
  let lastReelIndex = -1;

  // DOM references
  const screens = {
    join: document.getElementById('screen-join'),
    lobby: document.getElementById('screen-lobby'),
    table: document.getElementById('screen-table'),
    draw: document.getElementById('screen-draw'),
    finished: document.getElementById('screen-finished')
  };

  const els = {
    roomCodeBadge: document.getElementById('room-code-badge'),
    playerCountBadge: document.getElementById('player-count-badge'),
    btnShareLink: document.getElementById('btn-share-link'),
    btnCloseRoomTop: document.getElementById('btn-close-room-top'),
    btnMute: document.getElementById('btn-mute'),
    toastContainer: document.getElementById('toast-container'),
    reactionLayer: document.getElementById('reaction-layer'),
    confettiCanvas: document.getElementById('confetti-canvas'),
    snowLayer: document.getElementById('snow-layer'),

    // Join
    modeTabs: document.querySelectorAll('.mode-tab'),
    roomCodeLabel: document.getElementById('room-code-label'),
    inputRoomCode: document.getElementById('input-room-code'),
    btnRandomCode: document.getElementById('btn-random-code'),
    roomCodeHint: document.getElementById('room-code-hint'),
    joinPreviewAvatar: document.getElementById('join-preview-avatar'),
    genderButtons: document.querySelectorAll('.gender-option'),
    inputName: document.getElementById('input-name'),
    btnJoin: document.getElementById('btn-join'),
    joinError: document.getElementById('join-error'),

    // Lobby
    myGiftStatus: document.getElementById('my-gift-status'),
    giftPreviewWrap: document.getElementById('gift-preview-wrap'),
    giftPreviewImg: document.getElementById('gift-preview-img'),
    giftPreviewPlaceholder: document.getElementById('gift-preview-placeholder'),
    inputCamera: document.getElementById('input-camera'),
    inputAlbum: document.getElementById('input-album'),
    btnOpenCamera: document.getElementById('btn-open-camera'),
    btnOpenAlbum: document.getElementById('btn-open-album'),
    inputGiftHint: document.getElementById('input-gift-hint'),
    btnSubmitGift: document.getElementById('btn-submit-gift'),
    readyCountText: document.getElementById('ready-count-text'),
    lobbyParticipantsGrid: document.getElementById('lobby-participants-grid'),
    hostLobbyControls: document.getElementById('host-lobby-controls'),
    chkAutoStart: document.getElementById('chk-auto-start'),
    btnStartGame: document.getElementById('btn-start-game'),
    startHintText: document.getElementById('start-hint-text'),
    guestLobbyWait: document.getElementById('guest-lobby-wait'),

    // Table
    tableBannerText: document.getElementById('table-banner-text'),
    remainingGiftsCount: document.getElementById('remaining-gifts-count'),
    tableSeats: document.getElementById('table-seats'),
    btnVolunteer: document.getElementById('btn-volunteer'),
    alreadyDrawnNote: document.getElementById('already-drawn-note'),
    walkingNote: document.getElementById('walking-note'),

    // Draw
    drawProgressBadge: document.getElementById('draw-progress-badge'),
    drawTitle: document.getElementById('draw-title'),
    rouletteBox: document.getElementById('roulette-box'),
    rouletteCover: document.getElementById('roulette-cover'),
    rouletteImg: document.getElementById('roulette-img'),
    stageCharacterArea: document.getElementById('stage-character-area'),
    celebrateBox: document.getElementById('celebrate-box'),
    celebrateGiftImg: document.getElementById('celebrate-gift-img'),
    celebrateCharacterArea: document.getElementById('celebrate-character-area'),
    celebrateOwnerName: document.getElementById('celebrate-owner-name'),
    celebrateGiftHint: document.getElementById('celebrate-gift-hint'),
    btnSpin: document.getElementById('btn-spin'),
    btnFinishTurn: document.getElementById('btn-finish-turn'),
    btnCancelTurn: document.getElementById('btn-cancel-turn'),
    drawWaitNote: document.getElementById('draw-wait-note'),

    // Finished
    finishedResultsList: document.getElementById('finished-results-list'),
    btnResetGame: document.getElementById('btn-reset-game'),
    btnCloseRoomFinish: document.getElementById('btn-close-room-finish'),
    finishedGuestNote: document.getElementById('finished-guest-note'),

    // Share modal
    modalShare: document.getElementById('modal-share'),
    btnCloseShare: document.getElementById('btn-close-share'),
    inputShareUrl: document.getElementById('input-share-url'),
    btnCopyUrl: document.getElementById('btn-copy-url')
  };

  function initSnowfall() {
    const flakes = ['❄', '✦', '•', '❅'];
    for (let i = 0; i < 24; i++) {
      const span = document.createElement('span');
      span.className = 'snowflake';
      span.textContent = flakes[i % flakes.length];
      span.style.left = `${Math.random() * 100}%`;
      span.style.fontSize = `${10 + Math.random() * 12}px`;
      span.style.animationDuration = `${6 + Math.random() * 7}s`;
      span.style.animationDelay = `${-Math.random() * 10}s`;
      els.snowLayer.appendChild(span);
    }
  }

  function showToast(msg) {
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = msg;
    els.toastContainer.appendChild(div);
    setTimeout(() => div.remove(), 2800);
  }

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle('active', key === name);
    });
  }

  function renderJoinPreview() {
    els.joinPreviewAvatar.innerHTML = window.Characters.renderCharacterHTML({
      gender: selectedGender,
      colorIndex: selectedGender === 'female' ? 5 : 0,
      accessoryIndex: selectedGender === 'female' ? 2 : 0,
      pose: 'stage_ready',
      size: 92
    });
  }

  function saveSession(data) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (_e) {}
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('이미지 변환에 실패했습니다.'));
        img.onload = () => {
          const maxDim = 512;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleFileSelected(file) {
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      pendingPhotoDataUrl = compressed;
      els.giftPreviewImg.src = compressed;
      els.giftPreviewImg.hidden = false;
      els.giftPreviewPlaceholder.hidden = true;
      els.giftPreviewWrap.classList.remove('empty');
      els.btnSubmitGift.disabled = false;
      els.btnSubmitGift.textContent = '🎁 이 사진으로 선물 등록하기!';
    } catch (err) {
      showToast(err.message || '사진 처리 중 오류가 발생했습니다.');
    }
  }

  // Confetti burst
  function launchConfetti() {
    const canvas = els.confettiCanvas;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#ffd166', '#e63946', '#2a9d8f', '#ffffff', '#ff758f', '#4ea8de'];
    const particles = Array.from({ length: 85 }, () => ({
      x: Math.random() * canvas.width,
      y: -15 - Math.random() * 140,
      w: 6 + Math.random() * 7,
      h: 8 + Math.random() * 9,
      vx: (Math.random() - 0.5) * 5,
      vy: 3 + Math.random() * 5.5,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.25,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frame = 0;
    function step() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.rot += p.vRot;
        if (p.y < canvas.height + 30) alive = true;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      frame++;
      if (alive && frame < 190) {
        requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    requestAnimationFrame(step);
  }

  const MAX_FLOATING_ELEMENTS = 25;

  function trimFloatingLayer() {
    while (els.reactionLayer.children.length >= MAX_FLOATING_ELEMENTS) {
      els.reactionLayer.firstElementChild.remove();
    }
  }

  function appendFloatingElement(el, fallbackMs) {
    trimFloatingLayer();
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      el.remove();
    };
    el.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, fallbackMs);
    els.reactionLayer.appendChild(el);
  }

  function wrapTextByChars(text, maxPerLine = 7) {
    const chars = Array.from(String(text));
    const lines = [];
    for (let i = 0; i < chars.length; i += maxPerLine) {
      lines.push(chars.slice(i, i + maxPerLine).join(''));
    }
    return lines.join('\n');
  }

  function spawnFloatingReaction(emoji, senderName) {
    const el = document.createElement('div');
    el.className = 'floating-reaction';
    el.style.left = `${12 + Math.random() * 74}%`;
    el.innerHTML = `
      <span class="emoji">${emoji}</span>
      <span class="sender">${escapeHtml(senderName)}</span>
    `;
    appendFloatingElement(el, 2300);
  }

  function spawnFloatingChat(message, senderName) {
    const wrapped = wrapTextByChars(message, 7);
    const el = document.createElement('div');
    el.className = 'floating-chat';
    el.style.left = `${10 + Math.random() * 58}%`;
    el.innerHTML = `
      <div class="chat-bubble">${escapeHtml(wrapped)}</div>
      <span class="sender">${escapeHtml(senderName)}</span>
    `;
    appendFloatingElement(el, 3400);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderLobby(state) {
    const isHost = state.hostId === myParticipantId;
    const readyCount = state.participants.filter((p) => p.hasGift).length;
    const totalCount = state.participants.length;

    els.readyCountText.textContent = `${readyCount} / ${totalCount} 촬영 완료`;

    if (state.myGiftPhoto) {
      els.myGiftStatus.textContent = '등록 완료 ✓';
      els.myGiftStatus.className = 'status-tag ready';
      if (!pendingPhotoDataUrl) {
        els.giftPreviewImg.src = state.myGiftPhoto;
        els.giftPreviewImg.hidden = false;
        els.giftPreviewPlaceholder.hidden = true;
        els.giftPreviewWrap.classList.remove('empty');
        els.btnSubmitGift.disabled = false;
        els.btnSubmitGift.textContent = '✨ 선물 정보 수정하기';
      }
      if (!els.inputGiftHint.value && state.myGiftHint) {
        els.inputGiftHint.value = state.myGiftHint;
      }
    } else {
      els.myGiftStatus.textContent = '촬영 필요';
      els.myGiftStatus.className = 'status-tag pending';
      if (!pendingPhotoDataUrl) {
        els.giftPreviewImg.removeAttribute('src');
        els.giftPreviewImg.hidden = true;
        els.giftPreviewPlaceholder.hidden = false;
        els.giftPreviewWrap.classList.add('empty');
        els.btnSubmitGift.disabled = true;
        els.btnSubmitGift.textContent = '🎁 선물 등록 완료!';
      }
    }

    els.lobbyParticipantsGrid.innerHTML = state.participants
      .map((p) => {
        const isMe = p.id === myParticipantId;
        const canKick = isHost && !isMe;
        return `
          <div class="participant-tile ${isMe ? 'is-me' : ''} ${p.online ? '' : 'offline'}">
            ${canKick ? `<button class="kick-btn" type="button" data-kick-id="${p.id}" title="내보내기">✕</button>` : ''}
            ${window.Characters.renderCharacterHTML({
              gender: p.gender,
              colorIndex: p.colorIndex,
              accessoryIndex: p.accessoryIndex,
              pose: p.hasGift ? 'stage_ready' : 'idle',
              size: 54
            })}
            <div class="tile-name">${escapeHtml(p.name)}${p.id === state.hostId ? ' 👑' : ''}</div>
            <span class="tile-badge ${p.hasGift ? 'ready' : 'waiting'}">
              ${p.hasGift ? '🎁 준비완료' : '📷 촬영중'}${p.online ? '' : ' (오프라인)'}
            </span>
          </div>
        `;
      })
      .join('');

    els.hostLobbyControls.hidden = !isHost;
    els.guestLobbyWait.hidden = isHost;

    if (isHost) {
      els.chkAutoStart.checked = Boolean(state.autoStartWhenAllReady);
      els.btnStartGame.disabled = !state.canStart;
      if (totalCount < 2) {
        els.startHintText.textContent = '최소 2명 이상 모여야 시작할 수 있어요!';
      } else if (!state.canStart) {
        const pending = state.participants.filter((p) => !p.hasGift);
        const pendingNames = pending.map((p) => p.name).join(', ');
        const hasOfflinePending = pending.some((p) => !p.online);
        els.startHintText.textContent = hasOfflinePending
          ? `아직 촬영 중: ${pendingNames} (오프라인 인원은 ✕ 버튼으로 내보낼 수 있어요)`
          : `아직 촬영 중: ${pendingNames}`;
      } else {
        els.startHintText.textContent = '모두 촬영 완료! 바로 교환식으로 이동할 수 있어요 🎉';
      }
    }
  }

  /**
   * Updates circular table seats via DOM node reuse (diff by data-pid)
   * so CSS left/top transitions smoothly animate the volunteer walking to the front stage.
   */
  function renderTableArena(state) {
    const remainingCount = state.participants.filter((p) => !p.hasDrawn).length;
    els.remainingGiftsCount.textContent = remainingCount;

    const activeDrawer = state.participants.find((p) => p.id === state.activeDrawerId);
    const isWalking = state.phase === 'walking_to_stage' && activeDrawer;

    if (isWalking) {
      els.tableBannerText.innerHTML = `<strong>${escapeHtml(activeDrawer.name)}</strong>님이 "저요저요!" 하며 무대로 걸어가고 있어요! 🙋`;
    } else {
      els.tableBannerText.innerHTML = `원형 테이블에 모두 모였어요! 뽑고 싶은 분이 <strong>저요저요!</strong>를 눌러주세요`;
    }

    const total = Math.max(1, state.participants.length);
    const activeIds = new Set(state.participants.map((p) => p.id));

    // Remove departed participants
    Array.from(els.tableSeats.children).forEach((node) => {
      if (!activeIds.has(node.dataset.pid)) {
        node.remove();
      }
    });

    state.participants.forEach((p, idx) => {
      let node = els.tableSeats.querySelector(`[data-pid="${p.id}"]`);
      if (!node) {
        node = document.createElement('div');
        node.className = 'seat-char';
        node.dataset.pid = p.id;
        els.tableSeats.appendChild(node);
      }

      const isWalker = isWalking && p.id === state.activeDrawerId;
      const isMe = p.id === myParticipantId;

      // Distribute around circular table (center: 50%, 40%; radiusX: 35%, radiusY: 28%)
      // Start at -90deg (top) and wrap around, leaving bottom front stage clear visually
      const angle = -Math.PI / 2 + (idx / total) * Math.PI * 2;
      const seatLeft = 50 + Math.cos(angle) * 35;
      const seatTop = 40 + Math.sin(angle) * 26;

      node.style.left = isWalker ? '50%' : `${seatLeft}%`;
      node.style.top = isWalker ? '83%' : `${seatTop}%`;

      node.classList.toggle('is-walking', Boolean(isWalker));
      node.classList.toggle('is-me', isMe);
      node.classList.toggle('has-drawn', Boolean(p.hasDrawn));

      const charSize = total >= 9 ? 46 : 54;
      const pose = isWalker ? 'walking' : 'seated';
      const bubbleHtml = isWalker ? `<div class="char-bubble">저요저요! 🙋</div>` : '';
      const doneMark = p.hasDrawn ? `<span class="seat-done-mark">🎁 완료</span>` : '';

      node.innerHTML = `
        ${bubbleHtml}
        ${window.Characters.renderCharacterHTML({
          gender: p.gender,
          colorIndex: p.colorIndex,
          accessoryIndex: p.accessoryIndex,
          pose,
          size: charSize
        })}
        <span class="seat-name-tag">${escapeHtml(p.name)}</span>
        ${doneMark}
      `;
    });

    const me = state.participants.find((p) => p.id === myParticipantId);
    const canVolunteer = Boolean(
      state.phase === 'table' && me && !me.hasDrawn && !isSpectator
    );

    els.btnVolunteer.hidden = !canVolunteer;
    els.walkingNote.hidden = state.phase !== 'walking_to_stage';
    els.alreadyDrawnNote.hidden = !(state.phase === 'table' && me && me.hasDrawn);
  }

  function stopSpinAnimation() {
    if (spinRafId) {
      cancelAnimationFrame(spinRafId);
      spinRafId = null;
    }
    activeSpinStartedAt = null;
    lastReelIndex = -1;
  }

  function startRouletteAnimation(spinData) {
    if (
      !spinData ||
      !Array.isArray(spinData.reelPhotos) ||
      !Array.isArray(spinData.reelIndices) ||
      spinData.reelPhotos.length === 0 ||
      spinData.reelIndices.length === 0
    ) {
      return;
    }
    if (activeSpinStartedAt === spinData.startedAt) return;

    stopSpinAnimation();
    activeSpinStartedAt = spinData.startedAt;
    lastReelIndex = -1;

    els.rouletteCover.hidden = true;
    els.rouletteImg.hidden = false;

    const totalItems = spinData.reelIndices.length;
    const duration = spinData.durationMs || 6200;

    // Precompute exact landing timestamps for each frame so the reel spins
    // very fast at the start, decelerates smoothly toward the end, and lands
    // on the final winning photo right at `duration` (followed by ~0.7s pause).
    const frameTimes = Array.from({ length: totalItems }, (_, i) => {
      if (totalItems <= 1) return 0;
      const u = i / (totalItems - 1);
      return duration * (0.35 * u + 0.65 * Math.pow(u, 4.2));
    });

    function tick() {
      const elapsed = Math.max(0, Date.now() - spinData.startedAt);
      const t = Math.min(1, elapsed / duration);

      let idx = 0;
      for (let i = totalItems - 1; i >= 0; i--) {
        if (elapsed >= frameTimes[i]) {
          idx = i;
          break;
        }
      }

      if (idx !== lastReelIndex) {
        lastReelIndex = idx;
        const photoIdx = spinData.reelIndices[idx];
        const photo = spinData.reelPhotos[photoIdx];
        if (photo) {
          els.rouletteImg.src = photo;
        }
        els.rouletteImg.classList.remove('tick-pop');
        void els.rouletteImg.offsetWidth;
        els.rouletteImg.classList.add('tick-pop');
        window.Sound.playTick(t);
      }

      if (idx < totalItems - 1 && t < 1) {
        spinRafId = requestAnimationFrame(tick);
      } else {
        spinRafId = null;
      }
    }

    spinRafId = requestAnimationFrame(tick);
  }

  let celebratedSpinKey = null;

  function resetDrawStageUI() {
    celebratedSpinKey = null;
    els.celebrateBox.hidden = true;
    els.celebrateGiftImg.removeAttribute('src');
    els.celebrateCharacterArea.innerHTML = '';
    els.celebrateOwnerName.textContent = '';
    els.celebrateGiftHint.textContent = '';
    els.celebrateGiftHint.hidden = true;
    els.rouletteImg.removeAttribute('src');
    els.rouletteImg.hidden = true;
    els.rouletteCover.hidden = false;
  }

  function renderDrawStage(state) {
    const drawer = state.participants.find((p) => p.id === state.activeDrawerId);
    const totalCount = state.participants.length;
    const currentTurnNum = state.drawOrder.length + (state.phase === 'celebrating' ? 0 : 1);
    const isMyTurn = state.activeDrawerId === myParticipantId;
    const isHost = state.hostId === myParticipantId;

    els.drawProgressBadge.textContent = `${Math.min(currentTurnNum, totalCount)} / ${totalCount}번째 뽑기`;
    els.drawTitle.textContent = drawer
      ? `🎤 무대 위 주인공: ${drawer.name}`
      : '무대 위 주인공';

    if (state.phase === 'draw_ready') {
      stopSpinAnimation();
      resetDrawStageUI();
      els.rouletteBox.hidden = false;
      els.stageCharacterArea.hidden = false;
      els.stageCharacterArea.classList.remove('nervous');

      if (drawer) {
        els.stageCharacterArea.innerHTML = window.Characters.renderCharacterHTML({
          gender: drawer.gender,
          colorIndex: drawer.colorIndex,
          accessoryIndex: drawer.accessoryIndex,
          pose: 'stage_ready',
          size: 96
        });
      }

      els.btnSpin.hidden = !(isMyTurn || isHost);
      els.btnFinishTurn.hidden = true;
      els.btnCancelTurn.hidden = !(isHost && (!isMyTurn || (drawer && !drawer.online)));
      els.drawWaitNote.hidden = isMyTurn || isHost;
      els.drawWaitNote.textContent = `${drawer ? drawer.name : '주인공'}님이 뽑기 버튼을 누르길 기다리는 중...`;
    } else if (state.phase === 'spinning') {
      els.rouletteBox.hidden = false;
      els.stageCharacterArea.hidden = false;
      els.stageCharacterArea.classList.add('nervous');
      els.celebrateBox.hidden = true;

      if (drawer) {
        els.stageCharacterArea.innerHTML = window.Characters.renderCharacterHTML({
          gender: drawer.gender,
          colorIndex: drawer.colorIndex,
          accessoryIndex: drawer.accessoryIndex,
          pose: 'nervous',
          size: 96
        });
      }

      els.btnSpin.hidden = true;
      els.btnFinishTurn.hidden = true;
      els.btnCancelTurn.hidden = true;
      els.drawWaitNote.hidden = false;
      els.drawWaitNote.textContent = '두근두근... 어떤 선물이 뽑힐까요?! 🎁';

      startRouletteAnimation(state.currentSpin);
    } else if (state.phase === 'celebrating') {
      stopSpinAnimation();
      els.rouletteBox.hidden = true;
      els.stageCharacterArea.hidden = true;
      els.celebrateBox.hidden = false;

      const winner = state.currentSpin && state.currentSpin.winner;
      if (winner) {
        els.celebrateGiftImg.src = winner.photo;
        els.celebrateOwnerName.textContent = `🎁 ${winner.ownerName}님이 준비한 선물!`;
        if (winner.hint) {
          els.celebrateGiftHint.textContent = `"${winner.hint}"`;
          els.celebrateGiftHint.hidden = false;
        } else {
          els.celebrateGiftHint.hidden = true;
        }
      }

      if (drawer) {
        els.celebrateCharacterArea.innerHTML = window.Characters.renderCharacterHTML({
          gender: drawer.gender,
          colorIndex: drawer.colorIndex,
          accessoryIndex: drawer.accessoryIndex,
          pose: 'celebrating',
          size: 110
        });
      }

      const spinKey = state.currentSpin ? state.currentSpin.startedAt : 'done';
      if (celebratedSpinKey !== spinKey) {
        celebratedSpinKey = spinKey;
        window.Sound.playFanfare();
        launchConfetti();
      }

      const remaining = state.participants.filter((p) => !p.hasDrawn).length;
      els.btnSpin.hidden = true;
      els.btnFinishTurn.hidden = !(isMyTurn || isHost);
      els.btnCancelTurn.hidden = true;
      els.btnFinishTurn.textContent =
        remaining === 0 ? '🎉 전체 선물교환 결과 보기!' : '✨ 다음 사람 차례로! (테이블로)';
      els.drawWaitNote.hidden = isMyTurn || isHost;
      els.drawWaitNote.textContent = `${drawer ? drawer.name : '주인공'}님이 선물을 감상하고 있어요!`;
    }
  }

  function renderFinished(state) {
    stopSpinAnimation();
    const isHost = state.hostId === myParticipantId;
    els.btnResetGame.hidden = !isHost;
    els.btnCloseRoomFinish.hidden = !isHost;
    els.finishedGuestNote.hidden = isHost;

    els.finishedResultsList.innerHTML = state.drawOrder
      .map((entry, idx) => {
        return `
          <div class="result-card">
            ${window.Characters.renderCharacterHTML({
              gender: entry.drawerGender,
              colorIndex: entry.drawerColorIndex,
              accessoryIndex: entry.drawerAccessoryIndex,
              pose: 'celebrating',
              size: 56
            })}
            <div class="result-info">
              <div class="result-line">${idx + 1}. ${escapeHtml(entry.drawerName)}님이 받은 선물</div>
              <div class="result-from">🎁 ${escapeHtml(entry.giftOwnerName)}님의 선물</div>
              ${entry.giftHint ? `<div class="result-hint">"${escapeHtml(entry.giftHint)}"</div>` : ''}
            </div>
            ${entry.giftPhoto ? `<img class="result-gift-thumb" src="${entry.giftPhoto}" alt="선물 사진" />` : ''}
          </div>
        `;
      })
      .join('');
  }

  function resetLobbyGiftUI() {
    pendingPhotoDataUrl = null;
    els.giftPreviewImg.removeAttribute('src');
    els.giftPreviewImg.hidden = true;
    els.giftPreviewPlaceholder.hidden = false;
    els.giftPreviewWrap.classList.add('empty');
    els.inputGiftHint.value = '';
    els.inputCamera.value = '';
    els.inputAlbum.value = '';
    els.btnSubmitGift.disabled = true;
    els.btnSubmitGift.textContent = '🎁 선물 등록 완료!';
  }

  function renderState(state) {
    const prevPhase = lastRenderedPhase;
    latestRoomState = state;
    els.roomCodeBadge.textContent = `방: ${state.roomId}`;
    els.playerCountBadge.textContent = `${state.participants.length}명`;

    // Spectators can join properly when the host resets back to the lobby
    if (state.phase === 'lobby' && isSpectator && !myParticipantId) {
      isSpectator = false;
      lastRenderedPhase = state.phase;
      showScreen('join');
      showToast('새 게임이 시작되었어요! 이름과 성별을 입력해 참여하세요 🎉');
      return;
    }

    // If not yet joined (and not spectator), stay on join screen
    if (!myParticipantId && !isSpectator) {
      els.btnCloseRoomTop.hidden = true;
      lastRenderedPhase = state.phase;
      showScreen('join');
      return;
    }

    els.btnCloseRoomTop.hidden = !(myParticipantId && state.hostId === myParticipantId);

    if (state.phase === 'lobby') {
      stopSpinAnimation();
      resetDrawStageUI();
      if (prevPhase && prevPhase !== 'lobby') {
        resetLobbyGiftUI();
      }
      showScreen('lobby');
      renderLobby(state);
    } else if (state.phase === 'table' || state.phase === 'walking_to_stage') {
      stopSpinAnimation();
      resetDrawStageUI();
      showScreen('table');
      renderTableArena(state);
    } else if (
      state.phase === 'draw_ready' ||
      state.phase === 'spinning' ||
      state.phase === 'celebrating'
    ) {
      showScreen('draw');
      renderDrawStage(state);
    } else if (state.phase === 'finished') {
      showScreen('finished');
      renderFinished(state);
    }
    lastRenderedPhase = state.phase;
  }

  function generateRandomRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'PARTY';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  function updateJoinModeUI() {
    els.modeTabs.forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.mode === joinMode);
    });
    if (joinMode === 'create') {
      els.roomCodeLabel.textContent = '방 코드 정하기';
      els.roomCodeHint.textContent = '단톡방에 공유할 고유 방 코드를 입력하세요 (영문/숫자 3~20자, 중복 불가)';
      els.btnRandomCode.hidden = false;
      els.btnJoin.textContent = '👑 방 만들고 입장하기';
    } else {
      els.roomCodeLabel.textContent = '참여할 방 코드';
      els.roomCodeHint.textContent = '방장에게 받은 방 코드를 입력하세요';
      els.btnRandomCode.hidden = true;
      els.btnJoin.textContent = '🎉 파티 입장하기';
    }
  }

  function syncUrlRoomParam(code) {
    if (!code) return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    window.history.replaceState(null, '', url.toString());
  }

  // Event listeners
  els.modeTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      window.Sound.unlock();
      window.Sound.playPop();
      joinMode = tab.dataset.mode === 'join' ? 'join' : 'create';
      els.joinError.hidden = true;
      updateJoinModeUI();
    });
  });

  els.btnRandomCode.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    els.inputRoomCode.value = generateRandomRoomCode();
    els.joinError.hidden = true;
  });

  els.genderButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      window.Sound.unlock();
      window.Sound.playPop();
      selectedGender = btn.dataset.gender;
      els.genderButtons.forEach((b) => b.classList.toggle('active', b === btn));
      renderJoinPreview();
    });
  });

  function handleSessionSuccess(res, payload) {
    els.joinError.hidden = true;
    roomId = res.roomId;
    myParticipantId = res.participantId;
    reconnectToken = res.reconnectToken || reconnectToken || null;
    isSpectator = Boolean(res.isSpectator);
    syncUrlRoomParam(res.roomId);
    els.roomCodeBadge.textContent = `방: ${res.roomId}`;

    saveSession({
      roomId: res.roomId,
      participantId: res.participantId,
      reconnectToken,
      name: payload.name,
      gender: payload.gender
    });
    if (isSpectator) {
      showToast('이미 진행 중인 파티라 구경 모드로 입장했어요!');
    }
    if (latestRoomState) {
      renderState(latestRoomState);
    }
  }

  function attemptCreate(payload) {
    socket.emit('room:create', payload, (res) => {
      if (!res || !res.ok) {
        els.joinError.textContent = (res && res.error) || '방 생성에 실패했습니다.';
        els.joinError.hidden = false;
        return;
      }
      handleSessionSuccess(res, payload);
    });
  }

  function attemptJoin(payload) {
    socket.emit('room:join', payload, (res) => {
      if (!res || !res.ok) {
        if (res && res.clearSession) {
          sessionStorage.removeItem(STORAGE_KEY);
          myParticipantId = null;
          reconnectToken = null;
        }
        els.joinError.textContent = (res && res.error) || '입장에 실패했습니다.';
        els.joinError.hidden = false;
        return;
      }
      handleSessionSuccess(res, payload);
    });
  }

  els.btnJoin.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    const rawCode = els.inputRoomCode.value.trim();
    const name = els.inputName.value.trim();

    if (!/^[a-zA-Z0-9_-]{3,20}$/.test(rawCode)) {
      els.joinError.textContent = '방 코드는 영문, 숫자, -, _ 조합 3~20자로 입력해주세요!';
      els.joinError.hidden = false;
      return;
    }
    if (!name) {
      els.joinError.textContent = '본인 이름을 입력해주세요!';
      els.joinError.hidden = false;
      return;
    }

    if (joinMode === 'create') {
      attemptCreate({
        roomCode: rawCode,
        name,
        gender: selectedGender
      });
    } else {
      attemptJoin({
        roomId: rawCode,
        name,
        gender: selectedGender
      });
    }
  });

  els.inputName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      els.btnJoin.click();
    }
  });

  els.btnOpenCamera.addEventListener('click', () => {
    window.Sound.unlock();
    els.inputCamera.value = '';
    els.inputCamera.click();
  });

  els.btnOpenAlbum.addEventListener('click', () => {
    window.Sound.unlock();
    els.inputAlbum.value = '';
    els.inputAlbum.click();
  });

  els.inputCamera.addEventListener('change', (e) => handleFileSelected(e.target.files[0]));
  els.inputAlbum.addEventListener('change', (e) => handleFileSelected(e.target.files[0]));

  els.btnSubmitGift.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    const photoToSend = pendingPhotoDataUrl || (latestRoomState && latestRoomState.myGiftPhoto);
    if (!photoToSend) {
      showToast('먼저 선물 사진을 촬영하거나 선택해주세요!');
      return;
    }
    els.btnSubmitGift.disabled = true;
    socket.emit(
      'gift:upload',
      {
        photoDataUrl: photoToSend,
        hint: els.inputGiftHint.value.trim()
      },
      (res) => {
        els.btnSubmitGift.disabled = false;
        if (!res || !res.ok) {
          showToast((res && res.error) || '등록에 실패했습니다.');
          return;
        }
        pendingPhotoDataUrl = null;
        showToast('선물이 비밀리에 등록되었어요! 🎁');
      }
    );
  });

  els.lobbyParticipantsGrid.addEventListener('click', (e) => {
    const kickBtn = e.target.closest('[data-kick-id]');
    if (!kickBtn) return;
    socket.emit('host:kick', { targetId: kickBtn.dataset.kickId });
  });

  els.chkAutoStart.addEventListener('change', () => {
    socket.emit('host:toggleAutoStart', { enabled: els.chkAutoStart.checked });
  });

  els.btnStartGame.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    socket.emit('game:start', {}, (res) => {
      if (res && !res.ok && res.error) showToast(res.error);
    });
  });

  els.btnVolunteer.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    socket.emit('draw:volunteer', {}, (res) => {
      if (res && !res.ok && res.error) showToast(res.error);
    });
  });

  els.btnSpin.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    els.btnSpin.disabled = true;
    socket.emit('draw:spin', {}, (res) => {
      els.btnSpin.disabled = false;
      if (res && !res.ok && res.error) showToast(res.error);
    });
  });

  els.btnFinishTurn.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    socket.emit('draw:finishTurn');
  });

  els.btnCancelTurn.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    socket.emit('draw:cancelTurn', {}, (res) => {
      if (res && !res.ok && res.error) showToast(res.error);
    });
  });

  function requestCloseRoom() {
    window.Sound.unlock();
    window.Sound.playPop();
    const ok = window.confirm(
      '정말 방을 종료할까요?\n모든 참여자가 나가게 되며 현재 방 코드는 즉시 해제됩니다.'
    );
    if (!ok) return;
    socket.emit('room:close', {}, (res) => {
      if (res && !res.ok && res.error) showToast(res.error);
    });
  }

  els.btnCloseRoomTop.addEventListener('click', requestCloseRoom);
  els.btnCloseRoomFinish.addEventListener('click', requestCloseRoom);

  els.btnResetGame.addEventListener('click', () => {
    window.Sound.unlock();
    window.Sound.playPop();
    resetLobbyGiftUI();
    socket.emit('game:reset');
  });

  document.querySelectorAll('[data-reaction-bar]').forEach((bar) => {
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-emoji]');
      if (!btn) return;
      window.Sound.unlock();
      socket.emit('reaction:send', { emoji: btn.dataset.emoji });
    });
  });

  let lastChatSentAt = 0;
  document.querySelectorAll('[data-chat-bar]').forEach((bar) => {
    const input = bar.querySelector('.chat-input');
    const sendBtn = bar.querySelector('.btn-chat-send');
    if (!input || !sendBtn) return;

    const sendChat = () => {
      const message = input.value.trim();
      if (!message) return;
      const now = Date.now();
      if (now - lastChatSentAt < 500) return;
      lastChatSentAt = now;
      window.Sound.unlock();
      socket.emit('chat:send', { message });
      input.value = '';
    };

    sendBtn.addEventListener('click', sendChat);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        sendChat();
      }
    });
  });

  // Share modal
  els.btnShareLink.addEventListener('click', () => {
    els.inputShareUrl.value = window.location.href;
    els.modalShare.hidden = false;
  });

  els.btnCloseShare.addEventListener('click', () => {
    els.modalShare.hidden = true;
  });

  els.modalShare.addEventListener('click', (e) => {
    if (e.target === els.modalShare) {
      els.modalShare.hidden = true;
    }
  });

  els.btnCopyUrl.addEventListener('click', async () => {
    const url = els.inputShareUrl.value;
    try {
      await navigator.clipboard.writeText(url);
      showToast('단톡방 공유 링크가 복사되었어요! 📋');
      els.modalShare.hidden = true;
    } catch (_e) {
      els.inputShareUrl.select();
      document.execCommand('copy');
      showToast('링크가 복사되었어요!');
      els.modalShare.hidden = true;
    }
  });

  els.btnMute.addEventListener('click', () => {
    const next = !window.Sound.isMuted();
    window.Sound.setMuted(next);
    els.btnMute.textContent = next ? '🔇' : '🔊';
  });

  // Socket events
  socket.on('room:state', (state) => {
    renderState(state);
  });

  socket.on('reaction:burst', ({ emoji, senderName }) => {
    spawnFloatingReaction(emoji, senderName);
  });

  socket.on('chat:burst', ({ message, senderName }) => {
    if (message) spawnFloatingChat(message, senderName);
  });

  socket.on('room:notice', ({ message }) => {
    if (message) showToast(message);
  });

  socket.on('room:closed', ({ message }) => {
    stopSpinAnimation();
    resetDrawStageUI();
    resetLobbyGiftUI();
    roomId = '';
    myParticipantId = null;
    reconnectToken = null;
    isSpectator = false;
    latestRoomState = null;
    lastRenderedPhase = null;
    els.btnCloseRoomTop.hidden = true;
    els.roomCodeBadge.textContent = '대기 중';
    els.playerCountBadge.textContent = '0명';
    sessionStorage.removeItem(STORAGE_KEY);
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('room');
    window.history.replaceState(null, '', cleanUrl.toString());
    joinMode = 'create';
    els.inputRoomCode.value = generateRandomRoomCode();
    updateJoinModeUI();
    showScreen('join');
    showToast(message || '방이 종료되었습니다.');
  });

  socket.on('session:kicked', ({ message }) => {
    myParticipantId = null;
    reconnectToken = null;
    isSpectator = false;
    sessionStorage.removeItem(STORAGE_KEY);
    showToast(message || '방에서 내보내졌습니다.');
    showScreen('join');
  });

  socket.on('connect', () => {
    const saved = loadSession();
    const targetRoom = roomId || (saved && saved.roomId);
    if (saved && targetRoom && saved.roomId === targetRoom && saved.participantId && saved.reconnectToken) {
      attemptJoin({
        roomId: saved.roomId,
        participantId: saved.participantId,
        reconnectToken: saved.reconnectToken,
        name: saved.name,
        gender: saved.gender
      });
    }
  });

  // Boot
  initSnowfall();
  renderJoinPreview();
  if (roomId) {
    els.inputRoomCode.value = roomId;
    els.roomCodeBadge.textContent = `방: ${roomId}`;
  } else {
    els.inputRoomCode.value = generateRandomRoomCode();
    els.roomCodeBadge.textContent = '대기 중';
  }
  updateJoinModeUI();
})();
