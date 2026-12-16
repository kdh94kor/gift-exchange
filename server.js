const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const giftLogic = require('./lib/giftLogic');

const PORT = process.env.PORT || 3001;
const WALK_TO_STAGE_MS = 1200;
const SPIN_DURATION_MS = 4500;
const SPIN_COMPLETE_BUFFER_MS = 4600;
const DRAWER_DISCONNECT_GRACE_MS = 10000;

const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 5e6,
  cors: { origin: '*' }
});

const rooms = new Map();

function getOrCreateRoom(roomId) {
  const id = giftLogic.sanitizeRoomId(roomId);
  let room = rooms.get(id);
  if (!room) {
    room = giftLogic.createRoom(id);
    rooms.set(id, room);
  }
  return room;
}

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
  socket.on('room:join', (payload = {}, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const roomId = giftLogic.sanitizeRoomId(payload.roomId);
    const room = getOrCreateRoom(roomId);
    const cleanName = giftLogic.sanitizeName(payload.name);
    const cleanGender = giftLogic.sanitizeGender(payload.gender);
    const requestedPid = typeof payload.participantId === 'string' ? payload.participantId.trim() : '';

    // Leave previous room if socket switches rooms
    if (socket.data.roomId && socket.data.roomId !== room.id) {
      socket.leave(socket.data.roomId);
    }

    let participant = requestedPid ? room.participants.get(requestedPid) : null;

    // Reconnect by matching name if participant is offline
    if (!participant && cleanName) {
      for (const p of room.participants.values()) {
        if (p.name === cleanName && !p.online) {
          participant = p;
          break;
        }
      }
    }

    if (participant) {
      participant.online = true;
      participant.socketId = socket.id;
      if (room.phase === 'lobby') {
        if (cleanName) participant.name = cleanName;
        if (payload.gender) participant.gender = cleanGender;
      }
      socket.join(room.id);
      socket.data.roomId = room.id;
      socket.data.participantId = participant.id;
      socket.data.isSpectator = false;
      reassignHostIfNeeded(room);

      const joinInfo = {
        ok: true,
        roomId: room.id,
        participantId: participant.id,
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
      const err = { ok: false, error: '이름을 입력해주세요.' };
      respond(err);
      return;
    }

    // Prevent duplicate active names in lobby
    for (const p of room.participants.values()) {
      if (p.name === cleanName) {
        const err = { ok: false, error: '이미 사용 중인 이름입니다. 다른 이름을 입력해주세요.' };
        respond(err);
        return;
      }
    }

    const newId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(12).toString('hex');
    const count = room.participants.size;
    participant = {
      id: newId,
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
    if (!room.hostId) {
      room.hostId = participant.id;
    }

    socket.join(room.id);
    socket.data.roomId = room.id;
    socket.data.participantId = participant.id;
    socket.data.isSpectator = false;

    const joinInfo = {
      ok: true,
      roomId: room.id,
      participantId: participant.id,
      isSpectator: false
    };
    socket.emit('session:joined', joinInfo);
    respond(joinInfo);
    broadcastRoomState(room);
  });

  socket.on('gift:upload', (payload = {}, ack) => {
    const respond = typeof ack === 'function' ? ack : () => {};
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !pid) return respond({ ok: false, error: '참여자 정보를 찾을 수 없습니다.' });
    if (room.phase !== 'lobby') return respond({ ok: false, error: '이미 선물뽑기가 시작되었습니다.' });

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
    broadcastRoomState(room);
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

    const reelItems = giftLogic.buildReelSequence(room, drawer.id, winner.id, 30);
    room.phase = 'spinning';
    room.currentSpin = {
      drawerId: drawer.id,
      winnerGiftOwnerId: winner.id,
      reelItems,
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

  socket.on('reaction:send', (payload = {}) => {
    const room = rooms.get(socket.data.roomId);
    const pid = socket.data.participantId;
    if (!room || !giftLogic.isAllowedEmoji(payload.emoji)) return;
    const participant = pid ? room.participants.get(pid) : null;
    io.to(room.id).emit('reaction:burst', {
      emoji: payload.emoji,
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
      reassignHostIfNeeded(room);
      broadcastRoomState(room);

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
