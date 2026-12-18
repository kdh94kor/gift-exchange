/**
 * SSOT business logic for the Year-End Gift Exchange game.
 */

const MAX_NAME_LEN = 12;
const MAX_HINT_LEN = 30;
const MAX_CHAT_LEN = 28;
const MAX_PHOTO_BYTES = 1_500_000;
const ALLOWED_EMOJIS = new Set(['👏', '🎉', '🔥', '🎁', '😂', '❤️']);

function createRoom(roomId) {
  return {
    id: roomId,
    phase: 'lobby', // 'lobby' | 'table' | 'walking_to_stage' | 'draw_ready' | 'spinning' | 'celebrating' | 'finished'
    hostId: null,
    autoStartWhenAllReady: false,
    participants: new Map(),
    activeDrawerId: null,
    currentSpin: null,
    drawOrder: [],
    _timers: new Set()
  };
}

function sanitizeRoomId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
}

function sanitizeCustomRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{3,20}$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizeName(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_NAME_LEN);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeHint(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_HINT_LEN);
}

function sanitizeChatMessage(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, MAX_CHAT_LEN).join('');
}

function sanitizeGender(raw) {
  return raw === 'female' ? 'female' : 'male';
}

function isValidPhotoDataUrl(str) {
  return (
    typeof str === 'string' &&
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(str) &&
    str.length <= MAX_PHOTO_BYTES
  );
}

function isAllowedEmoji(emoji) {
  return typeof emoji === 'string' && ALLOWED_EMOJIS.has(emoji);
}

function canStartGame(room) {
  if (!room || room.participants.size < 2) return false;
  for (const p of room.participants.values()) {
    if (!p.giftPhoto) return false;
  }
  return true;
}

function getTakenGiftOwnerIds(room) {
  return new Set(room.drawOrder.map((entry) => entry.giftOwnerId));
}

function getAvailableGiftOwners(room) {
  const taken = getTakenGiftOwnerIds(room);
  const result = [];
  for (const p of room.participants.values()) {
    if (p.giftPhoto && !taken.has(p.id)) {
      result.push(p);
    }
  }
  return result;
}

/**
 * Derangement-safe random gift assignment.
 * Guarantees the drawer never draws their own gift and prevents
 * leaving the final remaining drawer with only their own gift.
 */
function selectValidGift(room, drawerId) {
  const remainingDrawers = [];
  for (const p of room.participants.values()) {
    if (!p.hasDrawn) remainingDrawers.push(p);
  }

  const availableGiftOwners = getAvailableGiftOwners(room);
  let candidates = availableGiftOwners.filter((g) => g.id !== drawerId);

  if (candidates.length === 0) {
    return null;
  }

  const otherRemainingDrawers = remainingDrawers.filter((p) => p.id !== drawerId);
  if (otherRemainingDrawers.length === 1) {
    const lastPerson = otherRemainingDrawers[0];
    const forced = candidates.filter((g) => g.id === lastPerson.id);
    if (forced.length > 0) {
      candidates = forced;
    }
  }

  const pickedIndex = Math.floor(Math.random() * candidates.length);
  return candidates[pickedIndex];
}

/**
 * Builds the roulette reel sequence of gift photos without duplicating base64 strings.
 * Returns { reelPhotos: string[], reelIndices: number[] } where every photo strictly
 * excludes the drawer's own gift and the final index points to the winner's gift.
 */
