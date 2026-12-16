(function () {
  let audioCtx = null;
  let muted = false;

  function ensureContext() {
    if (muted) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function unlock() {
    ensureContext();
  }

  function playTone(freq, durationSec, type, volume, delaySec = 0) {
    const ctx = ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  function playPop() {
    playTone(580, 0.09, 'sine', 0.14);
    playTone(840, 0.08, 'triangle', 0.1, 0.04);
  }

  function playTick(progress = 0) {
    const freq = 420 + Math.min(1, Math.max(0, progress)) * 360;
    playTone(freq, 0.055, 'triangle', 0.12);
  }

  function playFanfare() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      playTone(n, idx === notes.length - 1 ? 0.45 : 0.16, 'triangle', 0.16, idx * 0.09);
    });
  }

  function setMuted(next) {
    muted = Boolean(next);
  }

  function isMuted() {
    return muted;
  }

  window.Sound = {
    unlock,
    playPop,
    playTick,
    playFanfare,
    setMuted,
    isMuted
  };
})();
