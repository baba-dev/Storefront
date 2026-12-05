// Best-effort device-only feedback. Never block a sale, queue audio, or imply payment success.
let context: AudioContext | undefined;
let lastTone = -Infinity;
export function playScanSound(): void {
  try {
    if (typeof AudioContext === 'undefined') return;
    const now = performance.now();
    if (now - lastTone < 100) return;
    lastTone = now;
    const audio = context && context.state !== 'closed' ? context : (context = new AudioContext());
    const tone = () => {
      // Do not emit delayed confirmations after browser autoplay suspension.
      if (audio.state !== 'running' || performance.now() - now > 200) return;
      const start = audio.currentTime;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.075);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
      oscillator.start(start);
      oscillator.stop(start + 0.08);
    };
    if (audio.state === 'running') tone();
    else if (navigator.userActivation?.isActive) void audio.resume().then(tone).catch(() => {});
  } catch { /* unsupported or blocked audio is non-fatal */ }
}
