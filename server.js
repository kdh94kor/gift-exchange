const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const giftLogic = require('./lib/giftLogic');

const PORT = process.env.PORT || 3001;
const WALK_TO_STAGE_MS = 1200;
const SPIN_DURATION_MS = 6200;
const SPIN_COMPLETE_BUFFER_MS = 6900;
const DRAWER_DISCONNECT_GRACE_MS = 10000;
const MAX_ROOMS = 200;
const MAX_PARTICIPANTS_PER_ROOM = 30;
const ROOM_CLEANUP_INTERVAL_MS = 30 * 1000;
const EMPTY_ROOM_TTL_MS = 3 * 60 * 1000;
const HOST_OFFLINE_GRACE_MS = 2 * 60 * 1000;

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 2e6,
  cors: { origin: '*' }
});

const rooms = new Map();

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function allowRate(socket, key, maxCount, windowMs) {
  if (!socket.data._rates) socket.data._rates = new Map();
  const now = Date.now();
  const timestamps = (socket.data._rates.get(key) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxCount) {
    socket.data._rates.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  socket.data._rates.set(key, timestamps);
  return true;
}

function allowRoomRate(room, key, maxCount, windowMs) {
  if (!room._rates) room._rates = new Map();
  const now = Date.now();
  const timestamps = (room._rates.get(key) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxCount) {
    room._rates.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  room._rates.set(key, timestamps);
  return true;
}

function touchRoom(room) {
  if (room) room.lastActivityAt = Date.now();
}

function createUniqueRoom(roomId) {
  const room = giftLogic.createRoom(roomId);
  room.creatorId = null;
  room.lastActivityAt = Date.now();
  room.emptySince = null;
  rooms.set(roomId, room);
  return room;
}

function updateRoomEmptyState(room) {
  if (!room) return;
  let anyOnline = false;
  for (const p of room.participants.values()) {
    if (p.online) {
      anyOnline = true;
      break;
    }
  }
  if (anyOnline) {
    room.emptySince = null;
  } else if (!room.emptySince) {
    room.emptySince = Date.now();
  }
}

function closeRoom(room, message) {
  if (!room) return;
  clearRoomTimers(room);
  const roomSockets = io.sockets.adapter.rooms.get(room.id);
  if (roomSockets) {
    for (const socketId of Array.from(roomSockets)) {
      const clientSocket = io.sockets.sockets.get(socketId);
      if (!clientSocket) continue;
      clientSocket.emit('room:closed', { message: message || '방이 종료되었습니다.' });
      clientSocket.leave(room.id);
      clientSocket.data.roomId = null;
      clientSocket.data.participantId = null;
      clientSocket.data.isSpectator = false;
    }
  }
  rooms.delete(room.id);
}

setInterval(() => {
  const now = Date.now();
  for (const room of Array.from(rooms.values())) {
    updateRoomEmptyState(room);
    if (room.emptySince && now - room.emptySince >= EMPTY_ROOM_TTL_MS) {
      closeRoom(room, '참여자가 없어 방이 자동으로 종료되었습니다.');
    }
  }
}, ROOM_CLEANUP_INTERVAL_MS).unref();

function scheduleRoomTimer(room, fn, delayMs) {
  const timer = setTimeout(() => {
    room._timers.delete(timer);
    fn();
  }, delayMs);
  room._timers.add(timer);
  return timer;
}

function clearRoomTimers(room) {
  for (const timer of room._timers) {
    clearTimeout(timer);
  }
  room._timers.clear();
}

function broadcastRoomState(room) {
  const roomSockets = io.sockets.adapter.rooms.get(room.id);
  if (!roomSockets) return;
  for (const socketId of roomSockets) {
    const clientSocket = io.sockets.sockets.get(socketId);
    if (!clientSocket) continue;
    const viewerId = clientSocket.data.participantId || null;
    clientSocket.emit('room:state', giftLogic.serializeRoomState(room, viewerId));
  }
}

function startTablePhase(room) {
  if (!giftLogic.canStartGame(room) || room.phase !== 'lobby') return false;
  clearRoomTimers(room);
  let seatIndex = 0;
  for (const p of room.participants.values()) {
    p.seatIndex = seatIndex++;
    p.hasDrawn = false;
    p.receivedGiftOwnerId = null;
  }
  room.activeDrawerId = null;
  room.currentSpin = null;
  room.drawOrder = [];
  room.phase = 'table';
  broadcastRoomState(room);
  return true;
}

function reassignHostIfNeeded(room) {
  if (room.hostId && room.participants.has(room.hostId)) {
    const currentHost = room.participants.get(room.hostId);
    if (currentHost && currentHost.online) return;
  }
  for (const p of room.participants.values()) {
    if (p.online) {
      room.hostId = p.id;
      return;
    }
  }
  const first = room.participants.values().next().value;
  room.hostId = first ? first.id : null;
}

io.on('connection', (socket) => {
  socket.on('room:create', (payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    if (!allowRate(socket, 'room_auth', 10, 10000)) {
      return respond({ ok: false, error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' });
    }
    if (!isPlainObject(payload)) {
      return respond({ ok: false, error: '잘못된 요청입니다.' });
    }

    const roomCode = giftLogic.sanitizeCustomRoomCode(payload.roomCode);
    if (!roomCode) {
      return respond({
        ok: false,
        error: '방 코드는 영문, 숫자, -, _ 조합으로 3~20자여야 합니다.'
      });
    }

    const cleanName = giftLogic.sanitizeName(payload.name);
    if (!cleanName) {
      return respond({ ok: false, error: '방장 이름을 입력해주세요.' });
    }

    if (rooms.has(roomCode)) {
      return respond({
        ok: false,
        error: '이미 사용 중인 방 코드입니다. 다른 코드를 입력해주세요.'
      });
    }

    if (rooms.size >= MAX_ROOMS) {
      return respond({
        ok: false,
        error: '현재 생성 가능한 방 수를 초과했습니다. 잠시 후 다시 시도해주세요.'
      });
    }

    if (socket.data.roomId) {
      socket.leave(socket.data.roomId);
    }

    const room = createUniqueRoom(roomCode);
    const cleanGender = giftLogic.sanitizeGender(payload.gender);
    const newId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(12).toString('hex');
    const reconnectToken = crypto.randomBytes(16).toString('hex');

    const hostParticipant = {
      id: newId,
      reconnectToken,
      socketId: socket.id,
      name: cleanName,
      gender: cleanGender,
      colorIndex: 0,
      accessoryIndex: 0,
      online: true,
      giftPhoto: null,
      giftHint: '',
      hasDrawn: false,
      receivedGiftOwnerId: null,
      seatIndex: 0
    };

    room.participants.set(hostParticipant.id, hostParticipant);
    room.creatorId = hostParticipant.id;
    room.hostId = hostParticipant.id;
    updateRoomEmptyState(room);

    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.participantId = hostParticipant.id;
    socket.data.isSpectator = false;

    const joinInfo = {
      ok: true,
      roomId: room.id,
      participantId: hostParticipant.id,
      reconnectToken,
      isSpectator: false
    };
    socket.emit('session:joined', joinInfo);
    respond(joinInfo);
    broadcastRoomState(room);
  });

  socket.on('room:join', (payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    if (!allowRate(socket, 'room_auth', 12, 10000)) {
      return respond({ ok: false, error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' });
    }
    if (!isPlainObject(payload)) {
      return respond({ ok: false, error: '잘못된 요청입니다.' });
    }

    const roomId = giftLogic.sanitizeRoomId(payload.roomId);
    if (!roomId) {
      return respond({ ok: false, error: '방 코드를 입력해주세요.' });
    }

    const room = rooms.get(roomId);
    if (!room) {
      return respond({
        ok: false,
        error: '존재하지 않는 방 코드입니다. 방장에게 링크나 코드를 확인해주세요.'
      });
    }
    touchRoom(room);

    const cleanName = giftLogic.sanitizeName(payload.name);
    const cleanGender = giftLogic.sanitizeGender(payload.gender);
    const requestedPid = typeof payload.participantId === 'string' ? payload.participantId.trim() : '';
    const providedToken = typeof payload.reconnectToken === 'string' ? payload.reconnectToken.trim() : '';

    // Leave previous room if socket switches rooms
    if (socket.data.roomId && socket.data.roomId !== room.id) {
      socket.leave(socket.data.roomId);
    }

    const existing = requestedPid ? room.participants.get(requestedPid) : null;
    if (existing) {
      if (!providedToken || existing.reconnectToken !== providedToken) {
        return respond({
          ok: false,
          error: '인증 토큰이 유효하지 않습니다. 다시 입장해주세요.',
          clearSession: true
        });
      }
      existing.online = true;
      existing.socketId = socket.id;
      if (room.phase === 'lobby') {
        if (cleanName) existing.name = cleanName;
        if (payload.gender) existing.gender = cleanGender;
      }
      socket.join(room.id);
      socket.data.roomId = room.id;
      socket.data.participantId = existing.id;
      socket.data.isSpectator = false;
      if (room.creatorId === existing.id) {
        room.hostId = existing.id;
      }
      updateRoomEmptyState(room);

      const joinInfo = {
        ok: true,
        roomId: room.id,
        participantId: existing.id,
        reconnectToken: existing.reconnectToken,
        isSpectator: false
      };
      socket.emit('session:joined', joinInfo);
      respond(joinInfo);
      broadcastRoomState(room);
      return;
    }

    // If game already started, join as spectator
    if (room.phase !== 'lobby') {
      socket.join(room.id);
      socket.data.roomId = room.id;
      socket.data.participantId = null;
      socket.data.isSpectator = true;

      const joinInfo = {
        ok: true,
        roomId: room.id,
        participantId: null,
        isSpectator: true
      };
      socket.emit('session:joined', joinInfo);
      respond(joinInfo);
      broadcastRoomState(room);
      return;
    }

    if (!cleanName) {
      return respond({ ok: false, error: '이름을 입력해주세요.' });
    }

    if (room.participants.size >= MAX_PARTICIPANTS_PER_ROOM) {
      return respond({ ok: false, error: '방 최대 인원(30명)에 도달했습니다.' });
    }

    // Prevent duplicate active names in lobby
    for (const p of room.participants.values()) {
      if (p.name === cleanName) {
        return respond({ ok: false, error: '이미 사용 중인 이름입니다. 다른 이름을 입력해주세요.' });
      }
    }

    const newId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(12).toString('hex');
    const reconnectToken = crypto.randomBytes(16).toString('hex');
    const count = room.participants.size;
    const participant = {
      id: newId,
      reconnectToken,
      socketId: socket.id,
      name: cleanName,
      gender: cleanGender,
      colorIndex: count % 10,
      accessoryIndex: count % 4,
      online: true,
      giftPhoto: null,
      giftHint: '',
      hasDrawn: false,
      receivedGiftOwnerId: null,
      seatIndex: count
    };

    room.participants.set(participant.id, participant);
    if (!room.hostId || !room.participants.has(room.hostId)) {
      room.hostId = participant.id;
    }
    updateRoomEmptyState(room);

    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.participantId = participant.id;
    socket.data.isSpectator = false;

    const joinInfo = {
      ok: true,
      roomId: room.id,
      participantId: participant.id,
      reconnectToken,
      isSpectator: false
    };
    socket.emit('session:joined', joinInfo);
    respond(joinInfo);
    broadcastRoomState(room);
  });

  socket.on('gift:upload', (payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    if (!allowRate(socket, 'gift_upload', 5, 10000)) {
      return respond({ ok: false, error: '사진 등록 요청이 너무 빠릅니다. 잠시 후 다시 시도해주세요.' });
    }
    if (!isPlainObject(payload)) return respond({ ok: false, error: '잘못된 요청입니다.' });
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return respond({ ok: false, error: '참여자 정보를 찾을 수 없습니다.' });
    if (room.phase !== 'lobby') return respond({ ok: false, error: '이미 선물뽑기가 시작되었습니다.' });
    touchRoom(room);

    const participant = room.participants.get(pid);
    if (!participant) return respond({ ok: false, error: '참여자를 찾을 수 없습니다.' });

    if (!giftLogic.isValidPhotoDataUrl(payload.photoDataUrl)) {
      return respond({ ok: false, error: '올바른 이미지 파일이 아니거나 용량이 너무 큽니다.' });
    }

    participant.giftPhoto = payload.photoDataUrl;
    participant.giftHint = giftLogic.sanitizeHint(payload.hint);
    respond({ ok: true });
    broadcastRoomState(room);

    if (room.autoStartWhenAllReady && giftLogic.canStartGame(room)) {
      scheduleRoomTimer(room, () => {
        startTablePhase(room);
      }, 1200);
    }
  });

  socket.on('host:toggleAutoStart', (payload = {}) => {
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid || room.phase !== 'lobby') return;

    room.autoStartWhenAllReady = Boolean(payload.enabled);
    broadcastRoomState(room);

    if (room.autoStartWhenAllReady && giftLogic.canStartGame(room)) {
      scheduleRoomTimer(room, () => {
        startTablePhase(room);
      }, 1200);
    }
  });

  socket.on('host:kick', (payload = {}) => {
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid || room.phase !== 'lobby') return;

    const targetId = payload.targetId;
    if (!targetId || targetId === pid) return;
    const target = room.participants.get(targetId);
    if (!target) return;

    room.participants.delete(targetId);
    const targetSocket = io.sockets.sockets.get(target.socketId);
    if (targetSocket) {
      targetSocket.emit('session:kicked', { message: '방장에 의해 대기실에서 내보내졌습니다.' });
      targetSocket.leave(room.id);
      targetSocket.data.participantId = null;
      targetSocket.data.roomId = null;
    }
    updateRoomEmptyState(room);
    broadcastRoomState(room);
  });

  socket.on('room:close', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid) {
      return respond({ ok: false, error: '방장만 방을 종료할 수 있습니다.' });
    }
    respond({ ok: true });
    closeRoom(room, '방장이 방을 종료했습니다.');
  });

  socket.on('game:start', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid) {
      return respond({ ok: false, error: '방장만 시작할 수 있습니다.' });
    }
    if (!giftLogic.canStartGame(room)) {
      return respond({ ok: false, error: '2명 이상 참여하고 모두 선물 촬영을 완료해야 합니다.' });
    }
    const started = startTablePhase(room);
    respond({ ok: started });
  });

  socket.on('draw:volunteer', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return respond({ ok: false });
    if (room.phase !== 'table') {
      return respond({ ok: false, error: '이미 다른 사람이 무대로 나가고 있습니다.' });
    }

    const participant = room.participants.get(pid);
    if (!participant || participant.hasDrawn) {
      return respond({ ok: false, error: '이미 선물을 뽑았습니다.' });
    }

    room.phase = 'walking_to_stage';
    room.activeDrawerId = participant.id;
    respond({ ok: true });
    broadcastRoomState(room);

    scheduleRoomTimer(room, () => {
      if (room.phase !== 'walking_to_stage' || room.activeDrawerId !== participant.id) return;
      room.phase = 'draw_ready';
      broadcastRoomState(room);
    }, WALK_TO_STAGE_MS);
  });

  socket.on('draw:spin', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return respond({ ok: false });
    if (room.phase !== 'draw_ready') return respond({ ok: false });
    if (pid !== room.activeDrawerId && pid !== room.hostId) {
      return respond({ ok: false, error: '무대 위 주인공만 뽑기를 누를 수 있습니다.' });
    }

    const drawer = room.participants.get(room.activeDrawerId);
    if (!drawer) return respond({ ok: false });

    const winner = giftLogic.selectValidGift(room, drawer.id);
    if (!winner) return respond({ ok: false, error: '뽑을 수 있는 선물이 없습니다.' });

    const { reelPhotos, reelIndices } = giftLogic.buildReelSequence(room, drawer.id, winner.id, 56);
    room.phase = 'spinning';
    room.currentSpin = {
      drawerId: drawer.id,
      winnerGiftOwnerId: winner.id,
      reelPhotos,
      reelIndices,
      startedAt: Date.now(),
      durationMs: SPIN_DURATION_MS
    };

    respond({ ok: true });
    broadcastRoomState(room);

    scheduleRoomTimer(room, () => {
      if (room.phase !== 'spinning' || !room.currentSpin) return;
      drawer.hasDrawn = true;
      drawer.receivedGiftOwnerId = winner.id;
      room.drawOrder.push({
        drawerId: drawer.id,
        drawerName: drawer.name,
        giftOwnerId: winner.id,
        giftOwnerName: winner.name
      });
      room.phase = 'celebrating';
      broadcastRoomState(room);
    }, SPIN_COMPLETE_BUFFER_MS);
  });

  socket.on('draw:finishTurn', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return respond({ ok: false });
    if (room.phase !== 'celebrating') return respond({ ok: false });
    if (pid !== room.activeDrawerId && pid !== room.hostId) {
      return respond({ ok: false });
    }

    let allDrawn = true;
    for (const p of room.participants.values()) {
      if (!p.hasDrawn) {
        allDrawn = false;
        break;
      }
    }

    room.activeDrawerId = null;
    room.currentSpin = null;
    room.phase = allDrawn ? 'finished' : 'table';
    respond({ ok: true });
    broadcastRoomState(room);
  });

  socket.on('draw:cancelTurn', (_payload, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid) {
      return respond({ ok: false, error: '방장만 테이블로 돌려보낼 수 있습니다.' });
    }
    if (room.phase !== 'draw_ready' && room.phase !== 'walking_to_stage') {
      return respond({ ok: false });
    }

    room.phase = 'table';
    room.activeDrawerId = null;
    room.currentSpin = null;
    respond({ ok: true });
    io.to(room.id).emit('room:notice', { message: '방장이 테이블로 돌아가기를 진행했습니다.' });
    broadcastRoomState(room);
  });

  socket.on('reaction:send', (payload) => {
    if (!allowRate(socket, 'reaction', 3, 1000)) return;
    if (!isPlainObject(payload)) return;
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !giftLogic.isAllowedEmoji(payload.emoji)) return;
    if (!allowRoomRate(room, 'reaction_global', 20, 1000)) return;
    touchRoom(room);
    const participant = pid ? room.participants.get(pid) : null;
    io.to(room.id).emit('reaction:burst', {
      emoji: payload.emoji,
      senderName: participant ? participant.name : '구경꾼'
    });
  });

  socket.on('chat:send', (payload) => {
    if (!allowRate(socket, 'chat', 2, 2000)) return;
    if (!isPlainObject(payload)) return;
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room) return;
    const cleanMessage = giftLogic.sanitizeChatMessage(payload.message);
    if (!cleanMessage) return;
    if (!allowRoomRate(room, 'chat_global', 10, 1000)) return;
    touchRoom(room);
    const participant = pid ? room.participants.get(pid) : null;
    // Broadcast statelessly without storing chat history in server RAM
    io.to(room.id).emit('chat:burst', {
      message: cleanMessage,
      senderName: participant ? participant.name : '구경꾼'
    });
  });

  socket.on('game:reset', () => {
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid || room.hostId !== pid) return;

    clearRoomTimers(room);
    for (const p of room.participants.values()) {
      p.hasDrawn = false;
      p.receivedGiftOwnerId = null;
      p.giftPhoto = null;
      p.giftHint = '';
    }
    room.activeDrawerId = null;
    room.currentSpin = null;
    room.drawOrder = [];
    room.phase = 'lobby';
    broadcastRoomState(room);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return;
    const participant = room.participants.get(pid);
    if (participant && participant.socketId === socket.id) {
      participant.online = false;
      updateRoomEmptyState(room);
      broadcastRoomState(room);

      // Keep host stable during brief app switches (KakaoTalk / camera).
      // Only reassign host if offline continuously for HOST_OFFLINE_GRACE_MS.
      if (room.hostId === pid) {
        scheduleRoomTimer(room, () => {
          const target = room.participants.get(pid);
          if (target && !target.online && room.hostId === pid) {
            reassignHostIfNeeded(room);
            broadcastRoomState(room);
          }
        }, HOST_OFFLINE_GRACE_MS);
      }

      if (
        room.activeDrawerId === pid &&
        (room.phase === 'walking_to_stage' || room.phase === 'draw_ready')
      ) {
        scheduleRoomTimer(room, () => {
          const target = room.participants.get(pid);
          if (
            target &&
            !target.online &&
            room.activeDrawerId === pid &&
            room.phase === 'draw_ready'
          ) {
            room.phase = 'table';
            room.activeDrawerId = null;
            room.currentSpin = null;
            io.to(room.id).emit('room:notice', {
              message: `${target.name}님의 연결이 끊어져 테이블로 돌아갑니다.`
            });
            broadcastRoomState(room);
          }
        }, DRAWER_DISCONNECT_GRACE_MS);
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Year-End Gift Exchange server running on http://0.0.0.0:${PORT}`);
});
