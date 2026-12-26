// Trije predvajalniki z enakim vmesnikom:
//   load(track, getFile) → Promise, ko je pripravljen
//   tick(state)          → uskladi predvajanje s stanjem {playing, posAt(perfMs)}
//   stop(), setMuted(bool), duration (s ali 0), blocked (čaka na dotik), drift (s ali null)
// posAt(t) vrne položaj v skladbi (s) ob krajevnem času performance.now() = t.

const now = () => performance.now();
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function loadScript(src) {
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => { s.remove(); no(new Error('Ni povezave do ' + new URL(src).hostname)); };
    document.head.append(s);
  });
}

/* ---------- datoteke: Web Audio, natančno na nekaj ms ---------- */

export class FilePlayer {
  constructor() {
    this.duration = 0; this.drift = null; this.muted = false; this.src = null; this.clock = [];
  }

  // Pokliči ob dotiku, sicer telefon ne dovoli zvoka.
  unlock() {
    if (!this.ctx) {
      // iPhone: naj stikalo za tiho zvonjenje ne utiša glasbe.
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ni podprto */ }
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    }
    return this.ctx.resume().catch(() => {});
  }

  get blocked() { return !this.ctx || this.ctx.state !== 'running'; }

  async load(track, getFile) {
    this.stop();
    this.buf = null; this.duration = 0;
    const token = (this.token = {});
    const data = await getFile(track);
    if (this.token !== token) return;
    // Po omrežju pride Uint8Array. decodeAudioData prevzame pomnilnik, zato dobi kopijo.
    const buf = await this.ctx.decodeAudioData(new Uint8Array(data).slice().buffer);
    if (this.token !== token) return;
    this.buf = buf; this.duration = buf.duration;
  }

  // Zamik med uro zvočne kartice in performance.now(). currentTime napreduje v korakih,
  // zato je najvišji od zadnjih vzorcev najbližji resnici.
  clockOffset() {
    this.clock.push(this.ctx.currentTime - now() / 1000);
    if (this.clock.length > 40) this.clock.shift();
    return Math.max(...this.clock);
  }

  tick(state) {
    if (!this.buf) return;
    if (this.blocked) { this.clock = []; this.stop(); return; }
    const off = this.clockOffset();
    if (!state.playing) { this.stop(); return; }
    const t = now();
    const latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    // Položaj v skladbi = čas zvočne ure + base
    const base = state.posAt(t) - (t / 1000 + off) + latency;
    if (this.src) {
      this.drift = this.base - base;
      if (Math.abs(this.drift) < 0.02 || (Math.abs(this.drift) < 0.3 && t - this.startedAt < 1500)) return;
    }
    const c = Math.max(this.ctx.currentTime + 0.06, state.from - base);
    const pos = Math.max(0, c + base);
    if (pos >= this.duration) { this.stop(); return; }
    this.stop(c);
    const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    src.buffer = this.buf;
    src.connect(gain).connect(this.ctx.destination);
    gain.gain.setValueAtTime(0, c);
    gain.gain.linearRampToValueAtTime(this.muted ? 0 : 1, c + 0.012);
    src.start(c, pos);
    this.src = src; this.gain = gain; this.base = pos - c; this.startedAt = t; this.drift = 0;
  }

  stop(at) {
    if (!this.src) return;
    const c = at ?? this.ctx.currentTime;
    if (!this.muted) {
      this.gain.gain.setValueAtTime(1, c);
      this.gain.gain.linearRampToValueAtTime(0, c + 0.012);
    }
    this.src.stop(c + 0.02);
    this.src = null; this.drift = null;
  }

  setMuted(m) {
    this.muted = m;
    if (this.gain) {
      this.gain.gain.cancelScheduledValues(0);
      this.gain.gain.setValueAtTime(m ? 0 : 1, this.ctx.currentTime);
    }
  }
}

/* ---------- YouTube ---------- */

export class YouTubePlayer {
  constructor(box) {
    this.box = box; this.drift = null; this.lead = 0.25; this.samples = []; this.muted = false;
    this.busyUntil = 0; this.onError = null; this.title = '';
  }

  async ensure() {
    if (!window.YT?.Player) {
      await loadScript('https://www.youtube.com/iframe_api');
      while (!window.YT?.Player) await wait(50);
    }
  }

  async load(track) {
    const token = (this.token = {});
    this.reset();
    await (this.ready ??= this.create().catch((e) => { this.ready = null; throw e; }));
    if (this.token !== token) return;
    this.yt.cueVideoById(track.ref);
    for (let i = 0; i < 40 && this.token === token; i++) {
      if (this.yt.getPlayerState() === 5) break; // 5 = pripravljen
      await wait(100);
    }
  }