function buildReelSequence(room, drawerId, winnerGiftOwnerId, length = 30) {
  const winner = room.participants.get(winnerGiftOwnerId);
  if (!winner || !winner.giftPhoto) return { reelPhotos: [], reelIndices: [] };

  const availableOthers = getAvailableGiftOwners(room).filter(
    (p) => p.id !== drawerId && p.giftPhoto
  );

  // If 1 or fewer remaining gifts exist (e.g., final turn), supplement visual pool
  // with other participants' gifts (still excluding drawer's own gift) for exciting rolling.
  let pool = availableOthers;
  if (pool.length <= 1) {
    const allOthers = [];
    for (const p of room.participants.values()) {
      if (p.id !== drawerId && p.giftPhoto) {
        allOthers.push(p);
      }
    }
    if (allOthers.length > 0) {
      pool = allOthers;
    }
  }

  const byId = new Map();
  for (const item of pool) {
    byId.set(item.id, item);
  }
  byId.set(winner.id, winner);

  const uniqueParticipants = Array.from(byId.values());
  // Shuffle unique photo list so array position never hints at the winner
  for (let i = uniqueParticipants.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = uniqueParticipants[i];
    uniqueParticipants[i] = uniqueParticipants[j];
    uniqueParticipants[j] = tmp;
  }

  const reelPhotos = uniqueParticipants.map((p) => p.giftPhoto);
  const winnerIdx = uniqueParticipants.findIndex((p) => p.id === winner.id);
  const allIndices = uniqueParticipants.map((_, idx) => idx);

  const reelIndices = [];
  let prevIdx = -1;

  for (let i = 0; i < length - 1; i++) {
    let choices = allIndices;
    if (allIndices.length > 1) {
      choices = allIndices.filter((idx) => {
        if (idx === prevIdx) return false;
        if (i === length - 2 && idx === winnerIdx) return false;
        return true;
      });
      if (choices.length === 0) {
        choices = allIndices.filter((idx) => idx !== prevIdx);
      }
      if (choices.length === 0) {
        choices = allIndices;
      }
    }
    const chosenIdx = choices[Math.floor(Math.random() * choices.length)];
    prevIdx = chosenIdx;
    reelIndices.push(chosenIdx);
  }

  reelIndices.push(winnerIdx);

  return { reelPhotos, reelIndices };
}

function serializeRoomState(room, viewerParticipantId) {
  const participants = [];
  for (const p of room.participants.values()) {
    participants.push({
      id: p.id,
      name: p.name,
      gender: p.gender,
      colorIndex: p.colorIndex,
      accessoryIndex: p.accessoryIndex,
      online: p.online,
      hasGift: Boolean(p.giftPhoto),
      hasDrawn: Boolean(p.hasDrawn),
      seatIndex: typeof p.seatIndex === 'number' ? p.seatIndex : 0
    });
  }

  const viewer = viewerParticipantId ? room.participants.get(viewerParticipantId) : null;

  let currentSpin = null;
  if (room.currentSpin && (room.phase === 'spinning' || room.phase === 'celebrating')) {
    const winnerOwner = room.participants.get(room.currentSpin.winnerGiftOwnerId);
    const isSpinning = room.phase === 'spinning';
    currentSpin = {
      drawerId: room.currentSpin.drawerId,
      reelPhotos: isSpinning ? room.currentSpin.reelPhotos : [],
      reelIndices: isSpinning ? room.currentSpin.reelIndices : [],
      startedAt: room.currentSpin.startedAt,
      durationMs: room.currentSpin.durationMs,
      winner:
        room.phase === 'celebrating' && winnerOwner
          ? {
              ownerId: winnerOwner.id,
              ownerName: winnerOwner.name,
              photo: winnerOwner.giftPhoto,
              hint: winnerOwner.giftHint || ''
            }
          : null
    };
  }

  const showResults = room.phase === 'finished';
  const drawOrder = room.drawOrder.map((entry) => {
    const drawer = room.participants.get(entry.drawerId);
    const owner = room.participants.get(entry.giftOwnerId);
    return {
      drawerId: entry.drawerId,
      drawerName: drawer ? drawer.name : entry.drawerName,
      drawerGender: drawer ? drawer.gender : 'male',
      drawerColorIndex: drawer ? drawer.colorIndex : 0,
      drawerAccessoryIndex: drawer ? drawer.accessoryIndex : 0,
      giftOwnerId: entry.giftOwnerId,
      giftOwnerName: owner ? owner.name : entry.giftOwnerName,
      giftPhoto: showResults && owner ? owner.giftPhoto : null,
      giftHint: showResults && owner ? owner.giftHint || '' : ''
    };
  });

  return {
    roomId: room.id,
    phase: room.phase,
    hostId: room.hostId,
    autoStartWhenAllReady: Boolean(room.autoStartWhenAllReady),
    canStart: canStartGame(room),
    activeDrawerId: room.activeDrawerId,
    participants,
    myGiftPhoto: viewer ? viewer.giftPhoto || null : null,
    myGiftHint: viewer ? viewer.giftHint || '' : '',
    currentSpin,
    drawOrder
  };
}

module.exports = {
  createRoom,
  sanitizeRoomId,
  sanitizeCustomRoomCode,
  sanitizeName,
  sanitizeHint,
  sanitizeChatMessage,
  sanitizeGender,
  isValidPhotoDataUrl,
  isAllowedEmoji,
  canStartGame,
  selectValidGift,
  buildReelSequence,
  serializeRoomState
};
