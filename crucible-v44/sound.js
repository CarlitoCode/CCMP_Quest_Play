/* CCMP Quest sound engine: every sound and every piece of music is synthesized live with Web Audio.
   No audio files. SND.play(name), SND.music(track), SND.stop(), SND.setVol('music'|'sfx', 0..1). */
var SND = (function () {
  "use strict";
  var ctx = null, master, musicBus, duckG, sfxBus, REV, comp, NOISE, PINK;
  var vol = { music: .7, sfx: .85, mute: false };
  try { var sv = JSON.parse(localStorage.getItem("ccmpQuestAudio") || "null"); if (sv) vol = Object.assign(vol, sv); } catch (e) {}

  /* ---------------------------------------------------------------- setup */
  function init() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return ctx; }
    var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}   // iPhone: play even with the ring switch on silent
    ctx = new AC({ latencyHint: "interactive" });
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = .004; comp.release.value = .25;
    master = ctx.createGain(); master.gain.value = vol.mute ? 0 : 1;
    master.connect(comp); comp.connect(ctx.destination);
    var an = ctx.createAnalyser(); an.fftSize = 2048; comp.connect(an); init.an = an;
    musicBus = ctx.createGain(); musicBus.gain.value = vol.music * .8; duckG = ctx.createGain(); musicBus.connect(duckG); duckG.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = vol.sfx; var tame = filt("lowshelf", 110); tame.gain.value = -6; sfxBus.connect(tame); tame.connect(master);   // keep sub booms from driving the compressor
    // a long cathedral reverb for the dark world, a short warm room for Wren
    musicBus._music = true;
    var hall = impulse(4.2, 2.6, 3200), room = impulse(1.1, 3.5, 6000);
    function verb(buf, dest, lvl) { var i = ctx.createGain(), c = ctx.createConvolver(), o = ctx.createGain(); c.buffer = buf; o.gain.value = lvl; i.connect(c); c.connect(o); o.connect(dest); return i; }
    var ci = ctx.createGain(), cd = ctx.createDelay(.1), cc = ctx.createConvolver(), chp = filt("highpass", 250, .6), clp = filt("lowpass", 4000, .6), co = ctx.createGain();
    cd.delayTime.value = .025; cc.buffer = room; co.gain.value = .8; ci.connect(cd); cd.connect(cc); cc.connect(chp); chp.connect(clp); clp.connect(co); co.connect(musicBus);
    REV = { roomClean: ci, hallM: verb(hall, musicBus, .9), hallS: verb(hall, sfxBus, .9), roomM: verb(room, musicBus, .8), roomS: verb(room, sfxBus, .8) };
    NOISE = noiseBuf(false); PINK = noiseBuf(true);
    return ctx;
  }
  function impulse(sec, decay, tone) {
    var rate = ctx.sampleRate, len = Math.floor(rate * sec), b = ctx.createBuffer(2, len, rate);
    for (var c = 0; c < 2; c++) {
      var d = b.getChannelData(c), lp = 0, k = Math.exp(-2 * Math.PI * tone / rate);
      for (var i = 0; i < len; i++) {
        var w = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
        lp = lp * k + w * (1 - k); d[i] = lp * 2.2;
      }
      for (var e = 0; e < 7; e++) { var p = Math.floor(rate * (.012 + Math.random() * .07)); d[p] += (Math.random() - .5) * .6; }
    }
    return b;
  }
  function noiseBuf(pink) {
    var len = ctx.sampleRate * 2, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0;
    for (var i = 0; i < len; i++) {
      var w = Math.random() * 2 - 1;
      if (pink) { b0 = .997 * b0 + w * .029591; b1 = .985 * b1 + w * .032534; b2 = .95 * b2 + w * .048056; d[i] = (b0 + b1 + b2 + w * .05) * 2.4; }
      else d[i] = w;
    }
    return b;
  }

  /* ---------------------------------------------------------------- tiny helpers */
  function now() { return ctx.currentTime; }
  function G(v) { var g = ctx.createGain(); g.gain.value = v == null ? 1 : v; return g; }
  var STEM = {};
  var OUTK = 1;   // per-cue level trim, set by play() and the music scheduler while a sound is being built
  function out(node, bus, wet, pan) {
    if (OUTK !== 1) { var tk = ctx.createGain(); tk.gain.value = OUTK; node.connect(tk); node = tk; }
    var dest = bus || sfxBus, last = node;
    if (pan) { var p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); last = p; }
    last.connect(dest);
    if (wet) { var s = G(Math.abs(wet)), m = !!dest._music; last.connect(s); s.connect(wet < 0 ? (dest._clean ? REV.roomClean : (m ? REV.roomM : REV.roomS)) : (m ? REV.hallM : REV.hallS)); }
    return last;
  }
  function osc(type, f, t) { var o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); return o; }
  function noise(t, dur, pink) { var s = ctx.createBufferSource(); s.buffer = pink ? PINK : NOISE; s.loop = true; s.start(t, Math.random() * 1.5); s.stop(t + dur + .05); return s; }
  function filt(type, f, q) { var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; return b; }
  function env(g, t, a, peak, d, sus, r, len) {   // ADSR on a gain param
    var p = g.gain; p.cancelScheduledValues(t); p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    p.setTargetAtTime(peak * sus, t + a, d / 3);
    var end = t + Math.max(a, len); p.setTargetAtTime(0, end, r / 4);
    return end + r;
  }
  function perc(g, t, peak, decay, a) { var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(peak, t + (a || .004)); p.exponentialRampToValueAtTime(.0001, t + decay); return t + decay; }
  function shaper(amt) {
    var n = 1024, c = new Float32Array(n);
    for (var i = 0; i < n; i++) { var x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(x * amt) / Math.tanh(amt); }
    var w = ctx.createWaveShaper(); w.curve = c; w.oversample = "2x"; return w;
  }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  var NOTE = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
  function n(s) { var m = /^([A-G][b#]?)(-?\d)$/.exec(s); return mtof(NOTE[m[1]] + (+m[2] + 1) * 12); }
  function rnd(a, b) { return a + Math.random() * (b - a); }

  /* ---------------------------------------------------------------- instruments */
  var VOWEL = {
    a: [[800, 1], [1150, .5], [2900, .25], [3900, .1]], o: [[450, 1], [800, .3], [2830, .08], [3800, .04]],
    u: [[325, 1], [700, .15], [2530, .05], [3500, .02]], e: [[400, 1], [1600, .3], [2700, .2], [3300, .1]],
    i: [[300, 1], [2200, .15], [3000, .2], [3700, .1]]
  };
  // a choir section: several detuned voices with vibrato and breath, through vowel formants
  function choir(t, f, len, o) {
    o = o || {}; var vow = VOWEL[o.v || "a"], voices = o.voices || 3, bus = o.bus || musicBus, amp = (o.amp || .12) / voices;
    var male = f < 260, shift = male ? .82 : (f > 520 ? 1.12 : 1);
    var mix = G(1), end = 0;
    vow.forEach(function (fm) { var bp = filt("bandpass", fm[0] * shift, 9 + fm[0] / 400); var g = G(fm[1] * 3.2); bp.connect(g); g.connect(mix); mix["f" + fm[0]] = bp; });
    for (var v = 0; v < voices; v++) {
      var s = osc("sawtooth", f * Math.pow(2, rnd(-10, 10) / 1200), t);
      var vib = osc("sine", rnd(4.6, 5.8), t), vd = G(f * .006); vib.connect(vd); vd.connect(s.frequency);
      var g = G(0); s.connect(g);
      vow.forEach(function (fm) { g.connect(mix["f" + fm[0]]); });
      end = env(g, t + rnd(0, .08), o.a || .9, amp, o.d || 1, o.s == null ? .85 : o.s, o.r || 1.4, len);
      if (o.glide) s.frequency.exponentialRampToValueAtTime(f * o.glide, t + len);
      s.start(t); vib.start(t); s.stop(end + .1); vib.stop(end + .1);
    }
    // breath
    var br = noise(t, len + (o.r || 1.4), true), bp2 = filt("bandpass", vow[1][0] * shift, 2), bg = G(0);
    br.connect(bp2); bp2.connect(bg); env(bg, t, o.a || .9, amp * voices * .25, 1, .8, o.r || 1.4, len); bg.connect(mix);
    var lp = filt("lowpass", o.lp || 5200); mix.connect(lp);
    out(lp, bus, o.wet == null ? .55 : o.wet, o.pan || 0);
    return end;
  }
  function strings(t, f, len, o) { if (STEM.strings) return 0;
    o = o || {}; var bus = o.bus || musicBus, amp = o.amp || .06;
    var mix = G(0), lp = filt("lowpass", o.lp || 2400, .5);
    for (var v = 0; v < 3; v++) {
      var s = osc("sawtooth", f * Math.pow(2, (v - 1) * 7 / 1200), t);
      var vib = osc("sine", 5 + v * .4, t), vd = G(f * .004); vib.connect(vd); vd.connect(s.frequency);
      s.connect(mix); s.start(t); vib.start(t); s.stop(t + len + (o.r || 1) + .2); vib.stop(t + len + (o.r || 1) + .2);
    }
    var end = env(mix, t, o.a || .35, amp, .5, o.s == null ? .9 : o.s, o.r || .9, len);
    var last = lp; mix.connect(lp);
    if (o.trem) { var tg = G(.55), tl = osc("square", o.trem, t), td = G(.45); tl.connect(td); td.connect(tg.gain); lp.connect(tg); last = tg; tl.start(t); tl.stop(end + .1); }
    out(last, bus, o.wet == null ? .45 : o.wet, o.pan || 0);
    return end;
  }
  function stac(t, f, o) { if (STEM.strings) return 0;   // short bowed note for ostinatos
    o = o || {}; var s = osc("sawtooth", f, t), s2 = osc("sawtooth", f * 1.004, t), lp = filt("lowpass", o.lp || 1400, 1.2), g = G(0);
    s.connect(lp); s2.connect(lp); lp.connect(g);
    lp.frequency.setValueAtTime((o.lp || 1400) * 1.8, t); lp.frequency.exponentialRampToValueAtTime(o.lp || 1400, t + .08);
    var end = perc(g, t, o.amp || .09, o.dur || .22, .006);
    s.start(t); s2.start(t); s.stop(end); s2.stop(end);
    out(g, o.bus || musicBus, o.wet == null ? .3 : o.wet, o.pan || 0);
  }
  function brass(t, f, len, o) { if (STEM.brass) return 0;
    o = o || {}; var mix = G(1), lp = filt("lowpass", 300, 1.5), sh = shaper(1.6);   // brass was silent: mixer was 0
    for (var v = 0; v < 2; v++) {
      var s = osc("sawtooth", f * (v ? 1.003 : .997), t);
      s.frequency.setValueAtTime(f * .97, t); s.frequency.exponentialRampToValueAtTime(f, t + .08);
      s.connect(mix); s.start(t); s.stop(t + len + 1.2);
    }
    lp.frequency.setValueAtTime(250, t); lp.frequency.linearRampToValueAtTime(o.bright || 1800, t + (o.a || .5));
    lp.frequency.setTargetAtTime(o.bright ? o.bright * .6 : 1000, t + (o.a || .5), .4);
    mix.connect(lp); lp.connect(sh);
    var g = G(0); sh.connect(g); env(g, t, o.a || .5, o.amp || .07, .6, .8, o.r || .8, len);
    out(g, o.bus || musicBus, o.wet == null ? .5 : o.wet, o.pan || 0);
  }
  function timp(t, f, o) { if (STEM.perc) return 0;
    o = o || {}; var s = osc("sine", f * 1.5, t), s2 = osc("triangle", f * 2.01, t), g = G(0), g2 = G(0);
    s.frequency.exponentialRampToValueAtTime(f, t + .06);
    s.connect(g); s2.connect(g2); perc(g, t, o.amp || .5, o.decay || 1.6); perc(g2, t, (o.amp || .5) * .25, .5);
    var nz = noise(t, .2), bp = filt("bandpass", f * 4, 1), ng = G(0); nz.connect(bp); bp.connect(ng); perc(ng, t, (o.amp || .5) * .5, .12);
    var lp = filt("lowpass", 1800); g.connect(lp); g2.connect(lp); ng.connect(lp);
    s.start(t); s2.start(t); s.stop(t + 2); s2.stop(t + 2);
    out(lp, o.bus || musicBus, o.wet == null ? .5 : o.wet, o.pan || 0);
  }
  function boom(t, o) { if (STEM.perc) return 0;   // taiko / impact
    o = o || {}; var f = o.f || 60, s = osc("sine", f * 2.2, t), g = G(0);
    s.frequency.exponentialRampToValueAtTime(f, t + .05); s.frequency.exponentialRampToValueAtTime(f * .7, t + (o.decay || .9));
    s.connect(g); perc(g, t, o.amp || .8, o.decay || .9, .002);
    var nz = noise(t, .15), lp = filt("lowpass", o.click || 900), ng = G(0); nz.connect(lp); lp.connect(ng); perc(ng, t, (o.amp || .8) * .45, .08);
    var sh = shaper(o.drive || 1.4); g.connect(sh); ng.connect(sh);
    s.start(t); s.stop(t + (o.decay || .9) + .1);
    out(sh, o.bus || sfxBus, o.wet == null ? .45 : o.wet, o.pan || 0);
  }
  function bell(t, f, o) { if (STEM.perc) return 0;   // church bell: additive partials, slightly out of tune
    o = o || {}; var parts = o.parts || [[.5, 1, 1], [1, .8, .8], [1.2, .5, .6], [1.5, .35, .5], [2, .3, .4], [2.51, .15, .3], [3.01, .1, .25]];
    var mix = G(1);
    parts.forEach(function (p) {
      var s = osc("sine", f * p[0] * Math.pow(2, rnd(-6, 6) / 1200), t), g = G(0); s.connect(g); g.connect(mix);
      perc(g, t, (o.amp || .12) * p[1], (o.decay || 6) * p[2], .002); s.start(t); s.stop(t + (o.decay || 6) + .1);
    });
    out(mix, o.bus || musicBus, o.wet == null ? .7 : o.wet, o.pan || 0);
  }
  function celesta(t, f, o) {
    o = o || {}; var s = osc("sine", f, t), s2 = osc("sine", f * 4.002, t), s3 = osc("sine", f * 2, t), g = G(0), g2 = G(0);
    s.connect(g); s3.connect(g); s2.connect(g2); perc(g, t, o.amp || .08, o.decay || 2.2); perc(g2, t, (o.amp || .08) * .35, .25);
    var mix = G(1); g.connect(mix); g2.connect(mix);
    s.start(t); s2.start(t); s3.start(t); [s, s2, s3].forEach(function (x) { x.stop(t + (o.decay || 2.2) + .1); });
    out(mix, o.bus || musicBus, o.wet == null ? .75 : o.wet, o.pan || 0);
  }
  function glass(t, f, len, o) {  // glass harmonica pad
    o = o || {}; var s = osc("sine", f, t), s2 = osc("sine", f * 2.001, t), am = osc("sine", rnd(3, 5), t), ag = G(.15), g = G(0);
    am.connect(ag); s.connect(g); s2.connect(g); ag.connect(g.gain);
    var end = env(g, t, o.a || 1.2, o.amp || .05, 1, .9, o.r || 2, len);
    [s, s2, am].forEach(function (x) { x.start(t); x.stop(end + .1); });
    out(g, o.bus || musicBus, o.wet == null ? .8 : o.wet, o.pan || 0);
  }
  function pluck(t, f, o) {   // warm harp / kalimba for Wren
    o = o || {}; var s = osc("triangle", f, t), s2 = osc("sine", f * (o.kal ? 6.9 : 2), t), g = G(0), g2 = G(0), lp = filt("lowpass", o.lp || 3200);
    s.connect(g); s2.connect(g2); perc(g, t, o.amp || .1, o.decay || 1.4, .003); perc(g2, t, (o.amp || .1) * (o.kal ? .25 : .2), o.kal ? .12 : .4, .002);
    g.connect(lp); g2.connect(lp); s.start(t); s2.start(t); s.stop(t + (o.decay || 1.4) + .1); s2.stop(t + .6);
    out(lp, o.bus || musicBus, o.wet == null ? -.35 : o.wet, o.pan || 0);
  }
  function pad(t, f, len, o) {   // soft warm pad for Wren
    o = o || {}; var s = osc("triangle", f, t), s2 = osc("sine", f * 1.003, t), lp = filt("lowpass", o.lp || 1200), g = G(0);
    s.connect(lp); s2.connect(lp); lp.connect(g); var end = env(g, t, o.a || 1, o.amp || .04, 1, .9, o.r || 1.5, len);
    s.start(t); s2.start(t); s.stop(end + .1); s2.stop(end + .1);
    out(g, o.bus || musicBus, o.wet == null ? -.4 : o.wet, o.pan || 0);
  }
  function whisper(t, len, o) {   // breathy, wordless whispering
    o = o || {}; var src = noise(t, len + .3), hp = filt("highpass", 1400), mix = G(1), g = G(0);
    src.connect(hp);
    ["e", "a", "i", "o"].slice(0, 3).forEach(function (vv, k) {
      var b = filt("bandpass", VOWEL[vv][1][0] * 1.4, 7); hp.connect(b); b.connect(mix);
      var steps = Math.max(2, Math.floor(len / .12));
      for (var i = 0; i < steps; i++) b.frequency.setValueAtTime(rnd(1300, 3600), t + i * len / steps);
    });
    mix.connect(g);
    // syllabic flutter
    var p = g.gain; p.setValueAtTime(0, t); var tt = t;
    while (tt < t + len) { var sy = rnd(.07, .16); p.linearRampToValueAtTime((o.amp || .1) * rnd(.4, 1), tt + sy * .4); p.linearRampToValueAtTime((o.amp || .1) * .08, tt + sy); tt += sy; }
    p.linearRampToValueAtTime(0, t + len + .2);
    out(g, o.bus || sfxBus, o.wet == null ? .8 : o.wet, o.pan == null ? rnd(-.6, .6) : o.pan);
  }
  function noiseSweep(t, len, f0, f1, o) {
    o = o || {}; var src = noise(t, len + .2, o.pink), bp = filt(o.type || "bandpass", f0, o.q || 1.2), g = G(0);
    bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + len);
    src.connect(bp); bp.connect(g); env(g, t, o.a || len * .3, o.amp || .2, .5, o.s || .8, o.r || .3, len * .7);
    out(g, o.bus || sfxBus, o.wet == null ? .4 : o.wet, o.pan || 0);
  }
  function tone(t, type, f0, f1, dur, amp, o) {
    o = o || {}; var s = osc(type, f0, t), g = G(0);
    if (f1 && f1 !== f0) s.frequency.exponentialRampToValueAtTime(f1, t + dur);
    var last = g; s.connect(g);
    if (o.lp) { var lp = filt("lowpass", o.lp, o.q || .7); g.connect(lp); last = lp; }
    perc(g, t, amp, dur, o.a || .005); s.start(t); s.stop(t + dur + .05);
    out(last, o.bus || sfxBus, o.wet == null ? .15 : o.wet, o.pan || 0);
  }
  function fm(t, f, ratio, index, dur, amp, o) {
    o = o || {}; var c = osc(o.type || "sine", f, t), m = osc("sine", f * ratio, t), mg = G(f * index), g = G(0);
    m.connect(mg); mg.connect(c.frequency); c.connect(g);
    mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(f * index * .05 + 1, t + dur);
    if (o.glide) c.frequency.exponentialRampToValueAtTime(f * o.glide, t + dur);
    perc(g, t, amp, dur, o.a || .002); c.start(t); m.start(t); c.stop(t + dur + .05); m.stop(t + dur + .05);
    out(g, o.bus || sfxBus, o.wet == null ? .3 : o.wet, o.pan || 0);
  }
  // a beast's voice: rasping saw through a vowel that opens and closes, with growl modulation and drive
  function beast(t, f0, f1, dur, o) {
    o = o || {}; var rr = o.r || .4; var s = osc("sawtooth", f0, t), s2 = osc("square", f0 * .5, t);
    s.frequency.setValueAtTime(f0, t); s.frequency.linearRampToValueAtTime(f0 * (o.peak || 1.25), t + dur * .25); s.frequency.exponentialRampToValueAtTime(f1, t + dur);
    s2.frequency.setValueAtTime(f0 * .5, t); s2.frequency.exponentialRampToValueAtTime(f1 * .5, t + dur);
    var rasp = osc("sine", o.rasp || 34, t), rg = G(.6), am = G(.5); rasp.connect(rg); rg.connect(am.gain);
    var mix = G(1); s.connect(mix); s2.connect(mix); mix.connect(am);
    var f1a = filt("bandpass", (o.v1 || 500), 4), f2a = filt("bandpass", (o.v2 || 1100), 6), f3 = filt("lowpass", o.lp || 3000);
    f1a.frequency.linearRampToValueAtTime((o.v1 || 500) * 1.6, t + dur * .3); f1a.frequency.linearRampToValueAtTime((o.v1 || 500) * .7, t + dur);
    var nz = noise(t, dur, false), nbp = filt("bandpass", 1600, .8), ng = G(o.breath || .35); nz.connect(nbp); nbp.connect(ng);
    var sum = G(1); am.connect(f1a); am.connect(f2a); f1a.connect(sum); f2a.connect(sum); ng.connect(sum);
    var sh = shaper(o.drive || 3); sum.connect(sh); sh.connect(f3);
    var g = G(0); f3.connect(g); env(g, t, o.a || .08, o.amp || .35, dur * .4, .7, rr, dur * .85);
    [s, s2, rasp].forEach(function (x) { x.start(t); x.stop(t + dur + rr + .6); });
    out(g, o.bus || sfxBus, o.wet == null ? .6 : o.wet, o.pan || 0);
  }
  function rip(t, len, o) {   // cloth tearing: dense crackle of filtered noise grains
    o = o || {}; var tt = t;
    while (tt < t + len) {
      var d = rnd(.006, .02), src = noise(tt, d), bp = filt("bandpass", rnd(1800, 4200) * (o.pitch || 1), 1.5), g = G(0);
      src.connect(bp); bp.connect(g); perc(g, tt, (o.amp || .3) * rnd(.4, 1) * (1 - (tt - t) / len * .5), d + .01, .001);
      out(g, sfxBus, .25, o.pan || 0); tt += d * rnd(.6, 1.6);
    }
  }
  function crackle(t, len, o) {
    o = o || {}; var k = Math.floor(len * (o.rate || 30));
    for (var i = 0; i < k; i++) { var tt = t + Math.random() * len, src = noise(tt, .01), hp = filt("highpass", rnd(2000, 6000)), g = G(0); src.connect(hp); hp.connect(g); perc(g, tt, (o.amp || .12) * rnd(.2, 1), .012, .0005); out(g, o.bus || sfxBus, .2, rnd(-.5, .5)); }
  }
  function blinkWet(t, o) {
    o = o || {}; var src = noise(t, .06), lp = filt("lowpass", 1200, 3), g = G(0); src.connect(lp); lp.connect(g); perc(g, t, (o.amp || .25), .05, .001);
    out(g, sfxBus, .3, o.pan || 0); tone(t + .005, "sine", 900, 250, .04, (o.amp || .25) * .5, { pan: o.pan || 0 });
  }

  /* ---------------------------------------------------------------- the sound catalog */
  var S = {};
  // ----- shared UI: lessons and boss screens. Soft wood and bell tones; restrained in the dark screens
  S.ui_tap = function (t) { tone(t, "sine", 1250, 900, .05, .09, { wet: -.2 }); };
  S.ui_select = function (t) { tone(t, "triangle", 660, 660, .09, .08, { wet: -.25 }); tone(t + .035, "sine", 990, 990, .12, .05, { wet: -.25 }); };
  S.ui_confirm = function (t) { pluck(t, n("A5"), { amp: .07, decay: .5, bus: sfxBus }); pluck(t + .07, n("E6"), { amp: .06, decay: .6, bus: sfxBus }); };
  S.ui_back = function (t) { pluck(t, n("E5"), { amp: .06, decay: .4, bus: sfxBus }); pluck(t + .06, n("A4"), { amp: .06, decay: .5, bus: sfxBus }); };
  S.ui_tab = function (t) { tone(t, "triangle", 520, 540, .08, .08, { wet: -.2 }); noiseSweep(t, .12, 3000, 1500, { amp: .03, wet: 0 }); };
  S.ui_open = function (t) { noiseSweep(t, .35, 600, 2600, { amp: .07, pink: true, wet: -.3 }); pluck(t + .12, n("C6"), { amp: .05, decay: .8, bus: sfxBus }); };
  S.ui_page = function (t) { noiseSweep(t, .22, 4000, 1200, { amp: .06, wet: -.2, q: .7 }); };
  S.correct = function (t) { [n("C5"), n("E5"), n("G5")].forEach(function (f, i) { pluck(t + i * .06, f, { amp: .08, decay: .9, bus: sfxBus }); }); celesta(t + .18, n("C7"), { amp: .03, bus: sfxBus, wet: .3 }); };
  S.wrong = function (t) { tone(t, "triangle", 196, 185, .32, .12, { lp: 900, wet: -.2 }); tone(t + .1, "triangle", 165, 150, .38, .1, { lp: 800, wet: -.2 }); };
  S.xp_tick = function (t) { tone(t, "sine", 1800, 2200, .04, .04, { wet: .1 }); };
  S.streak = function (t) { [0, 4, 7, 12].forEach(function (s, i) { tone(t + i * .045, "triangle", mtof(76 + s), mtof(76 + s), .12, .06, { wet: .3 }); }); };
  S.reward = function (t) {   // lesson complete: warm little fanfare with a bell
    [["F4", 0], ["A4", .12], ["C5", .24], ["F5", .4]].forEach(function (x) { pluck(t + x[1], n(x[0]), { amp: .1, decay: 1.4, bus: sfxBus }); });
    pad(t + .4, n("F3"), 1.4, { amp: .05, bus: sfxBus }); pad(t + .4, n("C4"), 1.4, { amp: .04, bus: sfxBus }); pad(t + .4, n("A4"), 1.4, { amp: .035, bus: sfxBus });
    celesta(t + .55, n("F6"), { amp: .05, bus: sfxBus, wet: .4 }); celesta(t + .7, n("C7"), { amp: .035, bus: sfxBus, wet: .4 });
  };
  S.badge = function (t) { boom(t, { f: 90, amp: .35, decay: .3, drive: 1, wet: -.3, click: 2000 }); bell(t + .05, n("C6"), { amp: .05, decay: 2.2, bus: sfxBus, wet: .3 }); };
  S.unlock = function (t) { for (var i = 0; i < 6; i++) celesta(t + i * .05, mtof(84 + [0, 2, 4, 7, 9, 12][i]), { amp: .03, decay: .9, bus: sfxBus, wet: .4 }); };
  // ----- Wren: warm and light-hearted
  S.wren_talk = function (t) {   // a few soft chirpy "syllables", never words
    var k = 2 + Math.floor(Math.random() * 3), base = rnd(520, 640);
    for (var i = 0; i < k; i++) { var f = base * Math.pow(2, rnd(-3, 5) / 12); tone(t + i * .075, "sine", f, f * rnd(1.05, 1.18), .065, .05, { wet: -.25 }); tone(t + i * .075, "triangle", f * 2, f * 2.1, .04, .012, { wet: -.25 }); }
  };
  S.wren_happy = function (t) { tone(t, "sine", 700, 1100, .1, .07, { wet: -.3 }); tone(t + .11, "sine", 900, 1400, .12, .07, { wet: -.3 }); tone(t + .25, "sine", 1300, 1250, .1, .04, { wet: -.3 }); };
  S.wren_hmm = function (t) { tone(t, "sine", 420, 360, .28, .06, { wet: -.25 }); tone(t + .3, "sine", 380, 430, .22, .05, { wet: -.25 }); };
  S.wren_cheer = function (t) { S.wren_happy(t); [n("C5"), n("E5"), n("G5"), n("C6")].forEach(function (f, i) { pluck(t + .2 + i * .07, f, { amp: .07, decay: 1, bus: sfxBus, kal: true }); }); };
  S.card_flip = function (t) { noiseSweep(t, .14, 2500, 900, { amp: .07, q: .8, wet: -.2 }); tone(t + .1, "triangle", 880, 880, .08, .04, { wet: -.2 }); };
  S.match = function (t) { pluck(t, n("G5"), { amp: .07, decay: .6, bus: sfxBus }); pluck(t + .05, n("D6"), { amp: .06, decay: .7, bus: sfxBus }); };
  S.drop = function (t) { tone(t, "sine", 300, 180, .1, .12, { wet: -.15 }); noiseSweep(t, .06, 900, 600, { amp: .05, wet: 0 }); };
  S.chip = function (t) { tone(t, "triangle", 1000, 1000, .05, .06, { wet: -.15 }); tone(t + .03, "sine", 1500, 1500, .07, .03, { wet: -.15 }); };
  // ----- boss screens: shared combat
  S.hit = function (t) { boom(t, { f: 70, amp: .5, decay: .35, click: 2500, wet: .25 }); noiseSweep(t, .18, 3500, 900, { amp: .12, q: .6, wet: .2 }); fm(t, 220, 2.76, 3, .4, .06, { wet: .3 }); };
  S.crit = function (t) { S.hit(t); bell(t + .02, n("A5"), { amp: .06, decay: 1.6, bus: sfxBus, wet: .5 }); boom(t + .05, { f: 45, amp: .5, decay: .8 }); };
  S.heart_lost = function (t) { boom(t, { f: 50, amp: .55, decay: .7, wet: .4 }); tone(t, "sine", 330, 300, .6, .06, { wet: .5 }); tone(t, "sine", 349, 320, .6, .05, { wet: .5 }); };
  S.shield = function (t) { fm(t, n("E5"), 3.01, 2, 1.2, .07, { wet: .6 }); fm(t + .04, n("B5"), 2, 1.5, 1.4, .05, { wet: .6 }); noiseSweep(t, .5, 800, 5000, { amp: .05, wet: .5 }); };
  S.shield_block = function (t) { fm(t, 600, 2.76, 6, .5, .12, { wet: .4 }); fm(t, 1250, 3.5, 3, .35, .06, { wet: .4 }); };
  S.tick = function (t) { tone(t, "square", 1500, 1500, .025, .025, { lp: 3000, wet: .2 }); };
  S.heartbeat = function (t) { boom(t, { f: 48, amp: .55, decay: .22, click: 300, drive: 1, wet: .1 }); boom(t + .19, { f: 44, amp: .4, decay: .25, click: 300, drive: 1, wet: .1 }); };
  S.timeout = function (t) { bell(t, n("D3"), { amp: .14, decay: 4, bus: sfxBus, wet: .6 }); boom(t, { f: 40, amp: .6, decay: 1.4 }); };
  S.finisher = function (t) { boom(t, { f: 40, amp: .7, decay: 1.6 }); choir(t, n("D3"), 2.2, { v: "o", amp: .16, bus: sfxBus, a: .05, r: 1.5 }); choir(t, n("A3"), 2.2, { v: "o", amp: .12, bus: sfxBus, a: .05, r: 1.5 }); bell(t + .1, n("D4"), { amp: .09, decay: 4, bus: sfxBus }); };
  S.summon = function (t) { noiseSweep(t, 1.1, 200, 2400, { amp: .12, pink: true, wet: .7, a: .7 }); boom(t + 1, { f: 55, amp: .5, decay: .9 }); choir(t + .2, n("D3"), 1.3, { v: "u", amp: .07, bus: sfxBus, glide: .94 }); };
  S.minion_return = function (t) { noiseSweep(t, .9, 3000, 300, { amp: .1, pink: true, wet: .8 }); whisper(t + .1, .7, { amp: .05 }); };
  S.empower = function (t) { crackle(t, 1, { rate: 45, amp: .1 }); noiseSweep(t, 1, 300, 3000, { amp: .1, wet: .5, a: .8 }); tone(t, "sawtooth", 55, 110, 1, .05, { lp: 600, wet: .4 }); };
  S.poof = function (t) { noiseSweep(t, .7, 2400, 200, { amp: .14, pink: true, wet: .6, a: .02 }); crackle(t, .5, { rate: 30, amp: .06 }); };
  S.taunt = function (t) { boom(t, { f: 38, amp: .3, decay: 1.2, drive: 1, wet: .6 }); };
  S.victory = function (t) {   // "vanquished": deep impact, then a slow choral resolution
    boom(t, { f: 34, amp: .9, decay: 2.4, wet: .8 }); noiseSweep(t, 2.5, 120, 60, { amp: .15, type: "lowpass", pink: true, wet: .6 });
    ["D3", "A3", "D4", "F#4", "A4"].forEach(function (x, i) { choir(t + .5 + i * .06, n(x), 4.2, { v: i > 2 ? "a" : "o", amp: .1, bus: sfxBus, a: 2, r: 3 }); });
    bell(t + .6, n("D3"), { amp: .1, decay: 7, bus: sfxBus });
  };
  S.defeat = function (t) {
    boom(t, { f: 32, amp: .9, decay: 2.8, wet: .8 }); bell(t + .1, n("C#3"), { amp: .12, decay: 7, bus: sfxBus });
    ["D3", "Eb3", "A3"].forEach(function (x) { choir(t + .3, n(x), 3, { v: "u", amp: .1, bus: sfxBus, a: 1, r: 2.5, glide: .89 }); });
  };
  // ----- Ashveil: the dragon. Heavy, hot, guttural
  S.ash_roar = function (t) { beast(t, 95, 55, 2.4, { amp: .45, rasp: 31, v1: 420, v2: 950, drive: 4, r: .8 }); beast(t + .05, 190, 120, 2.2, { amp: .15, rasp: 47, v1: 700, v2: 1500, drive: 3 }); boom(t, { f: 36, amp: .4, decay: 2 }); };
  S.ash_breath = function (t) { noiseSweep(t, 1.8, 180, 90, { amp: .07, type: "lowpass", pink: true, wet: .4, a: .8 }); };
  S.ash_wing = function (t) { noiseSweep(t, .45, 250, 120, { amp: .3, type: "lowpass", pink: true, a: .12, wet: .3 }); boom(t + .1, { f: 45, amp: .25, decay: .4, drive: 1 }); };
  S.ash_fire = function (t) {   // fire breath on a miss
    beast(t, 110, 70, .6, { amp: .18, rasp: 40 });
    noiseSweep(t + .15, 1.6, 400, 1600, { amp: .3, pink: true, q: .5, a: .25, wet: .4 }); noiseSweep(t + .15, 1.6, 120, 90, { amp: .25, type: "lowpass", pink: true, a: .2, wet: .3 });
    crackle(t + .2, 1.6, { rate: 60, amp: .12 });
  };
  S.ash_hurt = function (t) { beast(t, 130, 85, .55, { amp: .3, rasp: 38, v1: 560, peak: 1.4 }); };
  S.ash_take_off = function (t) { S.ash_wing(t); S.ash_wing(t + .45); noiseSweep(t + .7, .8, 400, 1800, { amp: .1, wet: .5 }); };
  S.ash_land = function (t) { S.ash_wing(t); boom(t + .5, { f: 38, amp: .8, decay: 1.2 }); crackle(t + .5, .4, { amp: .08 }); };
  S.ash_crack = function (t) { fm(t, 80, 1.41, 8, 1.2, .2, { wet: .5 }); crackle(t, 1, { rate: 40, amp: .14 }); boom(t, { f: 40, amp: .5, decay: 1.2 }); };
  S.ash_thunder = function (t) { noiseSweep(t, .12, 6000, 2000, { amp: .4, q: .3, a: .005, wet: .6 }); noiseSweep(t + .05, 3, 300, 60, { amp: .35, type: "lowpass", pink: true, a: .05, wet: .8 }); };
  S.ash_ignite = function (t) { S.ash_crack(t); S.ash_roar(t + .6); noiseSweep(t + .5, 2.5, 200, 3000, { amp: .25, pink: true, a: 1.8, wet: .6 }); boom(t + 2.5, { f: 32, amp: .9, decay: 2 }); };
  S.ash_death = function (t) { beast(t, 110, 40, 3.2, { amp: .4, rasp: 26, v1: 380, drive: 4, r: 1.5 }); noiseSweep(t + 1.2, 3, 3000, 400, { amp: .12, pink: true, a: 1.5, wet: .8 }); crackle(t + 1.4, 2.5, { rate: 50, amp: .07 }); };
  // ----- The Seer: cold, wet, whispering, glassy
  S.seer_whisper = function (t) { whisper(t, 1.6, { amp: .09 }); whisper(t + .3, 1.3, { amp: .06 }); glass(t, n("C#5"), 1.2, { amp: .025, bus: sfxBus }); };
  S.seer_gaze = function (t) {   // Piercing Gaze: a rising glassy whine, then a searing beam
    [0, 7, 13].forEach(function (s) { tone(t, "sine", mtof(72 + s), mtof(84 + s), .45, .04, { wet: .6 }); });
    noiseSweep(t + .35, .7, 2000, 7000, { amp: .2, q: 2, a: .02, wet: .5 }); fm(t + .35, 180, 1.5, 5, .8, .12, { wet: .5 }); crackle(t + .4, .5, { rate: 40, amp: .06 });
  };
  S.seer_hex = function (t) {   // evil-eye hex: a reversed bell sucked in, then a stamped seal
    var g = 6; for (var i = 0; i < g; i++) tone(t + i * .07, "sine", mtof(60 + i * 2), mtof(61 + i * 2), .12, .02 + i * .008, { wet: .7 });
    bell(t + .45, n("C#4"), { amp: .1, decay: 3, bus: sfxBus, wet: .7 }); boom(t + .45, { f: 50, amp: .45, decay: .6 }); whisper(t + .5, .8, { amp: .06 });
  };
  S.seer_hurt = function (t) { tone(t, "sawtooth", 1400, 900, .35, .06, { lp: 4000, wet: .6 }); tone(t, "sawtooth", 1480, 870, .35, .05, { lp: 4000, wet: .6 }); whisper(t, .4, { amp: .08 }); blinkWet(t + .05, { amp: .2 }); };
  S.seer_tear = function (t) { rip(t, .38, { amp: .35 }); };
  S.seer_veil_out = function (t) { noiseSweep(t, .9, 1800, 300, { amp: .12, pink: true, wet: .8 }); whisper(t, .7, { amp: .05 }); };
  S.seer_veil_in = function (t) { noiseSweep(t, 1.2, 300, 1800, { amp: .12, pink: true, wet: .8, a: .9 }); whisper(t + .3, .9, { amp: .05 }); };
  S.seer_charge = function (t) {   // veins course with energy, one pulse after another
    for (var i = 0; i < 9; i++) { var tt = t + i * .14; tone(tt, "sine", 70 + i * 12, 60 + i * 12, .14, .12 + i * .01, { wet: .3 }); tone(tt, "sine", mtof(70 + i), mtof(70 + i), .1, .02, { wet: .6 }); }
    noiseSweep(t, 1.3, 400, 3000, { amp: .08, a: 1.1, wet: .5 });
  };
  S.seer_beams = function (t) { S.seer_charge(t); noiseSweep(t + 1.35, .9, 5000, 1500, { amp: .25, q: .6, a: .01, wet: .6 }); boom(t + 1.35, { f: 42, amp: .6, decay: 1 }); [0, 1, 6].forEach(function (s) { tone(t + 1.35, "sawtooth", mtof(76 + s), mtof(70 + s), .8, .03, { lp: 3000, wet: .6 }); }); };
  S.seer_blink = function (t) { blinkWet(t, { amp: .22, pan: rnd(-.5, .5) }); };
  S.seer_falter = function (t) { whisper(t, 1.2, { amp: .12 }); tone(t, "sine", 880, 600, 1.2, .05, { wet: .8 }); boom(t, { f: 45, amp: .4, decay: 1 }); };
  S.seer_shudder = function (t) { noiseSweep(t, 1.5, 200, 400, { amp: .08, pink: true, wet: .4 }); rip(t + .4, .2, { amp: .15, pitch: .7 }); rip(t + 1, .15, { amp: .12, pitch: .7 }); };
  S.seer_robe_fall = function (t) { noiseSweep(t, 1.4, 2400, 300, { amp: .14, pink: true, a: .3, wet: .5 }); boom(t + 1.5, { f: 70, amp: .3, decay: .5, click: 600, drive: 1 }); noiseSweep(t + 1.5, .5, 600, 200, { amp: .1, pink: true, a: .01, wet: .3 }); };
  S.seer_stir = function (t) { noiseSweep(t, .5, 300, 500, { amp: .07, pink: true, wet: .4 }); noiseSweep(t + .8, .6, 280, 520, { amp: .06, pink: true, wet: .4 }); tone(t + .5, "sine", 60, 50, .9, .1, { wet: .3 }); };
  S.seer_open = function (t) {   // every eye opens: a choral blast and a crimson boom
    var k; for (k = 0; k < 14; k++) blinkWet(t + rnd(0, .08), { amp: .1, pan: rnd(-.8, .8) });
    boom(t + .05, { f: 30, amp: .95, decay: 2.6, wet: .8 });
    ["C3", "Db3", "G3", "C4", "Db4", "G4", "Db5"].forEach(function (x, i) { choir(t + .05, n(x), 2.6, { v: i > 3 ? "a" : "o", amp: .13, bus: sfxBus, a: .08, r: 2, wet: .7 }); });
    bell(t + .1, n("C3"), { amp: .1, decay: 6, bus: sfxBus });
  };
  S.seer_death = function (t) { whisper(t, 2.5, { amp: .12 }); whisper(t + .4, 2.2, { amp: .08 }); glass(t, n("Db5"), 2.6, { amp: .04, bus: sfxBus }); noiseSweep(t + .8, 3, 4000, 500, { amp: .1, pink: true, a: 1.4, wet: .8 }); choir(t + .5, n("C4"), 3, { v: "u", amp: .07, bus: sfxBus, glide: .7 }); };
  // ----- Level 1 minions
  S.wyvern_cry = function (t) { beast(t, 900, 620, .7, { amp: .18, rasp: 60, v1: 1500, v2: 2600, lp: 6000, peak: 1.3, drive: 2.5 }); };
  S.wyvern_hurt = function (t) { beast(t, 1100, 700, .3, { amp: .14, rasp: 70, v1: 1600, v2: 2800, lp: 6000 }); };
  S.wyvern_death = function (t) { beast(t, 950, 260, 1.1, { amp: .16, rasp: 50, v1: 1400, v2: 2400, lp: 5000 }); S.poof(t + .6); };
  S.minotaur_cry = function (t) { beast(t, 140, 95, 1.2, { amp: .3, rasp: 28, v1: 480, v2: 900, peak: 1.15 }); boom(t + .1, { f: 55, amp: .3, decay: .4, drive: 1 }); };
  S.minotaur_hurt = function (t) { beast(t, 170, 120, .4, { amp: .25, rasp: 30, v1: 520 }); };
  S.minotaur_death = function (t) { beast(t, 150, 60, 1.4, { amp: .28, rasp: 24, v1: 450 }); boom(t + 1, { f: 50, amp: .6, decay: .8 }); S.poof(t + 1); };
  S.sentinel_cry = function (t) { fm(t, 140, 2.76, 4, .6, .12, { wet: .5 }); fm(t + .25, 105, 2.76, 4, .7, .12, { wet: .5 }); noiseSweep(t, .5, 1500, 800, { amp: .06, wet: .3 }); beast(t + .1, 85, 75, .9, { amp: .12, rasp: 20, v1: 350, lp: 1400, breath: .1 }); };
  S.sentinel_hurt = function (t) { fm(t, 320, 3.5, 5, .4, .14, { wet: .4 }); fm(t, 760, 2.4, 3, .25, .06, { wet: .4 }); };
  S.sentinel_death = function (t) { for (var i = 0; i < 5; i++) fm(t + i * .13, rnd(180, 420), 2.76, 4, .35, .1, { wet: .4 }); boom(t + .7, { f: 45, amp: .5, decay: .8 }); S.poof(t + .7); };
  // ----- Level 2 minions
  S.wisp_cry = function (t) { var s = osc("sine", 520, t), v = osc("sine", 7, t), vg = G(60), g = G(0); v.connect(vg); vg.connect(s.frequency); s.frequency.linearRampToValueAtTime(780, t + .5); s.connect(g); env(g, t, .1, .06, .3, .8, .3, .6); s.start(t); v.start(t); s.stop(t + 1.1); v.stop(t + 1.1); out(g, sfxBus, .7); blinkWet(t + .05, { amp: .12 }); };
  S.wisp_hurt = function (t) { tone(t, "sine", 900, 400, .3, .07, { wet: .6 }); blinkWet(t, { amp: .18 }); };
  S.wisp_death = function (t) { tone(t, "sine", 800, 120, .9, .07, { wet: .8 }); blinkWet(t + .1, { amp: .25 }); S.poof(t + .3); };
  S.hound_cry = function (t) { beast(t, 220, 170, .9, { amp: .22, rasp: 55, v1: 700, v2: 1300, drive: 4, breath: .6 }); };
  S.hound_hurt = function (t) { beast(t, 520, 300, .3, { amp: .18, rasp: 60, v1: 900, v2: 1800, peak: 1.4 }); };
  S.hound_death = function (t) { beast(t, 400, 120, 1, { amp: .2, rasp: 45, v1: 800, v2: 1500 }); S.poof(t + .6); };
  S.acolyte_cry = function (t) { choir(t, n("C3"), 1.2, { v: "u", amp: .1, bus: sfxBus, a: .2, r: .6, voices: 2 }); choir(t, n("Db3"), 1.2, { v: "u", amp: .06, bus: sfxBus, a: .2, r: .6, voices: 2 }); bell(t + .1, n("G5"), { amp: .03, decay: 1.6, bus: sfxBus, parts: [[1, 1, 1], [2.76, .4, .5], [5.4, .2, .3]] }); whisper(t + .2, .6, { amp: .05 }); };
  S.acolyte_hurt = function (t) { choir(t, n("Eb3"), .4, { v: "a", amp: .1, bus: sfxBus, a: .02, r: .3, voices: 2, glide: .85 }); fm(t, 1800, 2.76, 2, .3, .04, { wet: .5 }); };
  S.acolyte_death = function (t) { choir(t, n("C3"), 1.2, { v: "o", amp: .1, bus: sfxBus, a: .02, r: .8, glide: .6 }); fm(t + .3, 2200, 3.1, 3, .4, .05, { wet: .4 }); fm(t + .35, 1700, 2.7, 3, .4, .05, { wet: .4 }); S.poof(t + .5); };

  /* ================= Wren's world, round 2 =================
     Everything Wren and the lesson interface play is tuned to F major pentatonic (F G A C D), the same notes the
     lessons music uses, so any overlap is consonant. The music lives below about 520 Hz and is EQ'd out of the
     1 to 3 kHz band where Wren's voice and the interface tones sit, and it ducks a few dB whenever they play. */
  var PENT = ["F", "G", "A", "C", "D"];
  function pent(lo, hi) { var out = []; for (var o = 2; o < 8; o++) PENT.forEach(function (p) { var f = n(p + o); if (f >= lo && f <= hi) out.push(f); }); return out; }
  function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
  function felt(t, f, o) {   // felt piano: soft hammer, warm and round, dampened highs
    o = o || {}; var amp = o.amp || .07, dec = o.decay || 3.4;
    var a = osc("sine", f, t), b = osc("triangle", f * 2, t), c = osc("sine", f * 3.005, t);
    var ga = G(0), gb = G(0), gc = G(0); a.connect(ga); b.connect(gb); c.connect(gc);
    perc(ga, t, amp, dec, .012); perc(gb, t, amp * .12, dec * .45, .012); perc(gc, t, amp * .035, dec * .25, .012);
    var lp = filt("lowpass", 2200, .4); lp.frequency.setValueAtTime(2200, t); lp.frequency.exponentialRampToValueAtTime(900, t + 1.2);
    ga.connect(lp); gb.connect(lp); gc.connect(lp);
    var hn = noise(t, .04, true), hl = filt("lowpass", 700), hg = G(0); hn.connect(hl); hl.connect(hg); perc(hg, t, amp * .25, .03, .002); hg.connect(lp);
    [a, b, c].forEach(function (x) { x.start(t); x.stop(t + dec + .1); });
    out(lp, o.bus || musicBus, o.wet == null ? -.5 : o.wet, o.pan || 0);
  }
  var OLD = {};
  ["ui_tap", "ui_select", "ui_confirm", "ui_back", "ui_tab", "ui_open", "ui_page", "correct", "wrong", "xp_tick", "streak", "reward", "badge", "unlock",
   "wren_talk", "wren_happy", "wren_hmm", "wren_cheer", "card_flip", "match", "drop", "chip"].forEach(function (k) { OLD[k] = S[k]; S[k + "_old"] = S[k]; });
  // interface: same characters as before, now on pentatonic notes and levelled
  S.ui_tap = function (t) { tone(t, "sine", n("C6"), n("A5"), .045, .05, { wet: -.15 }); };
  S.ui_select = function (t) { tone(t, "triangle", n("A5"), n("A5"), .08, .065, { wet: -.2 }); tone(t + .035, "sine", n("D6"), n("D6"), .11, .04, { wet: -.2 }); };
  S.ui_confirm = function (t) { pluck(t, n("A5"), { amp: .06, decay: .5, bus: sfxBus }); pluck(t + .07, n("D6"), { amp: .05, decay: .6, bus: sfxBus }); };
  S.ui_back = function (t) { pluck(t, n("D5"), { amp: .055, decay: .4, bus: sfxBus }); pluck(t + .06, n("A4"), { amp: .055, decay: .5, bus: sfxBus }); };
  S.ui_tab = function (t) { tone(t, "triangle", n("C6"), n("C6"), .08, .055, { wet: -.2 }); noiseSweep(t, .12, 3200, 1800, { amp: .025, wet: 0 }); };
  S.ui_open = function (t) { noiseSweep(t, .35, 1100, 3200, { amp: .05, pink: true, wet: -.3, q: 1.6 }); pluck(t + .12, n("C6"), { amp: .045, decay: .8, bus: sfxBus }); };
  S.ui_page = function (t) { noiseSweep(t, .22, 4200, 2000, { amp: .045, wet: -.2, q: 1.1 }); };
  S.correct = function (t) { [n("F5"), n("A5"), n("C6")].forEach(function (f, i) { pluck(t + i * .06, f, { amp: .058, decay: .9, bus: sfxBus }); }); celesta(t + .18, n("F7"), { amp: .02, bus: sfxBus, wet: .3 }); };
  S.wrong = function (t) { tone(t, "triangle", n("G4"), n("G4") * .97, .3, .09, { lp: 1400, wet: -.2 }); tone(t + .12, "triangle", n("D4"), n("D4") * .96, .36, .08, { lp: 1200, wet: -.2 }); };
  S.xp_tick = function (t) { tone(t, "sine", n("A6"), n("C7"), .04, .03, { wet: .1 }); };
  S.streak = function (t) { ["F5", "A5", "C6", "F6"].forEach(function (x, i) { tone(t + i * .045, "triangle", n(x), n(x), .12, .05, { wet: .3 }); }); };
  S.unlock = function (t) { ["F6", "G6", "A6", "C7", "D7", "F7"].forEach(function (x, i) { celesta(t + i * .05, n(x), { amp: .022, decay: .9, bus: sfxBus, wet: .4 }); }); };
  S.chip = function (t) { tone(t, "triangle", n("C6"), n("C6"), .05, .05, { wet: -.15 }); tone(t + .03, "sine", n("G6"), n("G6"), .07, .025, { wet: -.15 }); };
  S.card_flip = function (t) { noiseSweep(t, .14, 3000, 1800, { amp: .05, q: 1.3, wet: -.2 }); tone(t + .1, "triangle", n("A5"), n("A5"), .08, .035, { wet: -.2 }); };
  S.match = function (t) { pluck(t, n("G5"), { amp: .06, decay: .6, bus: sfxBus }); pluck(t + .05, n("D6"), { amp: .05, decay: .7, bus: sfxBus }); };
  S.drop = function (t) { tone(t, "sine", n("G5"), n("C5"), .1, .08, { wet: -.15 }); noiseSweep(t, .06, 1600, 1100, { amp: .035, wet: 0 }); };
  S.reward = function (t) {
    [["F4", 0], ["A4", .12], ["C5", .24], ["F5", .4]].forEach(function (x) { pluck(t + x[1], n(x[0]), { amp: .085, decay: 1.4, bus: sfxBus }); });
    pad(t + .4, n("F3"), 1.4, { amp: .045, bus: sfxBus }); pad(t + .4, n("C4"), 1.4, { amp: .035, bus: sfxBus }); pad(t + .4, n("A4"), 1.4, { amp: .03, bus: sfxBus });
    celesta(t + .55, n("F6"), { amp: .04, bus: sfxBus, wet: .4 }); celesta(t + .7, n("C7"), { amp: .028, bus: sfxBus, wet: .4 });
  };
  S.badge = function (t) { tone(t, "sine", n("C6"), n("F5"), .09, .07, { wet: -.25 }); noiseSweep(t, .05, 2600, 1800, { amp: .07, a: .002, wet: -.2 }); bell(t + .05, n("C6"), { amp: .04, decay: 2.2, bus: sfxBus, wet: .3 }); };
  // Wren: chirps quantised to the pentatonic, with little upward glides like a small bird
  var WREN_NOTES = null;
  S.wren_talk = function (t) {
    WREN_NOTES = WREN_NOTES || pent(n("C5") - 1, n("D6") + 1);
    var k = 2 + Math.floor(Math.random() * 3);
    for (var i = 0; i < k; i++) { var f = pick(WREN_NOTES); tone(t + i * .08, "sine", f, f * Math.pow(2, 2 / 12), .065, .064, { wet: -.25 }); tone(t + i * .08, "triangle", f * 2, f * 2 * Math.pow(2, 2 / 12), .04, .013, { wet: -.25 }); }
  };
  S.wren_happy = function (t) { tone(t, "sine", n("F5"), n("C6"), .1, .06, { wet: -.3 }); tone(t + .11, "sine", n("A5"), n("F6"), .12, .06, { wet: -.3 }); tone(t + .25, "sine", n("D6"), n("C6"), .1, .035, { wet: -.3 }); };
  S.wren_hmm = function (t) { tone(t, "sine", n("C5"), n("A4"), .28, .055, { wet: -.25 }); tone(t + .3, "sine", n("A4"), n("C5"), .22, .045, { wet: -.25 }); };
  S.wren_cheer = function (t) { S.wren_happy(t); ["F5", "A5", "C6", "F6"].forEach(function (x, i) { pluck(t + .2 + i * .07, n(x), { amp: .06, decay: 1, bus: sfxBus, kal: true }); }); };

  /* Wren's Hearth: the new lessons music. 62 bpm, a 16-bar cycle: eight bars with a simple felt-piano melody,
     then eight bars of near-silence (pad, low root, an occasional single note) so the music breathes and
     never competes with reading. Only F G A C D are used. Range kept low: melody A3 to C5, pad below 450 Hz. */
  var HEARTH_CH = [["F2", "C3", "A3", "C4"], ["D2", "A2", "F3", "C4"], ["C2", "G2", "D3", "A3"], ["F2", "C3", "G3", "C4"]];
  var HEARTH_MEL = [[[0, "A4", 2], [2.5, "G4", 1.5]], [[0, "F4", 3]], [[0, "G4", 1], [1, "A4", 1], [2, "C5", 2]], [[0, "A4", 3.5]],
                    [[0, "A4", 1.5], [1.5, "G4", 1], [2.5, "F4", 1.5]], [[0, "D4", 3]], [[0, "C4", 1], [1, "D4", 1], [2, "F4", 2]], [[0, "F4", 4]]];
  var HEARTH_AIR = { 9: [2, "C5"], 11: [1, "A4"], 13: [2, "G4"], 15: [0, "F4"] };
  /* Wren's Hearth, round 3: every enhancement can be switched off on its own (SND.hearth({...})) */
  var HO = { voicing: true, variety: true, counter: true, phoneBass: true, verbEQ: true, wide: true, adaptive: true };
  var HS = { calm: false, resolve: false, t0: 0, ageOffset: 0, B: null };
  // smooth chord movement: three pad voices that hold C4 as a common tone and move by step; a second progression on alternate cycles
  var HEARTH_VL = [
    { bass: ["F2", "D2", "C2", "F2"], pad: [["A3", "C4", "G4"], ["A3", "C4", "F4"], ["G3", "C4", "D4"], ["G3", "C4", "F4"]] },
    { bass: ["D2", "G2", "A2", "C2"], pad: [["A3", "C4", "F4"], ["G3", "C4", "D4"], ["A3", "C4", "F4"], ["G3", "C4", "D4"]] }];
  // melody variants, rotated A, A', B, A
  var MEL_A2 = HEARTH_MEL.slice(); MEL_A2[2] = [[0, "G4", 1], [1, "A4", 1], [2, "C5", 1], [3, "A4", 1]]; MEL_A2[6] = [[0, "D4", 1], [1, "F4", 1], [2, "G4", 2]];
  var MEL_B = [[[0, "C5", 2], [2, "A4", 2]], [[0, "G4", 3]], [[0, "F4", 1], [1, "G4", 1], [2, "A4", 2]], [[0, "G4", 3.5]],
               [[0, "A4", 1], [1, "C5", 1], [2, "A4", 2]], [[0, "G4", 3]], [[0, "F4", 1], [1, "D4", 1], [2, "C4", 2]], [[0, "F4", 4]]];
  var MELS = [HEARTH_MEL, MEL_A2, MEL_B, HEARTH_MEL];
  // the low answering line for the quiet bars (220 to 350 Hz), alternate cycles only
  var COUNTER = { 8: [[0, "C4", 3]], 9: [[0, "A3", 2], [2, "G3", 2]], 10: [[0, "A3", 4]], 12: [[0, "D4", 2], [2, "C4", 2]], 13: [[0, "A3", 4]], 15: [[0, "F3", 4]] };
  function reed(t, f, len, o) {   // soft, breathy clarinet-like voice
    o = o || {}; var s = osc("square", f, t), s2 = osc("triangle", f, t), v = osc("sine", 4.6, t), vg = G(f * .004), lp = filt("lowpass", 650, .5), g = G(0);
    v.connect(vg); vg.connect(s.frequency); vg.connect(s2.frequency); var m = G(.25); s.connect(m); m.connect(lp); s2.connect(lp); lp.connect(g);
    var br = noise(t, len + 1, true), bb = filt("bandpass", f * 2, 3), bgn = G(.02); br.connect(bb); bb.connect(bgn); bgn.connect(g);
    var end = env(g, t, o.a || .6, o.amp || .03, .5, .85, o.r || .9, len);
    [s, s2, v].forEach(function (x) { x.start(t); x.stop(end + .1); });
    out(g, o.bus || musicBus, o.wet == null ? -.5 : o.wet, o.pan || 0);
  }
  var HEARTH = { bpm: 62, eq: { hp: 45, f: 1500, q: .8, cut: -5, shelf: 2800, shelfCut: -7 },
    clean: function () { return HO.verbEQ; },
    start: function (t0, B) { HS.t0 = t0; HS.B = B; HS.calm = false; HS.resolve = false; },
    bar: function (b, t, B) {
    var beat = 60 / 62, len = beat * 4, k = b % 16, cyc = Math.floor(b / 16);
    var W = HO.wide ? 1.55 : 1;
    // listening-fatigue easing: after 10 minutes, ease the whole track down about 2.5 dB over a minute
    if (HO.adaptive) { var age = t - HS.t0 + HS.ageOffset; var tg = age > 600 ? Math.max(.75, 1 - (age - 600) / 60 * .25) : 1; B.gain.setTargetAtTime(tg, t, 2); }
    if (HO.adaptive && HS.calm && k < 8) k = 8 + (k % 8);   // a reading-heavy step: stay in the quiet section
    if (HO.adaptive && HS.resolve) {   // the lesson is done: a soft cadence home, then start the melody fresh
      HS.resolve = false;
      ["C4", "F4", "A4"].forEach(function (x, i) { felt(t + i * beat * .5, n(x), { bus: B, amp: .05, decay: 4, pan: 0 }); });
      pad(t, n("F2"), len, { bus: B, amp: .03, lp: 300, a: .4, r: 2 }); ["A3", "C4", "F4"].forEach(function (x, i) { pad(t, n(x), len, { bus: B, amp: .016, lp: 650, a: .6, r: 2.4, wet: -.45, pan: (i - 1) * .45 * W }); });
      barN = 15; return;
    }
    var bass, padv;
    if (HO.voicing) { var P = HEARTH_VL[cyc % 2]; bass = P.bass[b % 4]; padv = P.pad[b % 4]; }
    else { var ch = HEARTH_CH[b % 4]; bass = ch[0]; padv = ch.slice(1); }
    pad(t, n(bass), len * .95, { bus: B, amp: .028, lp: 300, a: 1.2, r: 1.6, wet: -.3 });
    if (HO.phoneBass) pad(t, n(bass) * 2, len * .95, { bus: B, amp: .009, lp: 360, a: 1.4, r: 1.6, wet: 0 });
    padv.forEach(function (x, i) { pad(t + i * .04, n(x), len * .97, { bus: B, amp: .016, lp: 650, a: 2, r: 2.2, wet: -.45, pan: (i - 1) * .45 * W }); });
    var mel = HO.variety ? MELS[cyc % 4] : HEARTH_MEL;
    if (k < 8) {
      mel[k].forEach(function (m, idx) {
        var shape = HO.variety ? (.9 + .12 * Math.sin(Math.PI * (k + m[0] / 4) / 8)) : 1;   // phrases swell gently in the middle
        var late = HO.variety && k === 7 ? beat * .12 : 0;                                    // a breath before the phrase resolves
        felt(t + m[0] * beat + late + rnd(-.012, .012), n(m[1]), { bus: B, amp: .06 * shape * rnd(.9, 1.04), decay: Math.max(2.2, m[2] * beat * (HO.variety ? 1.7 : 1.4)), pan: HO.wide ? 0 : -.15 });
      });
    } else if (HO.counter && cyc % 2 === 1) {
      (COUNTER[k] || []).forEach(function (m) { reed(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, amp: .02, pan: HO.wide ? .2 : 0 }); });
    } else if (HEARTH_AIR[k]) felt(t + HEARTH_AIR[k][0] * beat, n(HEARTH_AIR[k][1]), { bus: B, amp: .045, decay: 4, pan: HO.wide ? 0 : -.15 });
  } };

  // dust dissolve shared by both bosses' defeats
  S.dust = function (t) { noiseSweep(t, 3, 5000, 800, { amp: .1, pink: true, a: 1.2, wet: .8 }); crackle(t, 2.5, { rate: 25, amp: .05 }); };

  /* ================= UI kit v31 =================
     One family for every interface sound in the game: a soft wooden tick (navigation) and a felt piano (feedback),
     all on F major pentatonic. Every cue is high-passed at 300 Hz (clear of the music) and low-passed near 2.6 kHz
     (out of the 2 to 5 kHz band where the ear is harshest), dry with only a touch of room, and set to one of four
     loudness tiers. Navigation never ducks the music; rapid repeats get quieter, never louder. */
  var CUR = {}, NEW = {}, UISET = "cur", DUCK_CUR = null, lastCue = {};
  var UIK = ["ui_tap", "ui_select", "ui_confirm", "ui_back", "ui_tab", "ui_open", "ui_page", "ui_cursor", "card_flip", "drop", "chip", "match", "correct", "wrong",
    "xp_tick", "streak", "unlock", "badge", "reward", "wren_talk", "wren_happy", "wren_hmm", "wren_cheer"];
  UIK.forEach(function (k) { CUR[k] = S[k]; });
  CUR.ui_cursor = function () {};                   // the current build has no cursor sound
  var NAV = { fat: 0, last: 0 };
  function navTrim() { var w = Date.now(); NAV.fat = (w - NAV.last < 450) ? Math.min(NAV.fat + 1, 3) : 0; NAV.last = w; return Math.pow(10, -2 * NAV.fat / 20); }
  function wood(t, f, o) {   // soft wooden tick: sine body, a bar overtone, a 14 ms felt click; 300 Hz to 2.6 kHz
    o = o || {}; var amp = (o.amp || .04) * (o.trim || 1), dec = o.dec || .08;
    var a = osc("sine", f, t), b = osc("sine", f * 2.76, t), ga = G(0), gb = G(0);
    if (o.bend) a.frequency.exponentialRampToValueAtTime(f * o.bend, t + dec);
    a.connect(ga); b.connect(gb); perc(ga, t, amp, dec, .002); perc(gb, t, amp * .16, dec * .35, .001);
    var hp = filt("highpass", 300, .7), lp = filt("lowpass", o.lp || 2600, .6);
    ga.connect(hp); gb.connect(hp);
    var nz = noise(t, .03), nb = filt("bandpass", o.click || 1500, 1.1), ng = G(0); nz.connect(nb); nb.connect(ng); perc(ng, t, amp * .45, .014, .0008); ng.connect(hp);
    hp.connect(lp); a.start(t); b.start(t); a.stop(t + dec + .05); b.stop(t + dec + .05);
    out(lp, sfxBus, o.wet == null ? -.06 : o.wet, o.pan || 0);
  }
  function fp(t, x, amp, dec) { felt(t, n(x), { amp: amp, decay: dec, bus: sfxBus, wet: -.12 }); }
  // tier 1: navigation (quiet, under 120 ms)
  NEW.ui_cursor = function (t) { wood(t, n("C6"), { amp: .028, dec: .035, trim: navTrim() }); };
  NEW.ui_select = function (t) { wood(t, n("D6"), { amp: .063, dec: .07, trim: navTrim() }); };
  NEW.ui_tap = NEW.ui_select; NEW.ui_tab = NEW.ui_select;
  NEW.ui_page = function (t) { wood(t, n("C5"), { amp: .072, dec: .1, click: 1100, trim: navTrim() }); };
  NEW.ui_confirm = function (t) { var k = navTrim(); wood(t, n("A5"), { amp: .029, dec: .06, trim: k }); wood(t + .055, n("D6"), { amp: .032, dec: .11, trim: k }); };
  NEW.ui_open = NEW.ui_confirm;
  NEW.ui_back = function (t) { var k = navTrim(); wood(t, n("D6"), { amp: .034, dec: .06, trim: k }); wood(t + .055, n("A5"), { amp: .037, dec: .1, trim: k }); };
  // tier 2: actions on the lesson material
  NEW.card_flip = function (t) { noiseSweep(t, .06, 2200, 1200, { amp: .045, q: 1.4, wet: -.06, a: .01, r: .04 }); wood(t + .04, n("A5"), { amp: .05, dec: .07 }); };
  NEW.drop = function (t) { wood(t, n("G5"), { amp: .079, dec: .1, bend: .75, click: 1200 }); };
  NEW.chip = function (t) { wood(t, n("C6"), { amp: .077, dec: .08, bend: .85 }); };
  NEW.xp_tick = function (t) { wood(t, n("F6"), { amp: .028, dec: .03, lp: 3000 }); };
  // tier 3: answers (felt piano; up means right, down means not yet)
  NEW.correct = function (t) { ["F5", "A5", "C6"].forEach(function (x, i) { fp(t + i * .045, x, .033, .6); }); celesta(t + .12, n("F6"), { amp: .008, decay: .5, bus: sfxBus, wet: .15 }); };
  NEW.wrong = function (t) { fp(t, "D5", .067, .35); fp(t + .11, "A4", .073, .45); };
  NEW.match = function (t) { fp(t, "C5", .065, .5); fp(t, "G5", .048, .5); };
  NEW.streak = function (t) { ["F5", "A5", "C6", "F6"].forEach(function (x, i) { fp(t + i * .05, x, .037, .5); }); };
  // tier 4: milestones (rare, allowed to bloom)
  NEW.unlock = function (t) { ["F5", "G5", "A5", "C6", "D6", "F6"].forEach(function (x, i) { fp(t + i * .055, x, .04, .7); }); };
  NEW.badge = function (t) { wood(t, n("C6"), { amp: .08, dec: .08 }); bell(t + .05, n("C5"), { amp: .06, decay: 1.6, bus: sfxBus, wet: .2 }); };
  NEW.reward = function (t) {
    [["F4", 0], ["A4", .12], ["C5", .24], ["F5", .4]].forEach(function (x) { fp(t + x[1], x[0], .08, 1.4); });
    pad(t + .4, n("F3"), 1.4, { amp: .035, bus: sfxBus }); pad(t + .4, n("C4"), 1.4, { amp: .028, bus: sfxBus }); pad(t + .4, n("A4"), 1.4, { amp: .022, bus: sfxBus });
    celesta(t + .6, n("F6"), { amp: .02, decay: 1, bus: sfxBus, wet: .3 });
  };
  // Wren keeps her voice, a little softer, and never on top of a click (see play)
  NEW.wren_talk = function (t) {
    WREN_NOTES = WREN_NOTES || pent(n("C5") - 1, n("D6") + 1);
    var k = 2 + Math.floor(Math.random() * 3);
    for (var i = 0; i < k; i++) { var f = pick(WREN_NOTES); tone(t + i * .08, "sine", f, f * Math.pow(2, 2 / 12), .065, .051, { wet: -.2 }); tone(t + i * .08, "triangle", f * 2, f * 2 * Math.pow(2, 2 / 12), .04, .008, { wet: -.2, lp: 2600 }); }
  };
  NEW.wren_happy = function (t) { tone(t, "sine", n("F5"), n("C6"), .1, .055, { wet: -.25 }); tone(t + .11, "sine", n("A5"), n("F6"), .12, .049, { wet: -.25 }); tone(t + .25, "sine", n("D6"), n("C6"), .1, .031, { wet: -.25 }); };
  NEW.wren_hmm = function (t) { tone(t, "sine", n("C5"), n("A4"), .28, .06, { wet: -.2 }); tone(t + .3, "sine", n("A4"), n("C5"), .22, .048, { wet: -.2 }); };
  NEW.wren_cheer = function (t) { NEW.wren_happy(t); ["F5", "A5", "C6", "F6"].forEach(function (x, i) { fp(t + .2 + i * .07, x, .034, .8); }); };
  var DUCK_NEW = { wren_talk: [.6, .6], wren_happy: [.65, .6], wren_hmm: [.6, .6], wren_cheer: [.5, 1.2], correct: [.6, .6], wrong: [.6, .6], match: [.75, .4],
    streak: [.65, .6], reward: [.35, 2.2], badge: [.6, 1], unlock: [.65, .9], ui_confirm: [.9, .25], ui_open: [.9, .25], ui_back: [.9, .25] };
  var NAVSET = { ui_tap: 1, ui_select: 1, ui_tab: 1, ui_page: 1, ui_confirm: 1, ui_open: 1, ui_back: 1, ui_cursor: 1, card_flip: 1, drop: 1, chip: 1 };
  var lastNav = 0;
  function uiSet(w) { if (w) { UISET = w === "new" ? "new" : "cur"; var T = UISET === "new" ? NEW : CUR; UIK.forEach(function (k) { S[k] = T[k]; }); } return UISET; }
  /* ================= UI kit v32: minimal =================
     No melodies, no intervals. Navigation is unpitched: tiny clicks, a soft key-press, a breath. Answers are a single
     felt strike: a warm open fifth for right, one short muffled note for not yet. Meaning comes from texture, weight
     and length, not from tunes. Same loudness tiers and band limits as v31. */
  var MIN = {};
  function clk(t, o) {   // a click: band-passed noise burst with an optional, very short knock body
    o = o || {}; var amp = (o.amp || .05) * (o.trim || 1);
    var hp = filt("highpass", o.hp || 260, .7), lp = filt("lowpass", o.lp || 2600, .6); hp.connect(lp);
    var nz = noise(t, .06, o.pink), bp = filt("bandpass", o.f || 1600, o.q || 1.2), ng = G(0); nz.connect(bp); bp.connect(ng); perc(ng, t, amp, o.dec || .012, o.a || .0008); ng.connect(hp);
    if (o.body) { var s = osc("sine", o.body, t), sg = G(0); if (o.bend) s.frequency.exponentialRampToValueAtTime(o.body * o.bend, t + (o.bdec || .03)); s.connect(sg); perc(sg, t, amp * (o.bamp || .8), o.bdec || .03, .001); sg.connect(hp); s.start(t); s.stop(t + (o.bdec || .03) + .03); }
    out(lp, sfxBus, o.wet == null ? -.04 : o.wet, 0);
  }
  function breath(t, o) {   // a soft swell of air that cuts off: reads as "pull back"
    o = o || {}; var src = noise(t, (o.len || .08) + .05, true), bp = filt("bandpass", o.f0 || 900, o.q || 1.4), g = G(0);
    bp.frequency.setValueAtTime(o.f0 || 900, t); bp.frequency.exponentialRampToValueAtTime(o.f1 || 500, t + (o.len || .08));
    src.connect(bp); bp.connect(g); var p = g.gain, A = (o.amp || .1) * (o.trim || 1), L = o.len || .08;
    p.setValueAtTime(0, t); p.linearRampToValueAtTime(A, t + L * .75); p.exponentialRampToValueAtTime(.0001, t + L);
    out(g, sfxBus, -.04, 0);
  }
  function strike(t, notes, amp, dec, lp) { notes.forEach(function (x, i) { felt(t + (i ? .004 : 0), n(x), { amp: amp * (i ? .7 : 1), decay: dec, bus: sfxBus, wet: -.12 }); }); }
  // navigation
  MIN.ui_cursor = function (t) { clk(t, { f: 2100, q: 1.6, dec: .007, amp: .245, trim: navTrim() }); };
  MIN.ui_select = function (t) { clk(t, { f: 1800, dec: .012, a: .002, amp: .34, body: 1250, bdec: .016, bamp: .25, trim: navTrim() }); };
  MIN.ui_tap = MIN.ui_select; MIN.ui_tab = MIN.ui_select; MIN.chip = MIN.ui_select;
  MIN.ui_page = function (t) { clk(t, { f: 950, q: 1, dec: .018, a: .0015, amp: .25, body: 480, bdec: .04, bamp: .45, trim: navTrim() }); };
  MIN.ui_confirm = function (t) { var k = navTrim(); clk(t, { f: 1800, dec: .01, amp: .10, body: 1250, bdec: .014, bamp: .25, trim: k }); clk(t + .038, { f: 950, q: 1, dec: .016, amp: .137, body: 480, bdec: .045, bamp: .45, trim: k }); };
  MIN.ui_open = MIN.ui_confirm;
  MIN.ui_back = function (t) { breath(t, { f0: 1100, f1: 520, len: .085, amp: .069, trim: navTrim() }); };
  // actions
  MIN.card_flip = function (t) { breath(t, { f0: 1300, f1: 2300, len: .07, amp: .09, q: 1.1 }); clk(t + .07, { f: 1800, dec: .008, amp: .05 }); };
  MIN.drop = function (t) { clk(t, { f: 700, q: .9, dec: .022, a: .002, amp: .235, body: 380, bdec: .06, bamp: .6, bend: .85 }); };
  MIN.xp_tick = function (t) { clk(t, { f: 2400, q: 1.8, dec: .006, amp: .3 }); };
  // answers: one strike each
  MIN.correct = function (t) { strike(t, ["F5", "C6"], .053, .55); };
  MIN.wrong = function (t) { felt(t, n("A4"), { amp: .147, decay: .22, bus: sfxBus, wet: -.08 }); clk(t, { f: 500, q: .8, dec: .02, amp: .21, body: 300, bdec: .05, bamp: .5 }); };
  MIN.match = function (t) { strike(t, ["C6"], .047, .35); };
  MIN.streak = function (t) { strike(t, ["F5", "C6", "F6"], .045, .7); };
  // milestones: a single rolled chord, not a tune
  MIN.unlock = function (t) { ["F4", "A4", "C5", "F5"].forEach(function (x, i) { felt(t + i * .028, n(x), { amp: .04, decay: 1, bus: sfxBus, wet: -.15 }); }); };
  MIN.badge = function (t) { clk(t, { f: 1500, dec: .012, amp: .12, body: 900, bdec: .03 }); ["F4", "C5", "F5"].forEach(function (x) { felt(t + .03, n(x), { amp: .045, decay: 1.4, bus: sfxBus, wet: -.15 }); }); pad(t + .03, n("F3"), 1, { amp: .03, bus: sfxBus }); };
  MIN.reward = function (t) {
    ["F3", "C4", "F4", "A4", "C5"].forEach(function (x, i) { felt(t + i * .045, n(x), { amp: .07, decay: 2.2, bus: sfxBus, wet: -.2 }); });
    pad(t + .2, n("F3"), 1.6, { amp: .03, bus: sfxBus }); pad(t + .2, n("C4"), 1.6, { amp: .022, bus: sfxBus }); pad(t + .2, n("A4"), 1.6, { amp: .018, bus: sfxBus });
  };
  ["wren_talk", "wren_happy", "wren_hmm", "wren_cheer"].forEach(function (k) { MIN[k] = NEW[k]; });
  var V31 = NEW;
  uiSet = function (w) { if (w) { UISET = (w === "v31" || w === "new") ? w : "cur"; var T = UISET === "new" ? MIN : UISET === "v31" ? V31 : CUR; UIK.forEach(function (k) { S[k] = T[k]; }); } return UISET; };
  /* ================= UI kit v33: quiet =================
     Silent unless it matters. Four interface sounds and one moment, one sound per event:
     Confirm (open, start, lock in), Back (menu, close, cancel), Right, Not yet, and Complete (the closing phrase of
     Ink and Ember). Everything else the screen already shows is silent. Taps fade in over 6 ms so nothing pokes. */
  var QUIET = {}, SILENT = function () {}; SILENT._silent = true;
  function tap(t, f, o) {   // a rounded tap: brief sine knock with a soft attack, muffled
    o = o || {}; var amp = (o.amp || .1) * (o.trim || 1), dec = o.dec || .07;
    var s = osc("sine", f, t), g = G(0), lp = filt("lowpass", o.lp || 1600, .5), hp = filt("highpass", 220, .7);
    s.frequency.exponentialRampToValueAtTime(f * .92, t + dec);
    s.connect(g); var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + .006); p.exponentialRampToValueAtTime(.0001, t + dec);
    var nz = noise(t, .04, true), nb = filt("lowpass", o.lp || 1600, .5), ng = G(0); nz.connect(nb); nb.connect(ng);
    var q = ng.gain; q.setValueAtTime(0, t); q.linearRampToValueAtTime(amp * .35, t + .005); q.exponentialRampToValueAtTime(.0001, t + .03);
    g.connect(hp); ng.connect(hp); hp.connect(lp); s.start(t); s.stop(t + dec + .05);
    out(lp, sfxBus, -.05, 0);
  }
  UIK.forEach(function (k) { QUIET[k] = SILENT; });
  QUIET.ui_confirm = function (t) { tap(t, 520, { amp: .044, dec: .08, lp: 1700, trim: navTrim() }); };
  QUIET.ui_open = QUIET.ui_confirm;
  QUIET.ui_back = function (t) { tap(t, 390, { amp: .048, dec: .07, lp: 1100, trim: navTrim() }); };
  QUIET.ui_cursor = function (t) { if (QS.keys) tap(t, 700, { amp: .03, dec: .03, lp: 1800 }); };   // keyboard only
  QUIET.correct = function (t) { felt(t, n("C5"), { amp: .062, decay: .7, bus: sfxBus, wet: -.15 }); felt(t + .003, n("C6"), { amp: .011, decay: .4, bus: sfxBus, wet: -.15 }); };
  QUIET.match = function (t) { felt(t, n("C5"), { amp: .05, decay: .5, bus: sfxBus, wet: -.15 }); };
  QUIET.wrong = function (t) { felt(t, n("G4"), { amp: .122, decay: .2, bus: sfxBus, wet: -.06 }); };
  QUIET.reward = function (t) { inkComplete(t); };   // lesson complete: Ink and Ember's closing phrase
  QUIET.wren_talk = NEW.wren_talk;                   // the page only asks for it when a lesson opens
  var QS = { keys: false };
  var DUCK_Q = { correct: [.8, .4], wrong: [.85, .35], match: [.85, .3], reward: [.3, 3.2], wren_talk: [.75, .5] };
  uiSet = function (w) {
    if (w) { UISET = (w === "v31" || w === "new" || w === "q") ? w : "cur"; var T = UISET === "q" ? QUIET : UISET === "new" ? MIN : UISET === "v31" ? V31 : CUR; UIK.forEach(function (k) { S[k] = T[k]; }); }
    return UISET;
  };

  /* ================= Combat v36: shared fight sounds, re-cut for phones =================
     The old hits lived almost entirely below 300 Hz: huge on headphones, nearly silent on a phone, and their
     peaks drove the master compressor. These carry their weight in 150 Hz to 2 kHz, with short tails. */
  function thwack(t, o) {   // a strike: a quick air-rip into a knock with a saturated low body
    o = o || {}; var a = o.amp || .3;
    noiseSweep(t, .06, o.f0 || 2200, o.f1 || 900, { amp: a * .45, q: .9, a: .01, wet: -.15 });
    var s = osc("sine", o.body || 150, t), g = G(0), sh = shaper(2.2), lp = filt("lowpass", 1800, .6); s.frequency.exponentialRampToValueAtTime((o.body || 150) * .6, t + .18);
    s.connect(sh); sh.connect(g); g.connect(lp); perc(g, t + .02, a, o.dec || .26, .003); s.start(t); s.stop(t + .4);
    out(lp, sfxBus, o.wet == null ? -.25 : o.wet, 0);
    var k = osc("triangle", o.knock || 330, t), kg = G(0); k.connect(kg); perc(kg, t + .02, a * .35, .09, .002); k.start(t); k.stop(t + .2); out(kg, sfxBus, -.2, 0);
  }
  S.hit = function (t) { thwack(t, { amp: .32 }); };
  S.crit = function (t) { thwack(t, { amp: .36, body: 170, knock: 380 }); fm(t + .03, n("A5"), 3.5, 2.5, .8, .035, { wet: .35 }); fm(t + .03, n("E6"), 2.01, 1.5, .6, .018, { wet: .35 }); };
  S.heart_lost = function (t) {
    thwack(t, { amp: .34, body: 120, knock: 260, f0: 1200, f1: 400, dec: .35 });
    [0, .2].forEach(function (d, i) { var s = osc("sine", 92, t + .25 + d), g = G(0), sh = shaper(4), lp = filt("lowpass", 900); s.connect(sh); sh.connect(g); g.connect(lp); perc(g, t + .25 + d, i ? .07 : .1, .16, .006); s.start(t + .25 + d); s.stop(t + .5 + d); out(lp, sfxBus, -.2, 0); });
  };
  S.shield_block = function (t) { fm(t, 600, 2.76, 5, .35, .1, { wet: .25 }); fm(t, 1250, 3.5, 2.5, .25, .04, { wet: .25 }); thwack(t, { amp: .12, body: 260, knock: 520 }); };

  /* ================= v41: generic creature cues for bosses without their own yet ================= */
  S.min_arrive = function (t) { noiseSweep(t, .5, 300, 1600, { amp: .1, pink: true, a: .35, wet: .5 }); thwack(t + .42, { amp: .14, body: 95, knock: 190, f0: 900, f1: 400 }); };
  S.min_attack = function (t) { noiseSweep(t, .18, 600, 2200, { amp: .12, pink: true, a: .12, wet: .3 }); thwack(t + .16, { amp: .16, body: 120, knock: 260 }); };
  S.min_die = function (t) { S.poof(t); thwack(t, { amp: .1, body: 160, knock: 320 }); };

  /* ducking: the music steps back while Wren speaks or the interface answers you (sidechain-style) */
  var duckOn = true;
  var DUCK = { wren_talk: [.5, .7], wren_happy: [.6, .6], wren_hmm: [.5, .7], wren_cheer: [.5, 1.2], correct: [.55, .7], wrong: [.5, .7],
    reward: [.35, 2.2], badge: [.55, 1], unlock: [.6, .9], ui_select: [.75, .35], ui_confirm: [.75, .4], ui_back: [.75, .4], ui_open: [.7, .5],
    card_flip: [.6, .35], match: [.7, .45], chip: [.75, .35], streak: [.65, .6], drop: [.6, .4], ui_tap: [.85, .25], ui_page: [.7, .35], ui_tab: [.8, .3] };
  function duckMusic(level, rel, delay) {
    if (!duckG) return; var t = now() + .02 + delay, p = duckG.gain;
    p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(Math.min(p.value, level), t + .03);
    p.setTargetAtTime(1, t + .08, rel / 3);
  }
  function play(name, delay) {
    if (!init() || !S[name]) return;
    delay = delay || 0;
    if (S[name]._silent) return;
    if (UISET !== "cur") {
      var w = Date.now();
      if (lastCue[name] && w - lastCue[name] < 70 && !delay) return;          // the same cue twice in 70 ms is one cue
      lastCue[name] = w;
      if (NAVSET[name]) lastNav = w;
      else if (name === "wren_talk" && w - lastNav < 300) delay = Math.max(delay, .2);   // Wren speaks after the click, not on top of it
    }
    play.count = (play.count || 0) + 1;
    OUTK = TRIM[name] || 1;
    try { S[name](now() + .02 + delay); } catch (e) { if (window.console) console.warn("sound", name, e); }
    OUTK = 1;
    var d = (UISET === "q" ? DUCK_Q : UISET !== "cur" ? DUCK_NEW : DUCK)[name.replace(/_old$/, "")]; if (d && duckOn) duckMusic(d[0], d[1], delay);
  }

  /* ---------------------------------------------------------------- music */
  var TR = {}, cur = null, curBus = null, sched = null, nextBar = 0, barN = 0;
  function trackBus(eq) {
    var g = G(0); g._music = true;
    if (!eq) { g.connect(musicBus); return g; }
    var hp = filt("highpass", eq.hp || 40, .7), pk = filt("peaking", eq.f, eq.q || 1), hs = filt("highshelf", eq.shelf || 3000);
    pk.gain.value = eq.cut; hs.gain.value = eq.shelfCut || 0;
    g.connect(hp); hp.connect(pk); pk.connect(hs); hs.connect(musicBus); return g;
  }

  // Ashveil, phase 1: low strings ostinato, an "ah" choir, timpani, horns. D minor, 80 bpm
  TR.ashveil1 = { bpm: 80, bar: function (b, t, B) {
    var beat = 60 / 80, ch = [["D2", "D4", "F4", "A4"], ["Bb1", "D4", "F4", "Bb4"], ["G1", "D4", "G4", "Bb4"], ["A1", "C#4", "E4", "A4"]][b % 4];
    var root = n(ch[0]);
    [1, 0, 1, 1, 0, 1, 2, 1].forEach(function (k, i) { if (k) stac(t + i * beat / 2, root * (k === 2 ? 2 : 1) * 2, { bus: B, amp: i === 0 ? .1 : .07, lp: 900 }); });
    strings(t, root, beat * 3.9, { bus: B, amp: .05, lp: 700, a: .6 });
    ch.slice(1).forEach(function (x, i) { choir(t + .02 * i, n(x), beat * 3.8, { v: (Math.floor(b / 4) % 2) ? "o" : "a", bus: B, amp: .09, a: 1.1, r: 1.2, pan: (i - 1) * .3 }); });
    timp(t, root * 2, { bus: B, amp: .45 }); timp(t + beat * 2, root * 3, { bus: B, amp: .3 });
    if (b % 4 === 3) for (var r = 0; r < 6; r++) timp(t + beat * 3 + r * beat / 6, root * 2, { bus: B, amp: .1 + r * .04, decay: .5 });
    if (b % 4 === 0) { brass(t, root * 2, beat * 3.6, { bus: B, amp: .06, a: 1.4 }); brass(t, root * 3, beat * 3.6, { bus: B, amp: .05, a: 1.4 }); }
    if (b % 8 === 0) bell(t, n("D3"), { bus: B, amp: .09 });
    if (b % 8 >= 4) { var mel = [["A4", "Bb4"], ["A4", "F4"], ["G4", "Bb4"], ["A4", "E4"]][b % 4]; mel.forEach(function (m, i) { choir(t + i * beat * 2, n(m) * 2, beat * 1.9, { v: "a", bus: B, amp: .07, a: .4, r: .8, voices: 2 }); }); }
  } };
  // Ashveil, phase 2: faster, driving, brass and taiko, chanting choir. D minor, 104 bpm
  TR.ashveil2 = { bpm: 104, bar: function (b, t, B) {
    var beat = 60 / 104, ch = [["D2", "D4", "F4", "A4"], ["Bb1", "D4", "F4", "Bb4"], ["C2", "C4", "E4", "G4"], ["A1", "C#4", "E4", "A4"]][b % 4], root = n(ch[0]);
    var ost = [0, 0, 3, 0, 2, 0, 1, 0, 0, 0, 3, 0, 5, 3, 2, 1], sc = [0, 1, 3, 5, 7, 8];
    ost.forEach(function (k, i) { stac(t + i * beat / 4, root * 2 * Math.pow(2, sc[k] / 12), { bus: B, amp: i % 4 ? .06 : .09, lp: 1300, dur: .14 }); });
    [0, 1.5, 2, 3].forEach(function (x, i) { boom(t + x * beat, { bus: B, f: i ? 70 : 52, amp: i ? .45 : .75, decay: .6, wet: .35 }); });
    ch.slice(1).forEach(function (x, i) { choir(t, n(x), beat * 3.9, { v: "o", bus: B, amp: .11, a: .3, r: .8 }); });
    [0, 2.5].forEach(function (x) { ch.slice(1).forEach(function (y) { brass(t + x * beat, n(y) / 2, beat * .7, { bus: B, amp: .045, a: .03, r: .3, bright: 2600 }); }); });
    [0, 1, 2, 3].forEach(function (x) { choir(t + x * beat, n(ch[1]) / 2, beat * .45, { v: ["a", "o", "e", "o"][x], bus: B, amp: .1, a: .02, r: .2, voices: 2 }); });
    if (b % 4 === 3) noiseSweep(t + beat * 2, beat * 2, 2000, 9000, { bus: B, amp: .06, type: "highpass", a: beat * 1.8, wet: .5 });
    if (b % 8 >= 4) choir(t, n(["A5", "Bb5", "G5", "A5"][b % 4]), beat * 3.9, { v: "a", bus: B, amp: .07, a: .5, voices: 2 });
  } };
  // The Seer, phase 1: drone, glass, whispers, a music-box motif with long reverb, distant bell. C phrygian, 66 bpm
  TR.seer1 = { bpm: 66, bar: function (b, t, B) {
    var beat = 60 / 66, len = beat * 4;
    if (b % 2 === 0) { strings(t, n("C2"), len * 2, { bus: B, amp: .045, lp: 500, a: 2, r: 2 }); strings(t, n("G2"), len * 2, { bus: B, amp: .03, lp: 600, a: 2.5, r: 2 }); }
    if (b % 4 === 2) strings(t, n("F#2"), len * 1.8, { bus: B, amp: .02, lp: 600, a: 2, r: 2 });
    glass(t + beat, n(["Eb5", "Db5", "C5", "G4"][b % 4]), beat * 2.5, { bus: B, amp: .03 });
    var motif = [["C6", 0], ["Db6", .75], ["G5", 1.5], ["Ab5", 3]];
    if (b % 2 === 1) motif.forEach(function (m) { celesta(t + m[1] * beat, n(m[0]), { bus: B, amp: .05, decay: 3 }); });
    if (b % 4 === 0) choir(t, n("Db5"), len * 1.6, { v: "u", bus: B, amp: .05, a: 2.5, r: 2.5, voices: 2 });
    if (b % 4 === 0) choir(t, n("C5"), len * 1.6, { v: "u", bus: B, amp: .05, a: 2.5, r: 2.5, voices: 2 });
    whisper(t + rnd(0, beat * 3), rnd(.8, 1.6), { bus: B, amp: .035 });
    boom(t, { bus: B, f: 46, amp: .3, decay: .25, drive: 1, click: 300, wet: .2 }); boom(t + .22, { bus: B, f: 42, amp: .22, decay: .3, drive: 1, click: 300, wet: .2 });
    if (b % 8 === 4) bell(t + beat * 2, n("C3"), { bus: B, amp: .07, decay: 8 });
  } };
  // The Seer, phase 2: tremolo strings, heartbeat kick, shrieking choir cluster, 3+3+2 ostinato. C phrygian, 96 bpm
  TR.seer2 = { bpm: 96, bar: function (b, t, B) {
    var beat = 60 / 96, ch = [["C2", "C4", "Eb4", "G4"], ["Db2", "Db4", "F4", "Ab4"], ["Ab1", "C4", "Eb4", "Ab4"], ["G1", "B3", "D4", "G4"]][b % 4], root = n(ch[0]);
    ch.slice(1).forEach(function (x, i) { strings(t, n(x), beat * 3.9, { bus: B, amp: .03, trem: 13, lp: 3000, a: .2, r: .4, pan: (i - 1) * .4 }); });
    [0, 0, 0, 1, 0, 0, -2, 0].forEach(function (s, i) { stac(t + i * beat / 2, root * 2 * Math.pow(2, s / 12), { bus: B, amp: [0, 3, 6].indexOf(i) >= 0 ? .1 : .06, lp: 1100 }); });
    boom(t, { bus: B, f: 48, amp: .7, decay: .3, drive: 1.2, click: 400, wet: .2 }); boom(t + beat * .5, { bus: B, f: 44, amp: .5, decay: .3, drive: 1.2, click: 400, wet: .2 });
    boom(t + beat * 2, { bus: B, f: 62, amp: .55, decay: .6, wet: .4 }); boom(t + beat * 3.5, { bus: B, f: 62, amp: .35, decay: .4, wet: .4 });
    if (b % 2 === 0) { choir(t, n("C5"), beat * 7.6, { v: "a", bus: B, amp: .06, a: 2, r: 1, voices: 2 }); choir(t, n("Db5"), beat * 7.6, { v: "a", bus: B, amp: .05, a: 2.6, r: 1, voices: 2 }); }
    [0, 1, 2, 3].forEach(function (x) { if (x !== 1) choir(t + x * beat, root * 2, beat * .4, { v: ["o", "u", "o", "e"][x], bus: B, amp: .09, a: .02, r: .2, voices: 2 }); });
    if (b % 4 === 3) { whisper(t + beat * 2, 1.5, { bus: B, amp: .06 }); noiseSweep(t + beat * 2, beat * 2, 1500, 8000, { bus: B, amp: .05, type: "highpass", a: beat * 1.8, wet: .6 }); }
    if (b % 8 === 0) bell(t, n("C3"), { bus: B, amp: .07, decay: 6 });
  } };
  // Wren's study: lessons page. Warm kalimba and harp over a soft pad. F major, 76 bpm, very gentle
  TR.lessons = HEARTH;
  TR.lessons_old = { bpm: 76, bar: function (b, t, B) {
    var beat = 60 / 76, ch = [["F3", "A3", "C4", "E4"], ["Bb2", "D4", "F4", "A4"], ["D3", "F4", "A4", "C5"], ["C3", "E4", "G4", "D5"]][b % 4];
    ch.forEach(function (x, i) { if (i) pad(t, n(x), beat * 3.9, { bus: B, amp: .022, a: 1, r: 1.2 }); });
    pad(t, n(ch[0]), beat * 3.9, { bus: B, amp: .03, lp: 600 });
    var arp = [1, 2, 3, 2, 1, 2, 3, 0];
    arp.forEach(function (k, i) { if (i % 2 === 0 || Math.random() < .6) pluck(t + i * beat / 2, n(ch[k]) * (k ? 2 : 4), { bus: B, amp: .045 + (i === 0 ? .02 : 0), decay: 1.6, kal: i % 4 === 0 }); });
    if (b % 4 === 3) pluck(t + beat * 3.5, n("C6"), { bus: B, amp: .03, decay: 2 });
  } };
  // threshold: the boss intro screen. Wind, a low drone and a distant tolling bell
  TR.threshold = { bpm: 60, bar: function (b, t, B) {
    noiseSweep(t, 4, rnd(200, 400), rnd(500, 900), { bus: B, amp: .05, pink: true, a: 1.8, r: 1.5, wet: .5 });
    strings(t, n("D2"), 3.9, { bus: B, amp: .035, lp: 400, a: 1.5, r: 1.5 });
    if (b % 2 === 0) bell(t + .5, n("D3"), { bus: B, amp: .06, decay: 7 });
    if (b % 4 === 1) choir(t, n("A3"), 3.6, { v: "u", bus: B, amp: .04, a: 2, r: 2, voices: 2 });
  } };
  TR.seerThreshold = { bpm: 60, bar: function (b, t, B) {
    noiseSweep(t, 4, rnd(200, 400), rnd(500, 900), { bus: B, amp: .04, pink: true, a: 1.8, r: 1.5, wet: .5 });
    strings(t, n("C2"), 3.9, { bus: B, amp: .035, lp: 400, a: 1.5, r: 1.5 });
    whisper(t + rnd(0, 2), 1.2, { bus: B, amp: .03 });
    if (b % 2 === 0) bell(t + .5, n("C3"), { bus: B, amp: .05, decay: 7 });
    if (b % 2 === 1) glass(t, n("Db5"), 3, { bus: B, amp: .025 });
  } };

  /* ================= Wren's theme: ten candidates =================
     Each candidate is a two-bar motif plus a two-bar answer, written in scale degrees of F major so the same tune
     can be re-cast in F minor for a boss arena (the "echo"). Learning loop, 16 bars: statement and answer in bars
     1 to 4, the statement alone in bars 9 and 10, and nothing but a warm bed the rest of the time, so the tune
     marks the place without asking for attention. Melody sits F4 to G5, bed below 450 Hz, music EQ as Wren's Hearth. */
  var MAJ = [0, 2, 4, 5, 7, 9, 11], MINS = [0, 2, 3, 5, 7, 8, 10];
  function dg(d, base, sc) { var i = d - 1, o = Math.floor(i / 7), k = ((i % 7) + 7) % 7; return base * Math.pow(2, (12 * o + sc[k]) / 12); }
  var THEMES = [
    { id: 1, gain: 1.17, name: "Hearthlight", inst: "felt", bed: "pulse", bpm: 70, prog: [1, 6, 2, 1],
      a: [[0, 1, 1], [1, 3, 1], [2, 5, 2], [4, 6, 1.5], [5.5, 5, 2.5]], b: [[0, 6, 1], [1, 5, 1], [2, 3, 2], [4, 2, 1.5], [5.5, 1, 2.5]] },
    { id: 2, gain: 1.22, name: "Lantern Steps", inst: "kal", bed: "arp", bpm: 74, prog: [1, 6, 4, 1],
      a: [[0, 5, .5], [.5, 5, .5], [1, 6, 1], [2, 5, 2], [4, 3, 1], [5, 2, 1], [6, 3, 2]], b: [[0, 5, .5], [.5, 5, .5], [1, 6, 1], [2, 8, 2], [4, 6, 1], [5, 5, 1], [6, 1, 2]] },
    { id: 3, gain: 1.1, name: "Open Book", inst: "felt", bed: "pad", bpm: 66, prog: [1, 3, 4, 1],
      a: [[0, 1, 1], [1, 5, 1], [2, 8, 3], [5, 7, 1], [6, 5, 2]], b: [[0, 4, 1], [1, 6, 1], [2, 8, 2], [4, 7, 1], [5, 6, 1], [6, 3, 2]] },
    { id: 4, gain: 1.08, name: "Ink and Ember", inst: "reed", bed: "pad", bpm: 68, prog: [1, 5, 4, 1],
      a: [[0, 3, 1.5], [1.5, 2, .5], [2, 3, 1], [3, 5, 1], [4, 2, 4]], b: [[0, 3, 1.5], [1.5, 2, .5], [2, 3, 1], [3, 6, 1], [4, 5, 2], [6, 1, 2]] },
    { id: 5, gain: 1.24, name: "Wren's Whistle", inst: "kal", bed: "arp", bpm: 76, prog: [1, 4, 1, 5],
      a: [[0, 8, .5], [.5, 6, .5], [1, 8, 1], [2, 9, 1.5], [3.5, 8, .5], [4, 6, 4]], b: [[0, 8, .5], [.5, 6, .5], [1, 8, 1], [2, 5, 1.5], [3.5, 6, .5], [4, 5, 4]] },
    { id: 6, gain: 1.11, name: "Quiet Hours", inst: "harp", bed: "pulse", bpm: 64, prog: [4, 1, 6, 4],
      a: [[0, 6, 1], [1, 5, 1], [2, 3, 1], [3, 2, 1], [4, 1, 3]], b: [[0, 6, 1], [1, 5, 1], [2, 3, 1], [3, 5, 1], [4, 6, 3]] },
    { id: 7, gain: 1.19, name: "Compass", inst: "felt", bed: "arp", bpm: 72, prog: [1, 5, 6, 5],
      a: [[0, 5, 1], [1, 5, .5], [1.5, 6, .5], [2, 5, 1], [3, 3, 1], [4, 5, 4]], b: [[0, 5, 1], [1, 5, .5], [1.5, 6, .5], [2, 8, 1], [3, 6, 1], [4, 5, 4]] },
    { id: 8, gain: 1.06, name: "Morning Draft", inst: "feltreed", bed: "pad", bpm: 70, prog: [1, 2, 6, 1],
      a: [[0, 1, .5], [.5, 2, .5], [1.5, 3, 1.5], [3, 5, .5], [3.5, 3, .5], [4, 2, 4]], b: [[0, 1, .5], [.5, 2, .5], [1.5, 3, 1.5], [3, 5, .5], [3.5, 6, .5], [4, 5, 2], [6, 3, 2]] },
    { id: 9, gain: 1.22, name: "Little Lamp", inst: "celesta", bed: "pad", bpm: 72, prog: [1, 1, 4, 5],
      a: [[0, 5, .5], [.5, 3, .5], [1, 1, 1], [2, 5, .5], [2.5, 3, .5], [3, 2, 1], [4, 1, 4]], b: [[0, 6, .5], [.5, 4, .5], [1, 2, 1], [2, 6, .5], [2.5, 4, .5], [3, 3, 1], [4, 2, 4]] },
    { id: 10, gain: 1.02, name: "Slow River", inst: "felt", inst2: "reed", bed: "breath", bpm: 62, prog: [3, 4, 1, 1],
      a: [[0, 3, 2], [2, 5, 2], [4, 6, 3], [7, 5, 1]], b: [[0, 3, 2], [2, 5, 2], [4, 1, 4]] }
  ];
  function voice(inst, t, f, durS, B, k) {
    k = (k || 1) * 1.26;
    if (inst === "felt") felt(t, f, { bus: B, amp: .058 * k, decay: Math.max(2, durS * 1.6), pan: 0 });
    else if (inst === "harp") pluck(t, f, { bus: B, amp: .07 * k, decay: Math.max(1.3, durS * 1.5), lp: 2200, wet: -.4 });
    else if (inst === "kal") pluck(t, f, { bus: B, amp: .058 * k, decay: 1.5, kal: true, lp: 2400, wet: -.35 });
    else if (inst === "celesta") celesta(t, f, { bus: B, amp: .03 * k, decay: 2.2, wet: -.4 });
    else if (inst === "reed") reed(t, f, Math.max(.25, durS * .92), { bus: B, amp: .03 * k, a: Math.min(.25, durS * .4), r: .5 });
    else if (inst === "feltreed") { felt(t, f, { bus: B, amp: .05 * k, decay: Math.max(2, durS * 1.6) }); reed(t, f, Math.max(.25, durS * .92), { bus: B, amp: .014 * k, a: .15, r: .5 }); }
  }
  function phrase(th, notes, t, beat, B, k, inst) {
    notes.forEach(function (m) { voice(inst || th.inst, t + m[0] * beat + rnd(-.01, .01), dg(m[1], n("F4"), MAJ), m[2] * beat, B, k * rnd(.92, 1.03)); });
  }
  function bedBar(th, c, t, beat, B, g) {
    g *= .85;
    var len = beat * 4, tri = [c, c + 2, c + 4].map(function (d) { return dg(d, n("F3"), MAJ); });
    while (tri[0] > 300) tri = tri.map(function (f) { return f / 2; }); tri = tri.map(function (f) { return f < 175 ? f * 2 : f; });
    var root = dg(c, n("F2"), MAJ); if (root > 125) root /= 2;
    pad(t, root, len * .95, { bus: B, amp: .028 * g, lp: 300, a: 1.2, r: 1.6, wet: -.3 });
    pad(t, root * 2, len * .95, { bus: B, amp: .008 * g, lp: 360, a: 1.4, r: 1.6, wet: 0 });
    tri.forEach(function (f, i) { pad(t + i * .04, f, len * .97, { bus: B, amp: .015 * g, lp: 650, a: 2, r: 2.2, wet: -.45, pan: (i - 1) * .5 }); });
    if (th.bed === "pulse") [0, 2].forEach(function (x) { felt(t + x * beat, root * 2, { bus: B, amp: .02 * g, decay: 1.4, wet: -.3 }); });
    if (th.bed === "arp") [0, 1, 2, 1, 0, 1, 2, 1].forEach(function (k, i) { pluck(t + i * beat / 2, tri[k] * 2, { bus: B, amp: (i % 2 ? .012 : .017) * g, decay: .9, lp: 1400, wet: -.4 }); });
    if (th.bed === "breath") reed(t + beat * .5, tri[1], len * .8, { bus: B, amp: .012 * g, a: 1.2, r: 1.2 });
  }
  var THEME_EQ = { hp: 45, f: 1500, q: .8, cut: -5, shelf: 2800, shelfCut: -7 };
  THEMES.forEach(function (th) {
    var g = th.gain || 1;
    TR["wren_" + th.id] = { bpm: th.bpm, eq: THEME_EQ, bar: function (b, t, B) {
      var beat = 60 / th.bpm, k = b % 16;
      bedBar(th, th.prog[b % 4], t, beat, B, g);
      if (k === 0) phrase(th, th.a, t, beat, B, g);
      if (k === 2) phrase(th, th.b, t, beat, B, g, th.inst2);
      if (k === 8) phrase(th, th.a, t, beat, B, g * .85);
    } };
    TR["wren_" + th.id + "_m"] = { bpm: th.bpm, eq: THEME_EQ, bar: function (b, t, B) {
      var beat = 60 / th.bpm; if (b === 0) phrase(th, th.a, t, beat, B, g); if (b === 2) phrase(th, th.b, t, beat, B, g, th.inst2);
    } };
    // boss echo: the same contour in F minor, an octave down, on low strings and choir, slower, with a timpani pulse
    var bb = Math.round(th.bpm * .82);
    TR["wren_" + th.id + "_boss"] = { bpm: bb, eq: { hp: 35, f: 1500, q: .8, cut: -3, shelf: 3000, shelfCut: -5 }, bar: function (b, t, B0) {
      var B = G(.62); B._music = true; B._clean = B0._clean; B.connect(B0);
      var beat = 60 / bb, len = beat * 4, c = [1, 6, 4, 5][b % 4], k = b % 8;
      var root = dg(c, n("F2"), MINS); if (root > 125) root /= 2;
      strings(t, root, len * .98, { bus: B, amp: .05, lp: 500, a: .8, r: 1.2 });
      [c, c + 2, c + 4].forEach(function (d, i) { var f = dg(d, n("F3"), MINS); while (f > 320) f /= 2; choir(t + i * .03, f, len * .96, { v: "u", bus: B, amp: .045, a: 1.2, r: 1.4, voices: 2, pan: (i - 1) * .4 }); });
      timp(t, root * 2, { bus: B, amp: .22 }); if (b % 2) timp(t + beat * 2.5, root * 2, { bus: B, amp: .12 });
      if (b % 8 === 0) { boom(t, { bus: B, f: 40, amp: .4, decay: 1.4, wet: .5 }); bell(t, n("F3"), { bus: B, amp: .05, decay: 5 }); }
      var mel = k === 0 ? th.a : k === 2 ? th.b : k === 4 ? th.a : null;
      if (mel) mel.forEach(function (m) { var f = dg(m[1], n("F3"), MINS); strings(t + m[0] * beat, f, m[2] * beat * .95, { bus: B, amp: .045, lp: 1400, a: .12, r: .5 }); choir(t + m[0] * beat, f, m[2] * beat * .95, { v: "o", bus: B, amp: .03, a: .15, r: .5, voices: 2 }); });
    } };
  });
  /* ================= Ink and Ember: the developed lessons track =================
     68 bpm, F major. A 32-bar form (about 1 min 53 s) so the tune comes round about once a minute, not twice:
       bars 1-4   the tune and its answer on the reed (every other cycle: only the first half, on felt piano)
       bars 13    a three-note fragment of it, low and soft
       bars 25-28 the tune again on felt piano, the reed answering (even cycles only)
       otherwise  a held-chord bed with the odd single felt note ("ink drops").
     Two chord progressions alternate so the bed never loops exactly. It follows the lesson: a reading-heavy step keeps it in
     the bed; finishing a lesson plays the closing phrase as the Complete sound, rests, then starts the tune afresh.
     After ten minutes it eases itself down about 2.5 dB. */
  function reed2(t, f, len, o) {   // a softer, rounder reed: triangle and sine, a little edge, vibrato that arrives late
    o = o || {}; var amp = o.amp || .03, a = o.a || .09, r = o.r || .45;
    var s1 = osc("triangle", f, t), s2 = osc("sine", f * 2, t), s3 = osc("square", f, t), v = osc("sine", 4.8, t), vg = G(0);
    vg.gain.setValueAtTime(0, t); vg.gain.setValueAtTime(0, t + .32); vg.gain.linearRampToValueAtTime(f * .0045, t + .75);
    v.connect(vg); [s1, s2, s3].forEach(function (x) { vg.connect(x.frequency); });
    var m2 = G(.22), m3 = G(.07), lp = filt("lowpass", Math.min(1500, f * 2.4), .5), g = G(0);
    s1.connect(lp); s2.connect(m2); m2.connect(lp); s3.connect(m3); m3.connect(lp); lp.connect(g);
    var br = noise(t, len + .6, true), bb = filt("bandpass", f * 2.5, 2.5), bgn = G(0); br.connect(bb); bb.connect(bgn); bgn.connect(g);
    bgn.gain.setValueAtTime(0, t); bgn.gain.linearRampToValueAtTime(.012, t + a * .6); bgn.gain.setTargetAtTime(.004, t + a, .15);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + a); p.setTargetAtTime(amp * .82, t + a, .25);
    var end = t + Math.max(a, len); p.setTargetAtTime(0, end, r / 4);
    [s1, s2, s3, v].forEach(function (x) { x.start(t); x.stop(end + r + .1); });
    out(g, o.bus || musicBus, o.wet == null ? -.45 : o.wet, o.pan || 0);
  }
  var INK_A = [[0, 3, 1.5], [1.5, 2, .5], [2, 3, 1], [3, 5, 1], [4, 2, 4]];
  var INK_B = [[0, 3, 1.5], [1.5, 2, .5], [2, 3, 1], [3, 6, 1], [4, 5, 2], [6, 1, 2]];
  var INK_F = [[0, 3, 1.5], [1.5, 2, .5], [2, 3, 2]];
  var INK_P = [[1, 5, 4, 1], [6, 4, 1, 5]];
  var IK = { hold: 0, calm: false };
  function inkPhrase(notes, t, beat, B, inst, k, oct) {
    notes.forEach(function (m) {
      var f = dg(m[1], n("F4"), MAJ) * (oct || 1), d = m[2] * beat, tt = t + m[0] * beat + rnd(-.008, .008), kk = k * rnd(.93, 1.03);
      if (inst === "reed") reed2(tt, f, d * .94, { bus: B, amp: .034 * kk, a: Math.min(.12, d * .3) });
      else if (inst === "felt") felt(tt, f, { bus: B, amp: .066 * kk, decay: Math.max(2, d * 1.6) });
      else { felt(tt, f, { bus: B, amp: .056 * kk, decay: Math.max(2, d * 1.6) }); reed2(tt, f, d * .94, { bus: B, amp: .012 * kk, a: .1 }); }
    });
  }
  function inkComplete(t) {   // the Complete sound: the answer phrase, quickened, ending on a held F chord
    var beat = .34, ph = [[0, 3, 1], [1, 2, .5], [1.5, 3, 1], [2.5, 6, 1], [3.5, 5, 1], [4.5, 1, 3]];
    ph.forEach(function (m) { var f = dg(m[1], n("F4"), MAJ); felt(t + m[0] * beat, f, { amp: .063, decay: m[2] * beat * 2.4 + .4, bus: sfxBus, wet: -.2 }); });
    reed2(t + 4.5 * beat, n("F4"), 1.3, { bus: sfxBus, amp: .016, a: .25, r: 1 });
    pad(t + 4.5 * beat, n("F3"), 1.6, { amp: .03, bus: sfxBus }); pad(t + 4.5 * beat, n("C4"), 1.6, { amp: .02, bus: sfxBus }); pad(t + 4.5 * beat, n("A3"), 1.6, { amp: .018, bus: sfxBus });
  }
  TR.ink = { bpm: 68, eq: THEME_EQ, clean: function () { return true; },
    start: function (t0, B) { HS.t0 = t0; HS.B = B; HS.calm = false; HS.resolve = false; IK.hold = 0; },
    bar: function (b, t, B) {
      var beat = 60 / 68, len = beat * 4, k = b % 32, cyc = Math.floor(b / 32), g = 1.13;
      var age = t - HS.t0 + HS.ageOffset, tg = age > 600 ? Math.max(.75, 1 - (age - 600) / 60 * .25) : 1; B.gain.setTargetAtTime(tg, t, 2);
      if (HS.resolve) { HS.resolve = false; IK.hold = 5; }                       // lesson complete: the Complete sound speaks, the music rests
      var prog = INK_P[Math.floor(k / 8) % 2 === 0 ? 0 : 1], c = prog[k % 4];
      bedBar({ bed: "pad" }, c, t, beat, B, g * (IK.hold ? .7 : 1));
      if (IK.hold) { if (--IK.hold === 0) barN = -1; return; }                    // ...then the tune starts afresh
      var mel = !HS.calm, even = cyc % 2 === 0 || cyc === 0;
      if (mel && k === 0) inkPhrase(INK_A, t, beat, B, even ? "reed" : "felt", g * (even ? 1 : .85));
      else if (mel && k === 2 && even) inkPhrase(INK_B, t, beat, B, "reed", g);
      else if (mel && k === 12) inkPhrase(INK_F, t, beat, B, "felt", g * .7);
      else if (mel && k === 24 && even) inkPhrase(INK_A, t, beat, B, "felt", g * .9);
      else if (mel && k === 26 && even) inkPhrase(INK_B, t, beat, B, "both", g * .9);
      else if ({ 6: 1, 9: 1, 17: 1, 20: 1, 30: 1 }[k]) {                            // ink drops: one soft chord tone
        var tri = [c, c + 2, c + 4], d = tri[(k + cyc) % 3]; felt(t + beat * 2, dg(d, n("F4"), MAJ), { bus: B, amp: .04 * g, decay: 3.5 });
      }
    } };
  // a short version for the review page: the opening four bars only
  TR.ink_m = { bpm: 68, eq: THEME_EQ, bar: function (b, t, B) { var beat = 60 / 68; if (b === 0) inkPhrase(INK_A, t, beat, B, "reed", 1); if (b === 2) inkPhrase(INK_B, t, beat, B, "reed", 1); } };

  /* ================= Gothic orchestra v37: choir, low strings, brass, war drums =================
     A new choir voice, closer to a real ensemble: four voice types (bass, tenor, alto, soprano) with their own
     five-formant vowel tables, a pitch scoop at each onset, vibrato that arrives late, voices spread left and right,
     and consonants for chanting (k, t, d, s, m). Then a Souls-style score for Ashveil in two phases. */
  var FORM = {   // [freq, dB, bandwidth] x5, classic singer formant tables
    bass: { a: [[600, 0, 60], [1040, -7, 70], [2250, -9, 110], [2450, -9, 120], [2750, -20, 130]], o: [[400, 0, 40], [750, -11, 80], [2400, -21, 100], [2600, -20, 120], [2900, -40, 120]],
      u: [[350, 0, 40], [600, -20, 80], [2400, -32, 100], [2675, -28, 120], [2950, -36, 120]], e: [[400, 0, 40], [1620, -12, 80], [2400, -9, 100], [2800, -12, 120], [3100, -18, 120]],
      i: [[250, 0, 60], [1750, -30, 90], [2600, -16, 100], [3050, -22, 120], [3340, -28, 120]] },
    tenor: { a: [[650, 0, 80], [1080, -6, 90], [2650, -7, 120], [2900, -8, 130], [3250, -22, 140]], o: [[400, 0, 40], [800, -10, 80], [2600, -12, 100], [2800, -12, 120], [3000, -26, 120]],
      u: [[350, 0, 40], [600, -20, 60], [2700, -17, 100], [2900, -14, 120], [3300, -26, 120]], e: [[400, 0, 70], [1700, -14, 80], [2600, -12, 100], [3200, -14, 120], [3580, -20, 120]],
      i: [[290, 0, 40], [1870, -15, 90], [2800, -18, 100], [3250, -20, 120], [3540, -30, 120]] },
    alto: { a: [[800, 0, 80], [1150, -4, 90], [2800, -20, 120], [3500, -36, 130], [4950, -60, 140]], o: [[450, 0, 70], [800, -9, 80], [2830, -16, 100], [3500, -28, 130], [4950, -55, 135]],
      u: [[325, 0, 50], [700, -12, 60], [2530, -30, 170], [3500, -40, 180], [4950, -64, 200]], e: [[400, 0, 60], [1600, -24, 80], [2700, -30, 120], [3300, -35, 150], [4950, -60, 200]],
      i: [[350, 0, 50], [1700, -20, 100], [2700, -30, 120], [3700, -36, 150], [4950, -60, 200]] },
    soprano: { a: [[800, 0, 80], [1150, -6, 90], [2900, -32, 120], [3900, -20, 130], [4950, -50, 140]], o: [[450, 0, 70], [800, -11, 80], [2830, -22, 100], [3800, -22, 130], [4950, -50, 135]],
      u: [[325, 0, 50], [700, -16, 60], [2700, -35, 170], [3800, -40, 180], [4950, -60, 200]], e: [[350, 0, 60], [2000, -20, 100], [2800, -15, 120], [3600, -40, 150], [4950, -56, 200]],
      i: [[270, 0, 60], [2140, -12, 90], [2950, -26, 100], [3900, -26, 120], [4950, -44, 120]] }
  };
  function partOf(f) { return f < 196 ? "bass" : f < 330 ? "tenor" : f < 560 ? "alto" : "soprano"; }
  function fbank(part, v, dest) {   // one formant bank -> dest
    var inp = G(1), F = FORM[part][v] || FORM[part].a;
    F.forEach(function (x) { var bp = filt("bandpass", x[0], x[0] / x[2]), g = G(Math.pow(10, x[1] / 20) * 2.4); inp.connect(bp); bp.connect(g); g.connect(dest); });
    return inp;
  }
  function consonant(t, c, amp, dest) {
    var spec = { t: [4200, 1.2, .016], k: [1900, 2, .028], d: [2800, 1.5, .012], s: [6500, .8, .07], p: [900, 1, .014] }[c];
    if (!spec) return 0; var src = noise(t, spec[2] + .02), bp = filt("bandpass", spec[0], spec[1]), g = G(0);
    src.connect(bp); bp.connect(g); perc(g, t, amp, spec[2], .002); g.connect(dest); return c === "s" ? .05 : .012;
  }
  function choir2(t, f, len, o) { if (STEM.choir) return 0;
    o = o || {}; var part = o.part || partOf(f), voices = o.voices || 4, amp = (o.amp || .1) / Math.sqrt(voices), v = o.v || "a";
    var spread = o.spread == null ? .55 : o.spread, a = o.a == null ? .35 : o.a, r = o.r == null ? .6 : o.r, sus = o.s == null ? .85 : o.s;
    var out2 = G(1), tilt = filt("lowpass", part === "soprano" ? 5000 : 3600, .5); out2.connect(tilt);
    var bl, br;
    if (o.mono || voices < 3) { bl = br = fbank(part, v, out2); }   // one formant bank: cheaper, for short chanted syllables
    else { var pl = ctx.createStereoPanner(), pr = ctx.createStereoPanner(); pl.pan.value = -spread; pr.pan.value = spread; pl.connect(out2); pr.connect(out2); bl = fbank(part, v, pl); br = fbank(part, v, pr); }
    var lead = 0; if (o.cons === "m" || o.cons === "n") lead = .06; else if (o.cons) lead = consonant(t, o.cons, amp * voices * .9, out2);
    var t0 = t + lead, end = t0 + len;
    for (var i = 0; i < voices; i++) {
      var tt = t0 + rnd(0, o.tight ? .012 : .035), det = Math.pow(2, rnd(-12, 12) / 1200), ff = f * det;
      var s = osc("sawtooth", ff * .985, tt), vib = osc("sine", rnd(5, 5.9), tt), vd = G(0);
      s.frequency.setValueAtTime(ff * .985, tt); s.frequency.exponentialRampToValueAtTime(ff, tt + .07);   // the singer's scoop
      vd.gain.setValueAtTime(0, tt); vd.gain.linearRampToValueAtTime(ff * .0055, tt + Math.min(.45, len * .6)); vib.connect(vd); vd.connect(s.frequency);
      if (o.glide) s.frequency.exponentialRampToValueAtTime(ff * o.glide, tt + len);
      var g = G(0); s.connect(g); g.connect(i % 2 ? br : bl);
      var p = g.gain; p.setValueAtTime(0, tt); p.linearRampToValueAtTime(amp, tt + a); p.setTargetAtTime(amp * sus, tt + a, .2); p.setTargetAtTime(0, Math.max(tt + a, end), r / 4);
      s.start(tt); vib.start(tt); s.stop(end + r + .2); vib.stop(end + r + .2);
      if (lead && (o.cons === "m" || o.cons === "n")) { var h = osc("sine", ff, t), hl = filt("lowpass", 350), hg = G(0); h.connect(hl); hl.connect(hg); perc(hg, t, amp * .6, lead + .04, .01); hg.connect(out2); h.start(t); h.stop(t + lead + .1); }
    }
    var brn = noise(t0, len + r, true), bb = filt("bandpass", FORM[part][v][1][0], 1.5), bg = G(0); brn.connect(bb); bb.connect(bg); bg.connect(out2);
    bg.gain.setValueAtTime(0, t0); bg.gain.linearRampToValueAtTime(amp * voices * .05, t0 + a); bg.gain.setTargetAtTime(0, end, r / 4);
    out(tilt, o.bus || musicBus, o.wet == null ? .6 : o.wet, o.pan || 0);
    return end + r;
  }
  function chord2(t, notes, len, o) { notes.forEach(function (x, i) { choir2(t + i * .012, n(x), len, Object.assign({ pan: 0 }, o)); }); }
  function chant(t, beat, line, f0, o) {   // line: [[beat, "syl", dur]], syllable = consonant + vowel; pitch fixed or per note
    line.forEach(function (m) { var syl = m[1], c = syl.length > 1 ? syl[0] : null, v = syl[syl.length - 1], f = m[3] ? n(m[3]) : f0;
      choir2(t + m[0] * beat, f, m[2] * beat * .8, Object.assign({ v: v, cons: c, a: .03, r: .18, s: .7, tight: true, mono: true, voices: 3, pan: (m[0] * 2) % 2 ? .25 : -.25 }, o)); });
  }

  function ostinato(t, notes, step, o) { if (STEM.strings) return 0;   // a whole bar of short bowed notes on one pair of oscillators (far cheaper than one voice per note)
    o = o || {}; var s1 = osc("sawtooth", notes[0], t), s2 = osc("sawtooth", notes[0] * 1.004, t), lp = filt("lowpass", o.lp || 1300, 1.2), g = G(0), dur = o.dur || step * .9;
    s1.connect(lp); s2.connect(lp); lp.connect(g); g.gain.setValueAtTime(0, t);
    notes.forEach(function (f, i) { var tt = t + i * step, a = (o.acc && o.acc(i)) ? (o.amp || .07) : (o.amp || .07) * .65;
      s1.frequency.setValueAtTime(f, tt); s2.frequency.setValueAtTime(f * 1.004, tt);
      lp.frequency.setValueAtTime((o.lp || 1300) * 1.8, tt); lp.frequency.exponentialRampToValueAtTime(o.lp || 1300, tt + .06);
      g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(a, tt + .006); g.gain.exponentialRampToValueAtTime(.0005, tt + dur); });
    var end = t + notes.length * step + .1; s1.start(t); s2.start(t); s1.stop(end); s2.stop(end);
    out(g, o.bus || musicBus, o.wet == null ? .3 : o.wet, o.pan || 0);
  }
  function chantLine(t, beat, line, o) { if (STEM.choir) return 0;   // one small choir that sings a whole line of syllables: [[beat, "syl", dur, note]]
    o = o || {}; var part = o.part || partOf(n(line[0][3])), voices = o.voices || 3, amp = (o.amp || .09) / Math.sqrt(voices);
    var out2 = G(1), tilt = filt("lowpass", 3600, .5); out2.connect(tilt);
    var F0 = FORM[part].a, bank = [], inp = G(1);
    F0.forEach(function (x) { var bp = filt("bandpass", x[0], x[0] / x[2]), g = G(Math.pow(10, x[1] / 20) * 2.4); inp.connect(bp); bp.connect(g); g.connect(out2); bank.push([bp, g]); });
    var last = t + line[line.length - 1][0] * beat + line[line.length - 1][2] * beat + .5, vs = [];
    for (var i = 0; i < voices; i++) { var sv = osc("sawtooth", n(line[0][3]), t), vib = osc("sine", rnd(5, 5.9), t), vd = G(n(line[0][3]) * .004), g = G(0);
      vib.connect(vd); vd.connect(sv.frequency); sv.connect(g); g.connect(inp); g.gain.setValueAtTime(0, t); sv.start(t); vib.start(t); sv.stop(last); vib.stop(last); vs.push([sv, g, Math.pow(2, rnd(-10, 10) / 1200), rnd(0, .02)]); }
    line.forEach(function (m) {
      var tt = t + m[0] * beat, syl = m[1], c = syl.length > 1 ? syl[0] : null, v = syl[syl.length - 1], f = n(m[3]), d = m[2] * beat * .8, F = FORM[part][v] || F0;
      if (c && c !== "m" && c !== "n") consonant(tt - .012, c, amp * voices * .8, out2);
      bank.forEach(function (b, j) { b[0].frequency.setTargetAtTime(F[j][0], tt - .01, .015); b[1].gain.setTargetAtTime(Math.pow(10, F[j][1] / 20) * 2.4, tt - .01, .015); });
      vs.forEach(function (x) { var t2 = tt + x[3], ff = f * x[2]; x[0].frequency.setValueAtTime(ff * .985, t2); x[0].frequency.exponentialRampToValueAtTime(ff, t2 + .05);
        x[1].gain.setValueAtTime(0, t2); x[1].gain.linearRampToValueAtTime(amp, t2 + .03); x[1].gain.setTargetAtTime(amp * .7, t2 + .03, .08); x[1].gain.setTargetAtTime(0, t2 + d, .05); });
    });
    out(tilt, o.bus || musicBus, o.wet == null ? .6 : o.wet, o.pan || 0);
  }
  function cymSwell(t, len, o) { if (STEM.perc) return 0; o = o || {}; noiseSweep(t, len, 2500, 9000, { bus: o.bus, amp: o.amp || .05, type: "highpass", a: len * .9, wet: .6 }); }
  function taiko(t, o) { o = o || {}; boom(t, { bus: o.bus, f: o.f || 62, amp: o.amp || .5, decay: o.decay || .5, wet: .35, click: 900 }); }

  /* ---- Ashveil, phase 1: D minor, 76 bpm. Dread and weight: a creeping low-string ostinato with a flat-second
     neighbour (D, E-flat), male choir holding the chords, a horn call, then the choir taking the call up. ---- */
  var A1C = ["Dm", "Dm", "Bb", "A", "Dm", "Bb", "Eb", "A", "Dm", "F", "Gm", "A", "Bb", "Gm", "Eb", "A"];
  var CH = {   // root (low), male chord, full chord
    Dm: ["D2", ["D3", "A3", "D4", "F4"], ["D3", "A3", "F4", "A4", "D5"]], Bb: ["Bb1", ["Bb2", "F3", "D4", "F4"], ["Bb2", "F3", "D4", "F4", "Bb4"]],
    A: ["A1", ["A2", "E3", "C#4", "E4"], ["A2", "E3", "C#4", "E4", "A4"]], Eb: ["Eb2", ["Eb3", "Bb3", "Eb4", "G4"], ["Eb3", "Bb3", "G4", "Bb4", "Eb5"]],
    F: ["F2", ["F3", "A3", "C4", "F4"], ["F3", "C4", "F4", "A4", "C5"]], Gm: ["G1", ["G2", "D3", "Bb3", "D4"], ["G2", "D3", "Bb3", "D4", "G4", "Bb4"]]
  };
  var HORN = { 4: [[0, "D4", 2], [2, "F4", 1], [3, "E4", 1]], 5: [[0, "D4", 1.5], [1.5, "C4", .5], [2, "Bb3", 2]], 6: [[0, "Eb4", 2], [2, "D4", 1], [3, "C4", 1]], 7: [[0, "C#4", 4]] };
  var SYL = ["ka", "ro", "te", "mo", "do", "ra", "sa", "to"];
  TR.ash37_1 = { bpm: 76, bar: function (b, t, B) {
    var beat = 60 / 76, len = beat * 4, k = b % 16, c = A1C[k], C = CH[c], root = n(C[0]);
    // low strings: eighths, with the dread neighbour on the tonic chords
    var pat = c === "Dm" ? [0, 0, 0, 0, 1, 0, 0, -1] : [0, 0, 0, 0, 0, 0, 0, 0];
    ostinato(t, pat.map(function (s) { return root * 2 * Math.pow(2, s / 12); }), beat / 2, { bus: B, amp: .08, lp: 900, dur: .2, acc: function (i) { return i % 4 === 0; } });
    strings(t, root, len * .98, { bus: B, amp: .035, lp: 500, a: .6, r: 1 });
    timp(t, root * 2, { bus: B, amp: 0.189 }); timp(t + beat * 2, root * 2, { bus: B, amp: 0.126 });
    if (k % 4 === 3) for (var r = 0; r < 8; r++) timp(t + beat * 2 + r * beat / 4, root * 2, { bus: B, amp: 0.038 + r * 0.013, decay: .4 });
    if (k === 0 || k === 8) bell(t, n("D3"), { bus: B, amp: 0.038, decay: 6 });
    // the choir: men alone on "oh" for eight bars, then the full choir on "ah"
    if (k < 8) chord2(t, C[1], len * .96, { bus: B, v: "o", amp: 0.175, voices: 3, a: .9, r: 1.2 });
    else chord2(t, C[2], len * .96, { bus: B, v: "a", amp: 0.166, voices: 3, a: .6, r: 1 });
    // the horn call
    if (HORN[k - 0] && k >= 4 && k < 8) HORN[k].forEach(function (m) { brass(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, amp: 0.051, a: .25, bright: 1500 }); brass(t + m[0] * beat, n(m[1]) / 2, m[2] * beat * .95, { bus: B, amp: 0.034, a: .25, bright: 900 }); });
    // the choir takes the call, chanted
    if (k >= 8 && k < 12) { var hm = HORN[k - 4]; chantLine(t, beat, hm.map(function (m, i) { return [m[0], SYL[(k * 3 + i) % SYL.length], m[2], m[1]]; }), { bus: B, amp: .11, voices: 4, part: "tenor" }); }
    // the last four: brass stabs and a swell back to the top
    if (k >= 12) { [0, 2.5].forEach(function (x) { C[1].slice(0, 3).forEach(function (y) { brass(t + x * beat, n(y), beat * .6, { bus: B, amp: 0.03, a: .03, r: .3, bright: 2000 }); }); }); taiko(t, { bus: B, amp: 0.252 }); taiko(t + beat * 2, { bus: B, amp: 0.189 }); }
    if (k === 15) cymSwell(t + beat * 1, beat * 3, { bus: B, amp: 0.032 });
  } };

  /* ---- Ashveil, phase 2: 112 bpm. Everything doubles: sixteenth-note strings, war drums, men chanting every
     eighth, women soaring above, the horn call blazing with the tenors, the flat-second cadence hammered. ---- */
  var A2C = ["Dm", "Dm", "Bb", "A", "Dm", "Bb", "Eb", "A", "Gm", "Dm", "Eb", "A", "Bb", "Gm", "Eb", "A"];
  var HIGH = { 0: ["A4", 8], 2: ["Bb4", 4], 3: ["A4", 4], 4: ["D5", 8], 6: ["Eb5", 4], 7: ["C#5", 4], 8: ["D5", 4], 9: ["F5", 4], 10: ["Eb5", 4], 11: ["E5", 4], 12: ["F5", 4], 13: ["D5", 4], 14: ["Eb5", 4], 15: ["C#5", 4] };
  TR.ash37_2 = { bpm: 112, bar: function (b, t, B) {
    var beat = 60 / 112, len = beat * 4, k = b % 16, c = A2C[k], C = CH[c], root = n(C[0]);
    var pat = [0, 0, 12, 0, 1, 0, 12, 0, 0, 0, 12, 0, 3, 1, 0, -1];
    ostinato(t, pat.map(function (s) { return root * 2 * Math.pow(2, s / 12); }), beat / 4, { bus: B, amp: .07, lp: 1300, dur: .12, acc: function (i) { return i % 4 === 0; } });
    strings(t, root, len * .98, { bus: B, amp: .04, lp: 600, a: .2, r: .6 });
    strings(t, n(C[1][2]) * 2, len * .98, { bus: B, amp: .014, trem: 14, lp: 3000, a: .2, r: .4, pan: .3 });
    // war drums
    [0, .75, 1.5, 2, 3, 3.5].forEach(function (x, i) { taiko(t + x * beat, { bus: B, f: i % 3 ? 70 : 54, amp: i % 3 ? .13 : .22, decay: i % 3 ? .35 : .6 }); });
    if (k % 2 === 0) boom(t, { bus: B, f: 38, amp: 0.18, decay: 1.2, wet: .5 });
    if (k % 4 === 3) cymSwell(t + beat * 2, beat * 2, { bus: B, amp: 0.024 });
    if (k === 0 || k === 8) bell(t, n("D3"), { bus: B, amp: 0.028, decay: 6 });
    // men chant every eighth on the root and fifth
    var m5 = [C[1][0], C[1][1]];
    chantLine(t, beat, [0, 1, 2, 3, 4, 5, 6, 7].map(function (i) { return [i * .5, SYL[(i + k * 2) % SYL.length], .45, m5[i === 3 || i === 7 ? 1 : 0]]; }), { bus: B, amp: .085, voices: 3, part: "bass" });
    // women above: long, high lines
    if (HIGH[k]) choir2(t, n(HIGH[k][0]), beat * HIGH[k][1] * .97, { bus: B, v: "a", amp: 0.168, voices: 4, a: .25, r: .8, part: "soprano" });
    choir2(t, n(C[2][2]), len * .97, { bus: B, v: "a", amp: 0.112, voices: 3, a: .3, r: .6, part: "alto" });
    // the horn call, blazing, doubled by the tenors (bars 5-8 and 13-16)
    var hk = (k >= 4 && k < 8) ? k : (k >= 12 ? k - 8 : -1);
    if (hk >= 0) HORN[hk].forEach(function (m) {
      brass(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, amp: 0.06, a: .08, bright: 2200 }); brass(t + m[0] * beat, n(m[1]) / 2, m[2] * beat * .95, { bus: B, amp: 0.04, a: .08, bright: 1200 });
      choir2(t + m[0] * beat, n(m[1]), m[2] * beat * .9, { bus: B, v: "a", amp: 0.157, voices: 3, a: .06, r: .4, part: "tenor", mono: true });
    });
    if (c === "Eb" || c === "A") [0, 1, 2, 3].forEach(function (x) { C[1].slice(0, 3).forEach(function (y) { brass(t + x * beat, n(y), beat * .4, { bus: B, amp: 0.02, a: .02, r: .2, bright: 2400 }); }); });
  } };

  /* ================= Minimal gothic v38: few voices, each made properly =================
     Phase 1 has three elements: a men's choir, a low war-drum heartbeat, a cathedral bell.
     Phase 2 keeps them and adds one more (a bowed low-string ostinato). The ramp comes from transforming them:
     tempo 60 to 100, the men chanting, the women entering above, the drums doubling, the bell striking twice as often.
     Every element has its own room: one dark cathedral reverb per track, 6.5 s, so the space is part of the sound. */
  var GLOT = null, CATH_IR = null, CATH = null;
  function glottal() {   // a sung source: harmonics falling at about 12 dB per octave with a soft notch, far less buzzy than a sawtooth
    if (GLOT) return GLOT; var N = 48, re = new Float32Array(N), im = new Float32Array(N);
    for (var k = 1; k < N; k++) im[k] = Math.pow(k, -1.45) * (1 - .35 * Math.exp(-Math.pow((k - 6) / 2.2, 2)));
    return (GLOT = ctx.createPeriodicWave(re, im));
  }
  function cathedralIR() {
    if (CATH_IR) return CATH_IR; var rate = ctx.sampleRate, len = Math.floor(rate * 6.5), b = ctx.createBuffer(2, len, rate), pre = Math.floor(rate * .028);
    for (var c = 0; c < 2; c++) { var d = b.getChannelData(c), lp = 0, lp2 = 0;
      for (var i = pre; i < len; i++) { var x = (i - pre) / (len - pre), dec = Math.exp(-x * 6.2), tone = 2600 * Math.exp(-x * 2.4) + 500, k = Math.exp(-2 * Math.PI * tone / rate);
        var w = (Math.random() * 2 - 1) * dec; lp = lp * k + w * (1 - k); lp2 = lp2 * k + lp * (1 - k); d[i] = lp2 * 2.6; }
      for (var e = 0; e < 14; e++) { var p = pre + Math.floor(rate * (.01 + Math.random() * .11)); d[p] += (Math.random() - .5) * .5 * (1 - e / 16); } }
    return (CATH_IR = b);
  }
  function cathOn(B) {   // a fresh cathedral for each track, feeding that track's bus so it fades and steps back with the music
    var inp = G(1), cv = ctx.createConvolver(), hp = filt("highpass", 90, .7), o = G(.55); cv.buffer = cathedralIR(); inp.connect(hp); hp.connect(cv); cv.connect(o); o.connect(B); CATH = inp; return inp;
  }
  function send(node, B, dry, wet) { var d = G(dry == null ? 1 : dry); node.connect(d); d.connect(B); if (CATH && wet) { var w = G(wet * ((B && B._k) || 1)); node.connect(w); w.connect(CATH); } }

  // ---- the choir: glottal source, five formants per voice type, vowels that morph through a long note, breath,
  // slow pitch drift and late vibrato per singer, a scoop into each note, voices split left and right
  function choir3(t, f, len, o) { if (STEM.choir) return 0;
    o = o || {}; var part = o.part || partOf(f), voices = o.voices || 3, amp = (o.amp || .1) / Math.sqrt(voices);
    var vow = o.v || ["o"]; if (typeof vow === "string") vow = [vow];
    var a = o.a == null ? .6 : o.a, r = o.r == null ? 1.2 : o.r, sus = o.s == null ? .9 : o.s, end = t + len;
    var mix = G(1), tilt = filt("lowpass", part === "soprano" ? 5200 : part === "alto" ? 4200 : 3400, .5), chest = filt("lowshelf", 220); chest.gain.value = part === "bass" ? 3 : 1;
    mix.connect(chest); chest.connect(tilt);
    var banks = [], sides = o.mono ? [0] : [-1, 1];
    sides.forEach(function (sd) { var inp = G(1), p = ctx.createStereoPanner(); p.pan.value = sd * (o.spread == null ? .5 : o.spread); p.connect(mix); var fs = [];
      FORM[part][vow[0]].forEach(function (x) { var bp = filt("bandpass", x[0], x[0] / x[2]), g = G(Math.pow(10, x[1] / 20) * 2.6); inp.connect(bp); bp.connect(g); g.connect(p); fs.push([bp, g]); });
      for (var j = 1; j < vow.length; j++) { var tt = t + len * j / vow.length, F = FORM[part][vow[j]];   // morph to the next vowel
        fs.forEach(function (q, m) { q[0].frequency.setTargetAtTime(F[m][0], tt, len / vow.length / 3); q[1].gain.setTargetAtTime(Math.pow(10, F[m][1] / 20) * 2.6, tt, len / vow.length / 3); }); }
      banks.push(inp); });
    for (var i = 0; i < voices; i++) {
      var t0 = t + rnd(0, o.tight ? .015 : .06), ff = f * Math.pow(2, rnd(-8, 8) / 1200), s = ctx.createOscillator(); s.setPeriodicWave(glottal());
      s.frequency.setValueAtTime(ff * .982, t0); s.frequency.exponentialRampToValueAtTime(ff, t0 + .09);
      var vib = osc("sine", rnd(4.9, 5.7), t0), vd = G(0); vd.gain.setValueAtTime(0, t0); vd.gain.linearRampToValueAtTime(ff * .005, t0 + Math.min(.9, len * .5)); vib.connect(vd); vd.connect(s.frequency);
      var dr = osc("sine", rnd(.13, .31), t0), dd = G(ff * .0018); dr.connect(dd); dd.connect(s.frequency);
      var g = G(0), sw = o.swell ? t0 + len * o.swell : t0 + a; s.connect(g); g.connect(banks[i % banks.length]);
      var pg = g.gain; pg.setValueAtTime(0, t0); pg.linearRampToValueAtTime(amp * (o.swell ? .55 : 1), t0 + a);
      if (o.swell) pg.linearRampToValueAtTime(amp, sw); pg.setTargetAtTime(amp * sus, Math.max(sw, t0 + a), .5); pg.setTargetAtTime(0, Math.max(t0 + a, end), r / 4);
      [s, vib, dr].forEach(function (x) { x.start(t0); x.stop(end + r + .3); });
    }
    var br = noise(t, len + r, true), bg = G(0); br.connect(bg); banks.forEach(function (bk) { bg.connect(bk); });   // breath through the same vowels
    bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(amp * voices * .035, t + a); bg.gain.setTargetAtTime(0, end, r / 4);
    if (o.cons) consonant(t - .012, o.cons, amp * voices * .7, mix);
    send(tilt, o.bus, o.dry, o.wet == null ? .7 : o.wet);
  }
  // ---- war drum: a pitched membrane (body with falling pitch, three modes), a skin thud, a little stick, no sub mud
  function drum(t, f, o) { if (STEM.perc) return 0;
    o = o || {}; var a = o.amp || .4, dec = o.dec || .9, out2 = G(1), lp = filt("lowpass", 3500, .5); out2.connect(lp);
    var s = osc("sine", f * 1.9, t), g = G(0); s.frequency.exponentialRampToValueAtTime(f, t + .06); s.frequency.exponentialRampToValueAtTime(f * .92, t + dec); s.connect(g); g.connect(out2); perc(g, t, a, dec, .002);
    [[1.59, .35, .35], [2.14, .22, .22], [2.65, .12, .14]].forEach(function (m) { var x = osc("sine", f * m[0], t), xg = G(0); x.connect(xg); xg.connect(out2); perc(xg, t, a * m[1], dec * m[2], .002); x.start(t); x.stop(t + dec); });
    var nz = noise(t, .25, true), nb = filt("bandpass", f * 3, .8), ng = G(0); nz.connect(nb); nb.connect(ng); ng.connect(out2); perc(ng, t, a * .5, .16, .002);
    var st = noise(t, .02), sh = filt("highpass", 1800), sg = G(0); st.connect(sh); sh.connect(sg); sg.connect(out2); perc(sg, t, a * (o.stick || .08), .012, .0005);
    s.start(t); s.stop(t + dec + .1); send(lp, o.bus, o.dry, o.wet == null ? .45 : o.wet);
  }
  // ---- cathedral bell: hum, prime, minor-third tierce, quint, nominal and upper partials, each with its own decay, beating pairs
  function bell2(t, f, o) { if (STEM.perc) return 0;
    o = o || {}; var a = o.amp || .05, out2 = G(1), lp = filt("lowpass", 6000, .5); out2.connect(lp);
    [[.5, .55, 7], [1, .5, 5], [1.2, .42, 4], [1.5, .22, 3], [2, .38, 2.6], [2.51, .14, 1.6], [3, .13, 1.3], [4, .08, .9]].forEach(function (p) {
      [-.4, .4].forEach(function (bt) { var x = osc("sine", f * p[0] + bt, t), g = G(0); x.connect(g); g.connect(out2); perc(g, t, a * p[1] * .5, p[2] * (o.len || 1), .004); x.start(t); x.stop(t + p[2] * (o.len || 1) + .1); }); });
    var nz = noise(t, .03), nb = filt("bandpass", f * 6, 1.2), ng = G(0); nz.connect(nb); nb.connect(ng); ng.connect(out2); perc(ng, t, a * .6, .02, .001);
    send(lp, o.bus, o.dry, o.wet == null ? .6 : o.wet);
  }
  // ---- bowed low strings: one bow for the whole bar, rosin noise, body resonances, a dig at each note
  function bow(t, notes, step, o) { if (STEM.strings) return 0;
    o = o || {}; var s1 = osc("sawtooth", notes[0], t), s2 = osc("sawtooth", notes[0] * 1.005, t), m = G(.5), lp = filt("lowpass", 900, .9), b1 = filt("peaking", 230, 1.2), b2 = filt("peaking", 480, 1.4), g = G(0), dur = o.dur || step * .85, A = o.amp || .07;
    b1.gain.value = 5; b2.gain.value = 3; s1.connect(m); s2.connect(m); m.connect(lp); lp.connect(b1); b1.connect(b2); b2.connect(g); g.gain.setValueAtTime(0, t);
    var rz = noise(t, notes.length * step + .3, true), rb = filt("bandpass", 2400, .8), rg = G(0); rz.connect(rb); rb.connect(rg); rg.connect(g); rg.gain.value = .12;
    notes.forEach(function (f, i) { var tt = t + i * step, acc = o.acc && o.acc(i), aa = acc ? A : A * .62;
      s1.frequency.setValueAtTime(f, tt); s2.frequency.setValueAtTime(f * 1.005, tt);
      lp.frequency.setValueAtTime(acc ? 2400 : 1700, tt); lp.frequency.exponentialRampToValueAtTime(800, tt + dur * .8);
      g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(aa, tt + .012); g.gain.setTargetAtTime(aa * .5, tt + .03, .05); g.gain.setTargetAtTime(0, tt + dur, .03); });
    var end = t + notes.length * step + .2; s1.start(t); s2.start(t); s1.stop(end); s2.stop(end);
    send(g, o.bus, o.dry, o.wet == null ? .35 : o.wet);
  }

  /* ---- Ashveil, phase 1. D minor, 60 bpm, a 16-bar cycle (64 s). Men's choir on open chords that swell and turn
     from "oo" to "oh" (first half) and "oh" to "ah" (second half), where the tenors sing his four-note motif.
     A low drum heartbeat (lub-dub) every bar. A bell every four bars. Nothing else. ---- */
  var V38 = { Dm: ["D3", "A3", "D4"], Bb: ["Bb2", "F3", "D4"], Eb: ["Eb3", "Bb3", "Eb4"], Gm: ["G2", "D3", "Bb3"], A: ["A2", "E3", "C#4"] };
  var R38 = { Dm: "D2", Bb: "Bb1", Eb: "Eb2", Gm: "G1", A: "A1" };
  var P38_1 = ["Dm", "Bb", "Eb", "Dm", "Dm", "Bb", "Gm", "A"];
  var MOTIF = [[[0, "D4", 2], [2, "Eb4", 2]], [[0, "D4", 4]], [[0, "F4", 2], [2, "Eb4", 1], [3, "D4", 1]], [[0, "D4", 4]],
               [[0, "D4", 2], [2, "Eb4", 2]], [[0, "D4", 4]], [[0, "F4", 2], [2, "E4", 1], [3, "D4", 1]], [[0, "C#4", 4]]];
  TR.ash38_1 = { bpm: 60, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 1, k = b % 16, c = P38_1[Math.floor(k / 2)], root = n(R38[c]);
      if (k % 2 === 0) V38[c].forEach(function (x, i) { choir3(t + i * .04, n(x), 7.6, { bus: B, v: k < 8 ? ["u", "o"] : ["o", "a"], amp: .13, voices: 3, a: 2.2, r: 2.6, swell: .55 }); });
      var big = k % 2 === 0; drum(t, root * 2, { bus: B, amp: big ? 0.294 : 0.21, dec: 1.1 }); drum(t + .36, root * 2, { bus: B, amp: big ? 0.182 : 0.126, dec: .8 });
      if (k % 4 === 0) bell2(t + (k === 0 ? 0 : .02), n("D4"), { bus: B, amp: 0.056 });
      if (k >= 8) MOTIF[k - 8].forEach(function (m) { choir3(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, v: ["o", "a"], amp: .12, voices: 4, a: .35, r: .9, part: "tenor", spread: .3 }); });
    } };

  /* ---- Ashveil, phase 2. 100 bpm. The same three, transformed, plus one bowed ostinato. Men chant in 3+3+2 with the
     drums; the women enter high with the motif; the harmony moves every bar; the bell strikes every second bar. ---- */
  var P38_2 = ["Dm", "Dm", "Bb", "Bb", "Eb", "Eb", "A", "A", "Dm", "Dm", "Gm", "Gm", "Eb", "Eb", "A", "A"];
  var W38 = { Dm: ["A4", "D5"], Bb: ["F4", "D5"], Eb: ["G4", "Eb5"], Gm: ["G4", "D5"], A: ["E4", "C#5"] };
  var SY38 = ["ka", "ro", "te", "mo", "da", "ra", "to", "so"];
  TR.ash38_2 = { bpm: 100, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = .6, len = 2.4, k = b % 16, c = P38_2[k], root = n(R38[c]), V = V38[c];
      // bowed ostinato (eighths), dread neighbour on the tonic
      var pat = c === "Dm" ? [0, 0, 0, 1, 0, 0, 12, -1] : [0, 0, 12, 0, 0, 0, 12, 0];
      bow(t, pat.map(function (s) { return root * 2 * Math.pow(2, s / 12); }), beat / 2, { bus: B, amp: .105, acc: function (i) { return i === 0 || i === 3 || i === 6; } });
      // drums and men together in 3+3+2
      [[0, .23, 1], [1.5, .17, .8], [3, .19, .8], [3.5, .08, .5]].forEach(function (d) { drum(t + d[0] * beat, root * 2, { bus: B, amp: d[1], dec: d[2] }); });
      if (k % 2 === 0) drum(t, root, { bus: B, amp: 0.175, dec: 1.6, stick: .02 });
      [[0, 1.4], [1.5, 1.4], [3, .9]].forEach(function (h, i) { choir3(t + h[0] * beat, n(V[i === 1 ? 1 : 0]), h[1] * beat, { bus: B, v: [SY38[(k * 3 + i) % 8].slice(-1)], cons: SY38[(k * 3 + i) % 8][0], amp: 0.156, voices: 3, a: .03, r: .25, s: .75, tight: true, mono: true, part: partOf(n(V[0])) === "bass" ? "bass" : "tenor" }); });
      // the women: long, high chord tones; from bar 9 the motif, an octave up, doubled in length
      if (k < 8) { if (k % 2 === 0) W38[c].forEach(function (x) { choir3(t, n(x), len * 2 * .96, { bus: B, v: ["a"], amp: 0.104, voices: 3, a: .5, r: 1.2 }); }); }
      else { var mm = MOTIF[k - 8]; mm.forEach(function (m) { choir3(t + m[0] * beat, n(m[1]) * 2, m[2] * beat * .95, { bus: B, v: ["a"], amp: 0.13, voices: 4, a: .12, r: .7, part: "soprano", spread: .35 }); });
        if (k % 2 === 0) choir3(t, n(W38[c][0]), len * 2 * .96, { bus: B, v: ["o"], amp: 0.078, voices: 3, a: .4, r: 1, part: "alto" }); }
      if (k % 2 === 0) bell2(t, n("D4"), { bus: B, amp: 0.06, len: .7 });
    } };

  /* ================= v39: three more score styles, built on horns and choir =================
     A new horn: lip scoop into each note, brightness that grows with loudness (a soft horn is dark, a loud one blares),
     a body resonance, breath at the attack and a little vibrato on long notes. Plus a tam-tam for the big moments. */
  function horn2(t, f, len, o) { if (STEM.brass) return 0;
    o = o || {}; var dyn = o.dyn == null ? .5 : o.dyn, amp = o.amp || .06, a = o.a == null ? .07 : o.a, r = o.r == null ? .4 : o.r, end = t + len;
    var s1 = osc("sawtooth", f, t), s2 = osc("sawtooth", f, t), m = G(.5), lp = filt("lowpass", 300, .9), sh = shaper(1.4 + dyn * 2.4), body = filt("peaking", 470, 1); body.gain.value = 4;
    var top = filt("lowpass", 4200, .5), g = G(0);
    [s1, s2].forEach(function (s, i) { var d = i ? 1.0035 : .9975; s.frequency.setValueAtTime(f * d * .94, t); s.frequency.exponentialRampToValueAtTime(f * d, t + .05); s.connect(m); });
    if (len > .5) { var v = osc("sine", 5.2, t), vg = G(0); vg.gain.setValueAtTime(0, t + .45); vg.gain.linearRampToValueAtTime(f * .0028, t + .9); v.connect(vg); vg.connect(s1.frequency); vg.connect(s2.frequency); v.start(t); v.stop(end + r + .1); }
    var peak = 650 + 2300 * dyn; lp.frequency.setValueAtTime(260, t); lp.frequency.linearRampToValueAtTime(peak, t + a + .02); lp.frequency.setTargetAtTime(peak * .7, t + a + .02, .25); lp.frequency.setTargetAtTime(260, end, r / 3);
    m.connect(lp); lp.connect(sh); sh.connect(body); body.connect(top); top.connect(g);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + a); p.setTargetAtTime(amp * .82, t + a, .2);
    if (o.swell) p.linearRampToValueAtTime(amp * 1.15, t + len * o.swell); p.setTargetAtTime(0, end, r / 4);
    var br = noise(t, .15, true), bb = filt("bandpass", 1300, 1.2), bg = G(0); br.connect(bb); bb.connect(bg); bg.connect(top); perc(bg, t, amp * .25, .09, .01);
    s1.start(t); s2.start(t); s1.stop(end + r + .1); s2.stop(end + r + .1);
    send(g, o.bus, o.dry, o.wet == null ? .55 : o.wet);
  }
  function hornChord(t, notes, len, o) { notes.forEach(function (x, i) { horn2(t + i * .015, n(x), len, Object.assign({}, o, { amp: (o.amp || .05) * (i ? .8 : 1) })); }); }
  function tamtam(t, o) { if (STEM.perc) return 0;
    o = o || {}; var a = o.amp || .08, out2 = G(1); var nz = noise(t, 6.5, true);
    [[180, 9, 1], [337, 10, .8], [611, 12, .6], [1180, 14, .35], [2210, 16, .2]].forEach(function (p) { var bp = filt("bandpass", p[0], p[1]), g = G(p[2]); nz.connect(bp); bp.connect(g); g.connect(out2); });
    var env_ = G(0); out2.connect(env_); var q = env_.gain; q.setValueAtTime(0, t); q.linearRampToValueAtTime(a * .5, t + .01); q.linearRampToValueAtTime(a, t + .45); q.setTargetAtTime(0, t + .5, 1.6);
    var lo = osc("sine", 68, t), lg = G(0); lo.connect(lg); perc(lg, t, a * 1.2, 2.5, .01); lo.start(t); lo.stop(t + 2.6);
    send(env_, o.bus, o.dry, o.wet == null ? .6 : o.wet); send(lg, o.bus, 1, .3);
  }
  function nn(x) { return n(x); }

  /* ======== B · FUNERAL HORNS. C minor. A slow horn chorale with the men humming under it, then the choir takes
     the chords and one horn sings a lament above. Timpani only at the joins. Phase 2: the horns turn to a dotted
     fanfare, the full choir opens out, the sopranos carry the lament, a tam-tam marks each phrase. ======== */
  var FH = { Cm: [["C3", "G3", "C4", "Eb4"], "C2"], Ab: [["Ab2", "Eb3", "C4", "Eb4"], "Ab1"], Fm: [["F2", "C3", "Ab3", "C4"], "F1"], G: [["G2", "D3", "B3", "D4"], "G1"], Eb: [["Eb3", "G3", "Bb3", "Eb4"], "Eb2"] };
  var FH1 = ["Cm", "Ab", "Fm", "G", "Cm", "Eb", "Ab", "G"];
  var LAMENT = [[[0, "G4", 2], [2, "Ab4", 2]], [[0, "G4", 3], [3, "F4", 1]], [[0, "Eb4", 2], [2, "D4", 2]], [[0, "D4", 4]],
                [[0, "G4", 2], [2, "C5", 2]], [[0, "Bb4", 3], [3, "G4", 1]], [[0, "Ab4", 2], [2, "G4", 1], [3, "F4", 1]], [[0, "G4", 4]]];
  TR.fh_1 = { bpm: 54, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 60 / 54, k = b % 16, c = FH1[Math.floor(k / 2) % 8], C = FH[c];
      if (k % 2 === 0) {
        if (k < 8) { hornChord(t, C[0], beat * 7.7, { bus: B, amp: .05, dyn: .35, a: .5, r: 1.4, swell: .5 });
          C[0].slice(0, 2).forEach(function (x) { choir3(t + .1, n(x), beat * 7.6, { bus: B, v: ["u"], amp: .125, voices: 3, a: 1.5, r: 2, cons: "m" }); }); }
        else { C[0].forEach(function (x, i) { choir3(t + i * .03, n(x), beat * 7.6, { bus: B, v: ["o", "a"], amp: .1, voices: 3, a: 1.4, r: 2.2, swell: .5 }); });
          horn2(t, n(C[0][0]) , beat * 7.7, { bus: B, amp: .04, dyn: .25, a: .6, r: 1.4 }); }
        timp(t, n(C[1]) * 2, { bus: B, amp: .14, decay: 2.4 });
      }
      if (k % 8 === 7) for (var r = 0; r < 10; r++) timp(t + beat * 1.5 + r * beat * .25, n(C[1]) * 2, { bus: B, amp: .03 + r * .012, decay: .5 });
      if (k >= 8) LAMENT[k - 8].forEach(function (m) { horn2(t + m[0] * beat, n(m[1]), m[2] * beat * .96, { bus: B, amp: .07, dyn: .55, a: .12, r: .7 }); });
    } };
  var FH2 = ["Cm", "Cm", "Ab", "Ab", "Fm", "Fm", "G", "G", "Cm", "Cm", "Eb", "Eb", "Ab", "Ab", "G", "G"];
  TR.fh_2 = { bpm: 92, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 60 / 92, k = b % 16, c = FH2[k], C = FH[c];
      [[0, .7, .9], [.75, .2, .55], [1, .9, .8], [2, .9, .7], [3, .9, .8]].forEach(function (h) { hornChord(t + h[0] * beat, C[0].slice(2), h[1] * beat, { bus: B, amp: .045, dyn: h[2], a: .03, r: .25 }); });
      horn2(t, n(C[1]) * 2, beat * 3.9, { bus: B, amp: .05, dyn: .6, a: .05, r: .5 });
      if (k % 2 === 0) C[0].forEach(function (x, i) { choir3(t + i * .02, n(x), beat * 7.6, { bus: B, v: ["a"], amp: .1, voices: 3, a: .4, r: 1.2 }); });
      var lm = LAMENT[Math.floor(k / 2) % 8]; if (k % 2 === 0) lm.forEach(function (m) { choir3(t + m[0] * beat * 2, n(m[1]) * 2, m[2] * beat * 2 * .95, { bus: B, v: ["a"], amp: .1, voices: 4, a: .15, r: .8, part: "soprano", spread: .35 }); });
      timp(t, n(C[1]) * 2, { bus: B, amp: .22 }); timp(t + beat * 2, n(C[1]) * 2, { bus: B, amp: .16 });
      if (k % 4 === 0) tamtam(t, { bus: B, amp: .07 });
    } };

  /* ======== C · LITANY. E Phrygian (the darkest of the old church modes). A low drone, a cantor (two tenors) intoning a
     chant line, the full choir answering it, one distant horn call at the end of each phrase, a soft hand drum.
     Phase 2 switches to a limping 7/8 (2+2+3): drum and men chanting the pattern, the horns blaring the chant,
     the sopranos holding a grinding half-step (E against F) above. ======== */
  var CHANT = [[0, "E4", 1], [1, "F4", 1], [2, "G4", 1.5], [3.5, "F4", .5], [4, "E4", 2], [6, "E4", 1], [7, "G4", 1], [8, "A4", 1.5], [9.5, "G4", .5], [10, "F4", 1], [11, "E4", 3]];
  var SYLC = ["ky", "ri", "e", "do", "mi", "ne", "sa", "nc", "tu", "me", "a", "e"];   // invented syllables with a liturgical shape
  function vowelOf(s) { var v = s.replace(/[^aeiou]/g, ""); return v ? v[v.length - 1] : "a"; }
  TR.lit_1 = { bpm: 66, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 60 / 66, k = b % 16, len = beat * 4;
      if (k % 4 === 0) { horn2(t, n("E2"), len * 3.9, { bus: B, amp: .035, dyn: .2, a: 1.5, r: 2 }); horn2(t, n("B2"), len * 3.9, { bus: B, amp: .028, dyn: .2, a: 1.8, r: 2 });
        choir3(t, n("E3"), len * 3.9, { bus: B, v: ["u", "o"], amp: .07, voices: 3, a: 2.5, r: 2.5, part: "bass" }); }
      [0, 2].forEach(function (x, i) { drum(t + x * beat, 165, { bus: B, amp: i ? .2 : .3, dec: .45, stick: .25 }); });
      var who = k % 8 < 4 ? "cantor" : "choir", base = (k % 4) * 4;
      CHANT.forEach(function (m, i) { if (m[0] >= base && m[0] < base + 4) {
        var tt = t + (m[0] - base) * beat, syl = SYLC[i % SYLC.length], v = vowelOf(syl), c = /^[kdtps]/.test(syl) ? syl[0] : null;
        if (who === "cantor") choir3(tt, n(m[1]) / 2 * 2, m[2] * beat * .95, { bus: B, v: [v], cons: c, amp: .1, voices: 2, a: .08, r: .5, part: "tenor", spread: .15, tight: true });
        else { choir3(tt, n(m[1]), m[2] * beat * .95, { bus: B, v: [v], cons: c, amp: .11, voices: 4, a: .08, r: .6, part: "tenor", tight: true }); choir3(tt, n(m[1]) / 2, m[2] * beat * .95, { bus: B, v: [v], amp: .08, voices: 3, a: .08, r: .6, part: "bass", mono: true, tight: true }); }
      } });
      if (k % 8 === 7) { horn2(t + beat * 2, n("E4"), beat * .9, { bus: B, amp: .045, dyn: .5, wet: .9, dry: .5 }); horn2(t + beat * 3, n("B3"), beat * 1.8, { bus: B, amp: .045, dyn: .45, wet: .9, dry: .5 }); }
    } };
  // 7/8: eighth = 0.24 s, bar = 1.68 s; the scheduler's bpm is set so its bar length matches
  TR.lit_2 = { bpm: 60 * 4 / 1.68, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var e = .24, k = b % 16, roots = ["E2", "E2", "F2", "E2", "E2", "E2", "D2", "E2", "C2", "C2", "D2", "E2", "F2", "F2", "D2", "E2"], root = n(roots[k]);
      [[0, .16, .7], [2, .11, .5], [4, .13, .6], [5.5, .06, .3]].forEach(function (d) { drum(t + d[0] * e, root * 2, { bus: B, amp: d[1], dec: d[2] }); });
      drum(t, 165, { bus: B, amp: .06, dec: .3, stick: .3 }); drum(t + 2 * e, 165, { bus: B, amp: .05, dec: .3, stick: .3 }); drum(t + 4 * e, 165, { bus: B, amp: .055, dec: .3, stick: .3 });
      bow(t, [0, 0, 0, 0, 1, 0, 0].map(function (s) { return root * 2 * Math.pow(2, s / 12); }), e, { bus: B, amp: .09, acc: function (i) { return i === 0 || i === 2 || i === 4; } });
      [[0, 1.8], [2, 1.8], [4, 2.8]].forEach(function (h, i) { var syl = SYLC[(k * 3 + i) % SYLC.length]; choir3(t + h[0] * e, root * 2 * (i === 2 ? 1.5 : 1), h[1] * e, { bus: B, v: [vowelOf(syl)], cons: /^[kdtps]/.test(syl) ? syl[0] : null, amp: .155, voices: 3, a: .02, r: .2, s: .75, tight: true, mono: true, part: "tenor" }); });
      if (k % 4 === 0) { choir3(t, n("E5"), 1.68 * 4 * .97, { bus: B, v: ["a"], amp: .085, voices: 3, a: .5, r: 1.2, part: "soprano" }); choir3(t + .3, n("F5"), 1.68 * 4 * .97, { bus: B, v: ["a"], amp: .065, voices: 3, a: .9, r: 1.2, part: "soprano" }); }
      var ph = Math.floor(k / 4) % 4; if (ph === 1 || ph === 3) { var base = (k % 4) * 3.5;   // the chant on horns, squeezed into the 7/8 bars
        CHANT.forEach(function (m) { var x = m[0] * .875; if (x >= base && x < base + 3.5) { var tt = t + (x - base) * 2 * e; horn2(tt, n(m[1]), m[2] * 2 * e * .9, { bus: B, amp: .06, dyn: .85, a: .03, r: .3 }); horn2(tt, n(m[1]) / 2, m[2] * 2 * e * .9, { bus: B, amp: .045, dyn: .7, a: .03, r: .3 }); } }); }
      if (k % 8 === 0) tamtam(t, { bus: B, amp: .04 });
    } };

  /* ======== D · ASHEN MARCH. G minor. A grim processional: a slow march on the drums, the horns in unison on a
     broad tune, the men holding chords; second time round the horns split into thirds and the altos join.
     Phase 2 doubles the pace: drums in a running march, the choir chanting on the beat, the horns in octaves with
     the sopranos, low horns punching the off-beats. ======== */
  var MAR = { Gm: [["G2", "D3", "Bb3"], "G1"], Eb: [["Eb3", "G3", "Bb3"], "Eb2"], Cm: [["C3", "G3", "Eb4"], "C2"], D: [["D3", "A3", "F#4"], "D2"], Bb: [["Bb2", "F3", "D4"], "Bb1"], F: [["F2", "C3", "A3"], "F1"] };
  var MP = ["Gm", "Gm", "Eb", "Eb", "Cm", "Cm", "D", "D", "Gm", "Gm", "Bb", "F", "Eb", "Cm", "D", "D"];
  var MTUNE = [[[0, "G3", 1.5], [1.5, "A3", .5], [2, "Bb3", 2]], [[0, "D4", 3], [3, "C4", 1]], [[0, "Bb3", 1.5], [1.5, "C4", .5], [2, "Eb4", 2]], [[0, "D4", 4]],
               [[0, "C4", 1.5], [1.5, "Bb3", .5], [2, "A3", 2]], [[0, "G3", 2], [2, "Bb3", 2]], [[0, "A3", 1.5], [1.5, "G3", .5], [2, "F#3", 2]], [[0, "G3", 4]]];
  function third(x) { var map = { "G3": "Bb3", "A3": "C4", "Bb3": "D4", "C4": "Eb4", "D4": "F4", "Eb4": "G4", "F#3": "A3" }; return map[x] || x; }
  TR.mar_1 = { bpm: 72, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 60 / 72, k = b % 16, c = MP[k], C = MAR[c], tn = MTUNE[k % 8];
      [[0, .24, 1], [2, .21, .9], [3.5, .1, .5]].forEach(function (d) { drum(t + d[0] * beat, n(C[1]) * 2, { bus: B, amp: d[1], dec: d[2] }); });
      if (k % 2 === 0 || MP[k] !== MP[k - 1]) C[0].forEach(function (x, i) { choir3(t + i * .03, n(x), beat * (MP[k + 1] === c ? 7.6 : 3.8), { bus: B, v: k < 8 ? ["o"] : ["o", "a"], amp: .085, voices: 3, a: .8, r: 1.4 }); });
      tn.forEach(function (m) { horn2(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, amp: .07, dyn: .5, a: .08, r: .5 }); horn2(t + m[0] * beat, n(m[1]) * 2, m[2] * beat * .95, { bus: B, amp: .03, dyn: .35, a: .08, r: .5 });
        if (k >= 8) horn2(t + m[0] * beat, n(third(m[1])), m[2] * beat * .95, { bus: B, amp: .05, dyn: .45, a: .08, r: .5 }); });
      if (k >= 8 && k % 2 === 0) choir3(t, n(C[0][2]) * 2, beat * 7.6, { bus: B, v: ["a"], amp: .06, voices: 3, a: .6, r: 1.2, part: "alto" });
    } };
  TR.mar_2 = { bpm: 108, eq: { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 }, start: function (t0, B) { cathOn(B); },
    bar: function (b, t, B) {
      var beat = 60 / 108, k = b % 16, c = MP[k], C = MAR[c], tn = MTUNE[k % 8], root = n(C[1]);
      [[0, .21, .8], [1, .11, .4], [1.5, .08, .3], [2, .18, .7], [3, .11, .4], [3.5, .1, .3], [3.75, .065, .25]].forEach(function (d) { drum(t + d[0] * beat, root * 2, { bus: B, amp: d[1], dec: d[2] }); });
      if (k % 4 === 0) tamtam(t, { bus: B, amp: .055 });
      [0, 1, 2, 3].forEach(function (x) { var syl = ["ka", "ro", "te", "mo"][x]; choir3(t + x * beat, n(C[0][x % 2 ? 1 : 0]), beat * .8, { bus: B, v: [syl[1]], cons: syl[0], amp: .125, voices: 3, a: .02, r: .2, s: .7, tight: true, mono: true }); });
      [.5, 1.5, 2.5, 3.5].forEach(function (x) { horn2(t + x * beat, root * 2, beat * .35, { bus: B, amp: .045, dyn: .8, a: .02, r: .15 }); });
      tn.forEach(function (m) { horn2(t + m[0] * beat, n(m[1]), m[2] * beat * .95, { bus: B, amp: .07, dyn: .85, a: .04, r: .35 }); horn2(t + m[0] * beat, n(m[1]) * 2, m[2] * beat * .95, { bus: B, amp: .045, dyn: .7, a: .04, r: .35 });
        choir3(t + m[0] * beat, n(m[1]) * 2, m[2] * beat * .92, { bus: B, v: ["a"], amp: .1, voices: 3, a: .06, r: .5, part: "soprano" }); });
      if (k % 2 === 0) C[0].forEach(function (x) { choir3(t, n(x), beat * 7.6, { bus: B, v: ["a"], amp: .07, voices: 3, a: .4, r: 1 }); });
    } };

  /* ================= v40: the Cathedral family =================
     One score, seven bosses. Every variation keeps Cathedral's form exactly: a 16-bar cycle; phase 1 at 60 bpm with
     swelling chords (two bars each), a heartbeat once a bar, a bell every four bars and the boss motif in the second
     half; phase 2 at 100 bpm with 3+3+2 hits locked to the drums, the motif an octave up, the bowed ostinato and a bell
     every two bars. The chords and cadence (i, flat VI, flat II, i ... flat VI, iv, V) and the motif's rhythm never change.
     What changes per boss: the key, the voice that sings the chords and the motif, the heartbeat, and the bell. */

  // ---------- new instruments, all sent into the cathedral ----------
  function trumpet(t, f, len, o) {   // brighter and more forward than the horn; a quicker tongue and a bigger blare when loud
    o = o || {}; var dyn = o.dyn == null ? .5 : o.dyn, amp = o.amp || .05, a = o.a == null ? .035 : o.a, r = o.r == null ? .3 : o.r, end = t + len;
    var s1 = osc("sawtooth", f, t), s2 = osc("sawtooth", f, t), m = G(.5), lp = filt("lowpass", 500, .8), sh = shaper(1.8 + dyn * 3), body = filt("peaking", 1250, 1.1), top = filt("lowpass", 6500, .5), g = G(0);
    body.gain.value = 5;
    [s1, s2].forEach(function (s, i) { var d = i ? 1.004 : .997; s.frequency.setValueAtTime(f * d * .965, t); s.frequency.exponentialRampToValueAtTime(f * d, t + .03); s.connect(m); });
    if (len > .45) { var v = osc("sine", 5.6, t), vg = G(0); vg.gain.setValueAtTime(0, t + .3); vg.gain.linearRampToValueAtTime(f * .003, t + .7); v.connect(vg); vg.connect(s1.frequency); vg.connect(s2.frequency); v.start(t); v.stop(end + r + .1); }
    var peak = 1300 + 4200 * dyn; lp.frequency.setValueAtTime(400, t); lp.frequency.linearRampToValueAtTime(peak, t + a + .015); lp.frequency.setTargetAtTime(peak * .65, t + a + .02, .2); lp.frequency.setTargetAtTime(400, end, r / 3);
    m.connect(lp); lp.connect(sh); sh.connect(body); body.connect(top); top.connect(g);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + a); p.setTargetAtTime(amp * .8, t + a, .15);
    if (o.swell) p.linearRampToValueAtTime(amp * 1.1, t + len * o.swell); p.setTargetAtTime(0, end, r / 4);
    var tg = noise(t, .05), tb = filt("bandpass", 2600, 1.5), tgg = G(0); tg.connect(tb); tb.connect(tgg); tgg.connect(top); perc(tgg, t, amp * .35, .03, .002);
    s1.start(t); s2.start(t); s1.stop(end + r + .1); s2.stop(end + r + .1);
    send(g, o.bus, o.dry, o.wet == null ? .5 : o.wet);
  }
  var ORGW = {};
  function organWave(kind) {   // drawbar-style registrations as one periodic wave
    if (ORGW[kind]) return ORGW[kind]; var N = 24, re = new Float32Array(N), im = new Float32Array(N);
    var reg = kind === "reed" ? { 1: 1, 2: .8, 3: .65, 4: .55, 5: .45, 6: .4, 7: .3, 8: .28, 9: .2, 10: .18 } : kind === "mix" ? { 1: .6, 2: 1, 3: .5, 4: .7, 6: .5, 8: .45, 12: .3, 16: .2 } : { 1: 1, 2: .55, 3: .3, 4: .25, 6: .12, 8: .1 };
    for (var k in reg) im[k] = reg[k]; return (ORGW[kind] = ctx.createPeriodicWave(re, im));
  }
  function organ(t, f, len, o) {   // pipe organ: a registration, wind at the attack, a slight tremulant, no vibrato
    o = o || {}; var amp = o.amp || .05, a = o.a == null ? .07 : o.a, r = o.r == null ? .45 : o.r, end = t + len, g = G(0), lp = filt("lowpass", o.lp || 3800, .5);
    [0, 1].forEach(function (i) { var s = ctx.createOscillator(); s.setPeriodicWave(organWave(o.reg || "flue")); s.frequency.value = f * (i ? 1.0012 : 1); s.connect(lp); s.start(t); s.stop(end + r + .1); });
    if (o.sub) { var sb = osc("sine", f / 2, t), sg = G(.35); sb.connect(sg); sg.connect(lp); sb.start(t); sb.stop(end + r + .1); }
    lp.connect(g); var tr = osc("sine", 5.8, t), tg = G(amp * .06); tr.connect(tg); tg.connect(g.gain); tr.start(t); tr.stop(end + r + .1);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + a); if (o.swell) p.linearRampToValueAtTime(amp * 1.25, t + len * o.swell); p.setTargetAtTime(0, end, r / 4);
    var w = noise(t, .2, true), wb = filt("bandpass", f * 3, 2), wg = G(0); w.connect(wb); wb.connect(wg); wg.connect(g); perc(wg, t, .25, .12, .01);
    send(g, o.bus, o.dry, o.wet == null ? .75 : o.wet);
  }
  function cellos(t, f, len, o) {   // a bowed low-string section: three players, body resonances, late vibrato, rosin
    o = o || {}; var amp = (o.amp || .05) / 1.7, a = o.a == null ? .5 : o.a, r = o.r == null ? .8 : o.r, end = t + len;
    var mix = G(1), lp = filt("lowpass", o.lp || 2200, .6), b1 = filt("peaking", 220, 1.1), b2 = filt("peaking", 580, 1.3), g = G(0); b1.gain.value = 5; b2.gain.value = 3;
    for (var i = 0; i < 3; i++) { var tt = t + rnd(0, .05), ff = f * Math.pow(2, rnd(-7, 7) / 1200), s = osc("sawtooth", ff, tt), v = osc("sine", rnd(5, 5.8), tt), vg = G(0);
      vg.gain.setValueAtTime(0, tt); vg.gain.linearRampToValueAtTime(ff * .005, tt + Math.min(.8, len * .5)); v.connect(vg); vg.connect(s.frequency); s.connect(mix); s.start(tt); v.start(tt); s.stop(end + r + .2); v.stop(end + r + .2); }
    mix.connect(lp); lp.connect(b1); b1.connect(b2); b2.connect(g);
    var rz = noise(t, len + r, true), rb = filt("bandpass", 2600, .8), rg = G(.06); rz.connect(rb); rb.connect(rg); rg.connect(g);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + a); if (o.swell) p.linearRampToValueAtTime(amp * 1.25, t + len * o.swell); p.setTargetAtTime(0, end, r / 4);
    send(g, o.bus, o.dry, o.wet == null ? .55 : o.wet);
  }
  function pizz(t, f, o) {   // plucked low string
    o = o || {}; var s = osc("triangle", f, t), s2 = osc("sawtooth", f, t), m = G(.3), lp = filt("lowpass", 1400, 1), g = G(0); s2.connect(m); m.connect(lp); s.connect(lp); lp.connect(g);
    lp.frequency.setValueAtTime(2400, t); lp.frequency.exponentialRampToValueAtTime(500, t + .25); perc(g, t, o.amp || .08, o.dec || .5, .003); s.start(t); s2.start(t); s.stop(t + (o.dec || .5) + .1); s2.stop(t + (o.dec || .5) + .1);
    send(g, o.bus, o.dry, o.wet == null ? .45 : o.wet);
  }
  function glassH(t, f, len, o) {   // glass harmonica: pure, slow, shimmering
    o = o || {}; var amp = o.amp || .04, end = t + len, g = G(0), s = osc("sine", f, t), s2 = osc("sine", f * 2.003, t), s3 = osc("sine", f * 3.01, t), g2 = G(.25), g3 = G(.08), am = osc("sine", rnd(3.5, 5), t), ag = G(amp * .12);
    s.connect(g); s2.connect(g2); g2.connect(g); s3.connect(g3); g3.connect(g); am.connect(ag); ag.connect(g.gain);
    var p = g.gain; p.setValueAtTime(0, t); p.linearRampToValueAtTime(amp, t + (o.a == null ? .4 : o.a)); if (o.swell) p.linearRampToValueAtTime(amp * 1.2, t + len * o.swell); p.setTargetAtTime(0, end, (o.r || 1.2) / 4);
    [s, s2, s3, am].forEach(function (x) { x.start(t); x.stop(end + (o.r || 1.2) + .2); });
    send(g, o.bus, o.dry, o.wet == null ? .8 : o.wet);
  }
  function chime(t, f, o) {   // tubular bell: free-bar partials
    o = o || {}; var a = o.amp || .05, out2 = G(1);
    [[1, 1, 4], [2.76, .5, 2.6], [5.4, .3, 1.5], [8.93, .15, .8]].forEach(function (p) { var x = osc("sine", f * p[0], t), g = G(0); x.connect(g); g.connect(out2); perc(g, t, a * p[1], p[2] * (o.len || 1), .003); x.start(t); x.stop(t + p[2] * (o.len || 1) + .1); });
    var nz = noise(t, .02), nb = filt("bandpass", f * 4, 2), ng = G(0); nz.connect(nb); nb.connect(ng); ng.connect(out2); perc(ng, t, a * .5, .015, .001);
    send(out2, o.bus, o.dry, o.wet == null ? .6 : o.wet);
  }
  function tick(t, o) {   // a clockwork escapement: tick, then tock
    o = o || {}; var a = o.amp || .2;
    [[0, 3100, 1], [o.gap || .36, 2300, .8]].forEach(function (k) { var tt = t + k[0], nz = noise(tt, .03), bp = filt("bandpass", k[1], 9), g = G(0); nz.connect(bp); bp.connect(g); perc(g, tt, a * k[2], .035, .0008);
      var w = osc("sine", k[1] / 9, tt), wg = G(0); w.connect(wg); perc(wg, tt, a * .5 * k[2], .06, .001); w.start(tt); w.stop(tt + .1); send(g, o.bus, 1, .35); send(wg, o.bus, 1, .2); });
  }
  function gavel(t, o) {   // a judge's gavel on a block: hard wood, short ring
    o = o || {}; var a = o.amp || .3, out2 = G(1), nz = noise(t, .05), bp = filt("bandpass", 1100, 2.2), g = G(0); nz.connect(bp); bp.connect(g); g.connect(out2); perc(g, t, a, .05, .0006);
    [520, 830, 1370].forEach(function (f, i) { var x = osc("sine", f, t), xg = G(0); x.connect(xg); xg.connect(out2); perc(xg, t, a * [.35, .2, .1][i], .12, .001); x.start(t); x.stop(t + .15); });
    var lo = osc("sine", 140, t), lg = G(0); lo.connect(lg); lg.connect(out2); perc(lg, t, a * .5, .14, .002); lo.start(t); lo.stop(t + .2);
    send(out2, o.bus, o.dry, o.wet == null ? .5 : o.wet);
  }
  function anvil(t, f, o) {   // struck steel: bright, ringing partials
    o = o || {}; var a = o.amp || .05, out2 = G(1);
    [[1, 1, 2.2], [2.32, .5, 1.4], [3.9, .3, .9], [5.61, .2, .6]].forEach(function (p) { var x = osc("sine", f * p[0], t), g = G(0); x.connect(g); g.connect(out2); perc(g, t, a * p[1], p[2] * (o.len || 1), .002); x.start(t); x.stop(t + p[2] * (o.len || 1) + .1); });
    var nz = noise(t, .02), nb = filt("highpass", 2500), ng = G(0); nz.connect(nb); nb.connect(ng); ng.connect(out2); perc(ng, t, a * .7, .012, .0005);
    send(out2, o.bus, o.dry, o.wet == null ? .55 : o.wet);
  }

  // ---------- the kits ----------
  function vowelsFor(k) { return k < 8 ? ["u", "o"] : ["o", "a"]; }
  var KITS = {
    ash: { semi: 0, name: "Ashveil",
      pad: function (t, f, len, k, B) { choir3(t, f, len, { bus: B, v: vowelsFor(k), amp: .13, voices: 3, a: 2.2, r: 2.6, swell: .55 }); },
      line: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["o", "a"], amp: .12, voices: 4, a: .35, r: .9, part: "tenor", spread: .3 }); },
      hit: function (t, f, len, i, k, B) { var sy = SY38[(k * 3 + i) % 8]; choir3(t, f, len, { bus: B, v: [sy.slice(-1)], cons: sy[0], amp: .156, voices: 3, a: .03, r: .25, s: .75, tight: true, mono: true, part: partOf(f) === "bass" ? "bass" : "tenor" }); },
      high: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["a"], amp: .13, voices: 4, a: .12, r: .7, part: "soprano", spread: .35 }); },
      wash: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["a"], amp: .104, voices: 3, a: .5, r: 1.2 }); },
      alto: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["o"], amp: .078, voices: 3, a: .4, r: 1, part: "alto" }); },
      beat: function (t, f, amp, dec, B) { drum(t, f, { bus: B, amp: amp, dec: dec }); },
      deep: function (t, f, B) { drum(t, f, { bus: B, amp: .175, dec: 1.6, stick: .02 }); },
      bell: function (t, f, amp, len, B) { bell2(t, f, { bus: B, amp: amp, len: len }); } },
    seer: { semi: -2, name: "The Seer", gl: .49, gl2: .89, gp: 1.55, gp2: 1.48, gb: 1.08, 
      pad: function (t, f, len, k, B) { glassH(t, f * 2, len, { bus: B, amp: .045, a: 1.8, r: 2.6, swell: .55 }); if (f > 140) choir3(t, f * 2, len, { bus: B, v: ["u"], amp: .06, voices: 3, a: 2.2, r: 2.6, part: "alto" }); },
      line: function (t, f, len, B) { glassH(t, f * 2, len, { bus: B, amp: .07, a: .25, r: 1.2 }); choir3(t, f * 2, len, { bus: B, v: ["u"], amp: .05, voices: 3, a: .3, r: .9, part: "soprano" }); },
      hit: function (t, f, len, i, k, B) { var sy = SY38[(k * 3 + i) % 8]; choir3(t, f * 2, len, { bus: B, v: ["i", "e", "u"][i], cons: "s", amp: .11, voices: 3, a: .02, r: .3, s: .6, tight: true, mono: true, part: "alto" }); },
      high: function (t, f, len, B) { glassH(t, f, len, { bus: B, amp: .07, a: .12, r: 1 }); choir3(t, f, len, { bus: B, v: ["u"], amp: .07, voices: 3, a: .12, r: .7, part: "soprano" }); },
      wash: function (t, f, len, B) { glassH(t, f, len, { bus: B, amp: .04, a: .6, r: 1.4 }); },
      alto: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["u"], amp: .06, voices: 3, a: .4, r: 1, part: "alto" }); },
      beat: function (t, f, amp, dec, B) { drum(t, f * 1.5, { bus: B, amp: amp * .8, dec: dec * .7, stick: .1 }); },
      deep: function (t, f, B) { drum(t, f, { bus: B, amp: .14, dec: 1.4, stick: .01 }); },
      bell: function (t, f, amp, len, B) { chime(t, f * 2, { bus: B, amp: amp * .7, len: len * 1.2, wet: .8 }); } },
    tact: { semi: 2, name: "The Tactician", gl: .9, gl2: 1.43, gp: .83, gp2: .85, gb: 1.6, 
      pad: function (t, f, len, k, B) { trumpet(t, f * (f < 160 ? 2 : 1), len, { bus: B, amp: .04, dyn: .25, a: .9, r: 1.4, swell: .55 }); },
      line: function (t, f, len, B) { trumpet(t, f, len, { bus: B, amp: .06, dyn: .55, a: .06, r: .5 }); },
      hit: function (t, f, len, i, k, B) { trumpet(t, f * (f < 160 ? 2 : 1), Math.min(len, .35), { bus: B, amp: .05, dyn: .85, a: .015, r: .15 }); trumpet(t, f * (f < 160 ? 3 : 1.5), Math.min(len, .35), { bus: B, amp: .035, dyn: .8, a: .015, r: .15 }); },
      high: function (t, f, len, B) { trumpet(t, f, len, { bus: B, amp: .06, dyn: .8, a: .04, r: .4 }); },
      wash: function (t, f, len, B) { horn2(t, f / 2, len, { bus: B, amp: .04, dyn: .35, a: .5, r: 1.2 }); },
      alto: function (t, f, len, B) { horn2(t, f, len, { bus: B, amp: .035, dyn: .3, a: .4, r: 1 }); },
      beat: function (t, f, amp, dec, B) { timp(t, f, { bus: B, amp: amp * 1.1, decay: dec * 1.4 }); },
      deep: function (t, f, B) { timp(t, f / 2 * 2, { bus: B, amp: .2, decay: 2 }); },
      bell: function (t, f, amp, len, B) { anvil(t, f * 2, { bus: B, amp: amp * .8, len: len }); } },
    arch: { semi: 3, name: "The Architect", gl: .56, gl2: 1.5, gp: 1.32, gp2: 1.27, gb: .95, 
      pad: function (t, f, len, k, B) { organ(t, f, len, { bus: B, amp: .045, a: 1.2, r: 1.8, swell: .55, reg: "flue", sub: f < 120 }); },
      line: function (t, f, len, B) { organ(t, f, len, { bus: B, amp: .05, a: .05, r: .5, reg: "reed" }); },
      hit: function (t, f, len, i, k, B) { organ(t, f, Math.min(len, .4), { bus: B, amp: .05, a: .02, r: .25, reg: "reed" }); },
      high: function (t, f, len, B) { organ(t, f, len, { bus: B, amp: .045, a: .05, r: .5, reg: "mix" }); },
      wash: function (t, f, len, B) { organ(t, f, len, { bus: B, amp: .035, a: .4, r: 1.2, reg: "flue" }); },
      alto: function (t, f, len, B) { organ(t, f, len, { bus: B, amp: .03, a: .4, r: 1, reg: "flue" }); },
      beat: function (t, f, amp, dec, B) { drum(t, f * .8, { bus: B, amp: amp, dec: dec * .55, stick: .01 }); },
      deep: function (t, f, B) { drum(t, f * .8, { bus: B, amp: .18, dec: 1, stick: 0 }); },
      bell: function (t, f, amp, len, B) { chime(t, f, { bus: B, amp: amp * .9, len: len }); } },
    ward: { semi: 5, name: "The Warden", gl: .47, gl2: 1.48, gp: 4.9, gp2: 1.48, gb: .8, 
      pad: function (t, f, len, k, B) { cellos(t, f, len, { bus: B, amp: .07, a: 1.5, r: 2, swell: .55 }); },
      line: function (t, f, len, B) { cellos(t, f, len, { bus: B, amp: .08, a: .15, r: .6, lp: 3000 }); },
      hit: function (t, f, len, i, k, B) { pizz(t, f, { bus: B, amp: .12, dec: .6 }); pizz(t + .01, f * 2, { bus: B, amp: .06, dec: .4 }); },
      high: function (t, f, len, B) { cellos(t, f, len, { bus: B, amp: .065, a: .12, r: .5, lp: 4200 }); },
      wash: function (t, f, len, B) { cellos(t, f / 2, len, { bus: B, amp: .05, a: .6, r: 1.2 }); },
      alto: function (t, f, len, B) { cellos(t, f, len, { bus: B, amp: .04, a: .5, r: 1, lp: 3200 }); },
      beat: function (t, f, amp, dec, B) { tick(t, { bus: B, amp: amp * .55 }); },
      deep: function (t, f, B) { drum(t, f, { bus: B, amp: .12, dec: 1, stick: .2 }); },
      bell: function (t, f, amp, len, B) { chime(t, f, { bus: B, amp: amp, len: len * .9 }); chime(t + .9, f * 4 / 3, { bus: B, amp: amp * .7, len: len * .8 }); } },
    ferry: { semi: -4, name: "The Ferryman", gl: .74, gl2: 1.17, gp: .78, gp2: .88, gb: 1.3, 
      pad: function (t, f, len, k, B) { horn2(t, f * (f < 130 ? 2 : 1), len, { bus: B, amp: .05, dyn: .22, a: 1.4, r: 2, swell: .55 }); },
      line: function (t, f, len, B) { horn2(t, f, len, { bus: B, amp: .065, dyn: .45, a: .12, r: .7 }); },
      hit: function (t, f, len, i, k, B) { horn2(t, f * (f < 130 ? 2 : 1), Math.min(len, .45), { bus: B, amp: .055, dyn: .7, a: .03, r: .2 }); },
      high: function (t, f, len, B) { horn2(t, f, len, { bus: B, amp: .065, dyn: .75, a: .06, r: .5 }); },
      wash: function (t, f, len, B) { horn2(t, f / 2, len, { bus: B, amp: .04, dyn: .25, a: .6, r: 1.2 }); },
      alto: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["u"], amp: .06, voices: 3, a: .5, r: 1, part: "tenor", cons: "m" }); },
      beat: function (t, f, amp, dec, B) { drum(t, f * .75, { bus: B, amp: amp * 1.1, dec: dec * 1.3, stick: 0 }); },
      deep: function (t, f, B) { drum(t, f * .75, { bus: B, amp: .17, dec: 1.8, stick: 0 }); },
      bell: function (t, f, amp, len, B) { bell2(t, f * 1.5, { bus: B, amp: amp * .8, len: len * .55, wet: .8 }); } },
    oath: { semi: 1, name: "The Oathbreaker", gl: .71, gl2: 1.57, gp: 1, gp2: 1, gb: .85, 
      pad: function (t, f, len, k, B) { choir3(t, f, len, { bus: B, v: vowelsFor(k), amp: .11, voices: 3, a: 2.2, r: 2.6, swell: .55 }); organ(t, f, len, { bus: B, amp: .022, a: 1.5, r: 2, swell: .55, reg: "flue" }); },
      line: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["o", "a"], amp: .1, voices: 4, a: .3, r: .9, part: "tenor" }); trumpet(t, f, len, { bus: B, amp: .035, dyn: .45, a: .06, r: .5 }); },
      hit: function (t, f, len, i, k, B) { var sy = SY38[(k * 3 + i) % 8]; choir3(t, f, len, { bus: B, v: [sy.slice(-1)], cons: sy[0], amp: .13, voices: 3, a: .03, r: .25, s: .75, tight: true, mono: true, part: partOf(f) === "bass" ? "bass" : "tenor" }); trumpet(t, f * (f < 160 ? 2 : 1), Math.min(len, .3), { bus: B, amp: .03, dyn: .8, a: .015, r: .15 }); },
      high: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["a"], amp: .11, voices: 4, a: .12, r: .7, part: "soprano" }); trumpet(t, f, len, { bus: B, amp: .035, dyn: .75, a: .05, r: .4 }); },
      wash: function (t, f, len, B) { choir3(t, f, len, { bus: B, v: ["a"], amp: .09, voices: 3, a: .5, r: 1.2 }); },
      alto: function (t, f, len, B) { organ(t, f, len, { bus: B, amp: .03, a: .4, r: 1, reg: "flue" }); },
      beat: function (t, f, amp, dec, B) { drum(t, f, { bus: B, amp: amp, dec: dec }); gavel(t, { bus: B, amp: amp * .55 }); },
      deep: function (t, f, B) { drum(t, f, { bus: B, amp: .175, dec: 1.6, stick: .02 }); },
      bell: function (t, f, amp, len, B) { bell2(t, f / 2, { bus: B, amp: amp * 1.1, len: len * 1.3 }); } }
  };

  // ---------- the generator: Cathedral's form, played by any kit ----------
  var CF = { lead: 1, perc: 1, bell: 1, strings: 1 };
  function cathedral(id, kit) {
    var K = Math.pow(2, kit.semi / 12), N = function (x) { return n(x) * K; };
    var eq = { hp: 35, f: 1500, q: .8, cut: -2, shelf: 4000, shelfCut: -3 };
    TR[id + "_1"] = { bpm: 60, eq: eq, start: function (t0, B) { cathOn(B); }, bar: function (b, t, B) {
      var k = b % 16, c = P38_1[Math.floor(k / 2)], root = N(R38[c]), gl = kit.gl || 1, gp = kit.gp || 1, gb = kit.gb || 1;
      if (k % 2 === 0 && !STEM.lead) V38[c].forEach(function (x, i) { kit.pad(t + i * .04, N(x), 7.6, k, gainBus(B, gl)); });
      var big = k % 2 === 0; if (!STEM.beat) { kit.beat(t, root * 2, (big ? .294 : .21), 1.1, gainBus(B, gp)); if (kit.beat.length && kit !== KITS.ward) kit.beat(t + .36, root * 2, (big ? .182 : .126), .8, gainBus(B, gp)); }
      if (k % 4 === 0 && !STEM.bellx) kit.bell(t + (k === 0 ? 0 : .02), N("D4"), .056, 1, gainBus(B, gb));
      if (k >= 8 && !STEM.lead) MOTIF[k - 8].forEach(function (m) { kit.line(t + m[0], N(m[1]), m[2] * .95, gainBus(B, gl)); });
    } };
    TR[id + "_2"] = { bpm: 100, eq: eq, start: function (t0, B) { cathOn(B); }, bar: function (b, t, B) {
      var beat = .6, len = 2.4, k = b % 16, c = P38_2[k], root = N(R38[c]), V = V38[c], gl = kit.gl2 || kit.gl || 1, gp = kit.gp2 || kit.gp || 1, gb = kit.gb || 1, gs = kit.gs || 1;
      var pat = c === "Dm" ? [0, 0, 0, 1, 0, 0, 12, -1] : [0, 0, 12, 0, 0, 0, 12, 0];
      if (!STEM.str) bow(t, pat.map(function (s) { return root * 2 * Math.pow(2, s / 12); }), beat / 2, { bus: gainBus(B, gs), amp: .105, acc: function (i) { return i === 0 || i === 3 || i === 6; } });
      if (!STEM.beat) { [[0, .23, 1], [1.5, .17, .8], [3, .19, .8], [3.5, .08, .5]].forEach(function (d) { kit.beat(t + d[0] * beat, root * 2, d[1], d[2], gainBus(B, gp)); });
        if (k % 2 === 0) kit.deep(t, root, gainBus(B, gp)); }
      if (!STEM.lead) {
        [[0, 1.4], [1.5, 1.4], [3, .9]].forEach(function (h, i) { kit.hit(t + h[0] * beat, N(V[i === 1 ? 1 : 0]), h[1] * beat, i, k, gainBus(B, gl)); });
        if (k < 8) { if (k % 2 === 0) W38[c].forEach(function (x) { kit.wash(t, N(x), len * 2 * .96, gainBus(B, gl)); }); }
        else { MOTIF[k - 8].forEach(function (m) { kit.high(t + m[0] * beat, N(m[1]) * 2, m[2] * beat * .95, gainBus(B, gl)); });
          if (k % 2 === 0) kit.alto(t, N(W38[c][0]), len * 2 * .96, gainBus(B, gl)); }
      }
      if (k % 2 === 0 && !STEM.bellx) kit.bell(t, N("D4"), .06, .7, gainBus(B, gb));
    } };
  }
  var GB = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function gainBus(B, g) {   // a per-layer trim, cached per track bus; the cathedral send follows the trim because it is taken after it
    if (g === 1) return B; var m = GB && GB.get(B); if (!m) { m = {}; if (GB) GB.set(B, m); } if (m[g]) return m[g];
    var x = G(g); x.connect(B); x._music = true; x._k = g; m[g] = x; return x;
  }
  for (var kk in KITS) cathedral("cat_" + kk, KITS[kk]);

  function music(name, fade) {
    if (!init()) return;
    if (cur === name) return;
    stopMusic(fade == null ? 1.2 : fade);
    if (!name || !TR[name]) return;
    cur = name; var tr = TR[name], B = trackBus(tr.eq), t0 = now() + .1; if (tr.clean && tr.clean()) B._clean = true; if (tr.start) tr.start(t0, B);
    B.gain.setValueAtTime(0, t0); B.gain.linearRampToValueAtTime(1, t0 + (fade == null ? 1.5 : fade + .01));
    curBus = B; barN = 0; nextBar = t0;
    var barLen = 60 / tr.bpm * 4;
    sched = setInterval(function () {
      while (nextBar < now() + .6) { OUTK = tr.gain || 1; try { tr.bar(barN, nextBar, B); } catch (e) { console.warn(e); } OUTK = 1; barN++; nextBar += barLen; }
    }, 120);
  }
  var TRIM = {};
  function musicHold(v, tc) { if (!curBus) return; var t = now(), p = curBus.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.setTargetAtTime(v, t, tc || .35); }
  function stopMusic(fade) {
    if (sched) { clearInterval(sched); sched = null; }
    if (curBus) { var b = curBus, t = now(); b.gain.cancelScheduledValues(t); b.gain.setValueAtTime(b.gain.value, t); b.gain.linearRampToValueAtTime(0, t + (fade || .6)); setTimeout(function () { try { b.disconnect(); } catch (e) {} }, (fade || .6) * 1000 + 6000); }
    curBus = null; cur = null;
  }
  function duck(amount, sec) {   // dip the music under a big moment
    if (!curBus) return; var t = now(), p = curBus.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(amount, t + .15); p.linearRampToValueAtTime(1, t + sec);
  }
  function setVol(kind, v) {
    vol[kind] = v; try { localStorage.setItem("ccmpQuestAudio", JSON.stringify(vol)); } catch (e) {}
    if (!ctx) return;
    if (kind === "music") musicBus.gain.setTargetAtTime(v * .8, now(), .05);
    if (kind === "sfx") sfxBus.gain.setTargetAtTime(v, now(), .05);
    if (kind === "mute") master.gain.setTargetAtTime(v ? 0 : 1, now(), .05);
  }
  return { hearth: function (o) { if (o) for (var k in o) HO[k] = !!o[k]; return HO; }, hearthCalm: function (v) { HS.calm = !!v; }, hearthResolve: function () { HS.resolve = true; }, hearthAge: function (sec) { HS.ageOffset = sec; }, setDuck: function (v) { duckOn = !!v; }, analyser: function () { return init.an; }, uiSet: function (w) { return uiSet(w); }, themes: THEMES, keys: function (v) { QS.keys = !!v; }, audible: function (k) { return !!S[k] && !S[k]._silent; }, played: function () { return play.count || 0; }, trim: function (o) { for (var k in o) TRIM[k] = o[k]; return TRIM; }, musicHold: musicHold, _bench: function (k, t) { var B = musicBus; if (k === 'choir') choir2(t, 220, 1.5, { bus: B }); else if (k === 'choirm') choir2(t, 220, .4, { bus: B, mono: true, voices: 3, cons: 'k' }); else if (k === 'stac') stac(t, 147, { bus: B }); else if (k === 'brass') brass(t, 294, 1, { bus: B }); else if (k === 'taiko') taiko(t, { bus: B }); else if (k === 'oldchoir') choir(t, 220, 1.5, { bus: B }); else if (k === 'strings') strings(t, 147, 2, { bus: B }); else if (k === 'timp') timp(t, 147, { bus: B }); }, _stem: function (o) { STEM = o || {}; }, init: init, play: play, music: music, stopMusic: stopMusic, duck: duck, setVol: setVol, vol: vol, list: S, tracks: TR, current: function () { return cur; } };
})();