  async create() {
    await this.ensure();
    await new Promise((ok) => {
      const el = document.createElement('div');
      this.box.replaceChildren(el);
      this.yt = new YT.Player(el, {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, controls: 0, disablekb: 1, rel: 0, origin: location.origin },
        events: {
          onReady: ok,
          onError: (e) => this.onError?.([101, 150, 153].includes(e.data)
            ? 'Lastnik tega videa ne dovoli predvajanja na drugih straneh.' : 'Tega videa ni mogoče predvajati.'),
        },
      });
    });
    if (this.muted) this.yt.mute();
  }

  reset() {
    this.samples = []; this.drift = null; this.wantSince = 0; this.seeked = false; this.busyUntil = 0;
    clearTimeout(this.nudge);
    if (this.yt?.setPlaybackRate) this.yt.setPlaybackRate(1);
  }

  get duration() { return this.yt?.getDuration?.() || 0; }
  get blocked() { return !!this.wantSince && now() - this.wantSince > 3500; }

  tick(state) {
    if (!this.yt?.getPlayerState) return;
    const st = this.yt.getPlayerState(), t = now();
    if (!state.playing) {
      if (st === 1 || st === 3) this.yt.pauseVideo();
      this.reset();
      return;
    }
    const want = state.posAt(t);
    if (want < state.from - 0.15) return; // začetek je še pred nami
    if (st !== 1) {
      this.samples = [];
      if (st === 3) { this.wantSince ||= t; return; }
      if (!this.wantSince) this.wantSince = t;
      if (t < this.busyUntil) return;
      this.busyUntil = t + 1500;
      if (want > 1 && !this.seeked) { this.seeked = true; this.yt.seekTo(want + this.lead, true); }
      this.yt.playVideo();
      return;
    }
    this.wantSince = 0;
    this.title = this.yt.getVideoData?.()?.title || '';
    if (t < this.busyUntil) return;
    this.samples.push(this.yt.getCurrentTime() - want);
    if (this.samples.length < 5) return;
    const d = median(this.samples);
    this.samples = [];
    this.drift = d;
    if (state.lead?.(d)) return; // vodilni telefon stanje prilagodi sebi
    if (Math.abs(d) > 1.2) {
      // Napaka po zadnjem preskoku pove, koliko časa telefon porabi zanj.
      if (this.jumped && Math.abs(d) < 5) this.lead = Math.min(3, Math.max(0, this.lead - d * 0.7));
      this.jumped = true;
      this.yt.seekTo(want + this.lead, true);
      this.busyUntil = t + 2500;
    } else if (Math.abs(d) > 0.05) {
      // Majhen zamik ulovimo s kratko spremembo hitrosti, brez preskoka.
      const ms = (Math.abs(d) / 0.25) * 1000;
      this.yt.setPlaybackRate(d < 0 ? 1.25 : 0.75);
      this.nudge = setTimeout(() => this.yt.setPlaybackRate(1), ms);
      this.busyUntil = t + ms + 900;
    } else this.jumped = false;
  }

  stop() { this.token = null; this.reset(); this.yt?.pauseVideo?.(); }
  setMuted(m) { this.muted = m; if (this.yt?.mute) m ? this.yt.mute() : this.yt.unMute(); }
}

/* ---------- Spotify (vgrajeni predvajalnik) ---------- */

export class SpotifyPlayer {
  constructor(box) { this.box = box; this.drift = null; this.info = null; this.busyUntil = 0; this.wantSince = 0; }

  async load(track) {
    const token = (this.token = {});
    this.info = null; this.drift = null; this.wantSince = 0;
    if (!this.ctl) await (this.ready ??= this.create(track.ref).catch((e) => { this.ready = null; throw e; }));
    if (this.token !== token) return;
    this.ctl.loadUri(track.ref);
    await wait(1200);
  }

  async create(uri) {
    const api = await new Promise((ok, no) => {
      window.onSpotifyIframeApiReady = ok;
      loadScript('https://open.spotify.com/embed/iframe-api/v1').catch(no);
    });
    const el = document.createElement('div');
    this.box.replaceChildren(el);
    await new Promise((ok) => api.createController(el, { uri, width: '100%', height: 152 }, (c) => {
      this.ctl = c;
      c.addListener('ready', ok);
      c.addListener('playback_update', (e) => { this.info = { ...e.data, t: now() }; });
    }));
  }

  get duration() { return (this.info?.duration || 0) / 1000; }
  get blocked() { return !!this.wantSince && now() - this.wantSince > 3500; }

  tick(state) {
    if (!this.ctl) return;
    const t = now(), i = this.info, playing = i && !i.isPaused;
    if (!state.playing) {
      this.wantSince = 0;
      if (playing && t > this.busyUntil) { this.ctl.pause(); this.busyUntil = t + 800; }
      return;
    }
    const want = state.posAt(t);
    if (want < state.from - 0.15) return;
    if (!playing) {
      this.wantSince ||= t;
      if (t < this.busyUntil) return;
      this.busyUntil = t + 2000;
      if (i?.position > 0) this.ctl.resume(); else this.ctl.play();
      return;
    }
    this.wantSince = 0;
    if (i.isBuffering || t < this.busyUntil || t - i.t > 2000) return;
    const d = i.position / 1000 + (t - i.t) / 1000 - want;
    this.drift = d;
    if (state.lead?.(d)) return;
    // Spotify javlja položaj grobo, zato popravljamo le večje zamike in ne prepogosto.
    if (Math.abs(d) > 0.8) { this.ctl.seek(Math.max(0, want + 0.3)); this.busyUntil = t + 6000; }
  }

  stop() { this.token = null; this.wantSince = 0; if (this.info && !this.info.isPaused) this.ctl.pause(); }
  setMuted() { /* Spotify tega ne omogoča */ }
}
