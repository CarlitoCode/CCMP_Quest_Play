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
    sfxBus = ctx.createGain(); sfxBus.gain.value = vol.sfx; sfxBus.connect(master);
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
  function out(node, bus, wet, pan) {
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
  function strings(t, f, len, o) {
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
  function stac(t, f, o) {   // short bowed note for ostinatos
    o = o || {}; var s = osc("sawtooth", f, t), s2 = osc("sawtooth", f * 1.004, t), lp = filt("lowpass", o.lp || 1400, 1.2), g = G(0);
    s.connect(lp); s2.connect(lp); lp.connect(g);
    lp.frequency.setValueAtTime((o.lp || 1400) * 1.8, t); lp.frequency.exponentialRampToValueAtTime(o.lp || 1400, t + .08);
    var end = perc(g, t, o.amp || .09, o.dur || .22, .006);
    s.start(t); s2.start(t); s.stop(end); s2.stop(end);
    out(g, o.bus || musicBus, o.wet == null ? .3 : o.wet, o.pan || 0);
  }
  function brass(t, f, len, o) {
    o = o || {}; var mix = G(0), lp = filt("lowpass", 300, 1.5), sh = shaper(1.6);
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
  function timp(t, f, o) {
    o = o || {}; var s = osc("sine", f * 1.5, t), s2 = osc("triangle", f * 2.01, t), g = G(0), g2 = G(0);
    s.frequency.exponentialRampToValueAtTime(f, t + .06);
    s.connect(g); s2.connect(g2); perc(g, t, o.amp || .5, o.decay || 1.6); perc(g2, t, (o.amp || .5) * .25, .5);
    var nz = noise(t, .2), bp = filt("bandpass", f * 4, 1), ng = G(0); nz.connect(bp); bp.connect(ng); perc(ng, t, (o.amp || .5) * .5, .12);
    var lp = filt("lowpass", 1800); g.connect(lp); g2.connect(lp); ng.connect(lp);
    s.start(t); s2.start(t); s.stop(t + 2); s2.stop(t + 2);
    out(lp, o.bus || musicBus, o.wet == null ? .5 : o.wet, o.pan || 0);
  }
  function boom(t, o) {   // taiko / impact
    o = o || {}; var f = o.f || 60, s = osc("sine", f * 2.2, t), g = G(0);
    s.frequency.exponentialRampToValueAtTime(f, t + .05); s.frequency.exponentialRampToValueAtTime(f * .7, t + (o.decay || .9));
    s.connect(g); perc(g, t, o.amp || .8, o.decay || .9, .002);
    var nz = noise(t, .15), lp = filt("lowpass", o.click || 900), ng = G(0); nz.connect(lp); lp.connect(ng); perc(ng, t, (o.amp || .8) * .45, .08);
    var sh = shaper(o.drive || 1.4); g.connect(sh); ng.connect(sh);
    s.start(t); s.stop(t + (o.decay || .9) + .1);
    out(sh, o.bus || sfxBus, o.wet == null ? .45 : o.wet, o.pan || 0);
  }
  function bell(t, f, o) {   // church bell: additive partials, slightly out of tune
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
    try { S[name](now() + .02 + delay); } catch (e) { if (window.console) console.warn("sound", name, e); }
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

  /* ================= Ambience v34: the archive around you =================
     Steady textures only. Reading and memory are disrupted by sounds that change from moment to moment (a voice, a
     clock, a bird, a single loud pop), not by sounds that hold steady. So every bed here is dense and even: rain on the
     window, a low fire, the air of a stone room. No voices, no ticking, no melodies, no events you could count.
     Shaped like the music: rolled off below 40 Hz and above 3 kHz, 6 dB dip at 1.5 kHz so Wren and the interface stay clear,
     and about 12 dB under the music. Its own volume, its own off switch. It never ducks and never reacts. */
  var AMB = { bus: null, name: null, nodes: [], sched: null, nextT: 0, embers: 0 };
  if (vol.amb == null) vol.amb = .6;
  var LONGBUF = {};
  function longNoise(kind, sec) {   // 9 to 12 s of brown or pink noise, so loops never repeat audibly
    var key = kind + sec; if (LONGBUF[key]) return LONGBUF[key];
    var len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0), last = 0, b0 = 0, b1 = 0, b2 = 0, i;
    for (i = 0; i < len; i++) { var w = Math.random() * 2 - 1;
      if (kind === "brown") { last = (last + .02 * w) / 1.02; d[i] = last * 3.5; }
      else { b0 = .997 * b0 + w * .029591; b1 = .985 * b1 + w * .032534; b2 = .95 * b2 + w * .048056; d[i] = (b0 + b1 + b2 + w * .05) * 2.4; } }
    var f = Math.floor(ctx.sampleRate * .05); for (i = 0; i < f; i++) { var k = i / f; d[i] = d[i] * k + d[len - f + i] * (1 - k); }   // soft seam
    return (LONGBUF[key] = b);
  }
  function ambBus() {
    if (AMB.bus) return AMB.bus;
    var g = G(vol.amb), hp = filt("highpass", 40, .7), pk = filt("peaking", 1500, .8), hs = filt("highshelf", 3000); pk.gain.value = -6; hs.gain.value = -9;
    g.connect(hp); hp.connect(pk); pk.connect(hs); hs.connect(master); AMB.bus = g; return g;
  }
  function bed(kind, sec, type, f, q, amp, pan, rate, lfo) {   // one looping noise layer, optionally breathing with slow LFOs
    var s = ctx.createBufferSource(); s.buffer = longNoise(kind, sec); s.loop = true; s.playbackRate.value = rate || 1;
    var fl = filt(type, f, q), g = G(amp), p = ctx.createStereoPanner(); p.pan.value = pan || 0;
    s.connect(fl); fl.connect(g); g.connect(p); p.connect(AMB.out); s.start(now(), Math.random() * sec);
    AMB.nodes.push(s);
    (lfo || []).forEach(function (L) { var o = osc("sine", L[0], now()), og = G(amp * L[1]); o.connect(og); og.connect(g.gain); o.start(now()); AMB.nodes.push(o); });
    return g;
  }
  function ember(t) {   // one dull, soft ember tick: band-passed low, never bright
    var src = noise(t, .03, true), bp = filt("bandpass", rnd(450, 1300), 1.4), lp = filt("lowpass", 1500, .5), g = G(0), p = ctx.createStereoPanner();
    p.pan.value = rnd(-.35, .35); src.connect(bp); bp.connect(lp); lp.connect(g); g.connect(p); p.connect(AMB.out);
    var a = Math.random() < .08 ? rnd(.05, .08) : rnd(.008, .03);
    perc(g, t, a * AMB.embers, rnd(.006, .018), .0015);
  }
  function schedEmbers(from, to) { if (!AMB.embers) return; var t = from; while (true) { t += -Math.log(1 - Math.random()) / 7; if (t >= to) break; ember(t); } }
  var AMBS = {
    rain: function () {
      bed("brown", 11, "lowpass", 500, .5, .07, -.6, 1, [[.071, .18], [.023, .12]]);
      bed("brown", 9.7, "lowpass", 500, .5, .07, .6, .97, [[.083, .18]]);
      bed("pink", 10.7, "bandpass", 900, .7, .07, -.3, 1, [[.05, .2]]);
      bed("pink", 10.3, "bandpass", 1800, .7, .085, -.5, 1, [[.06, .25], [.019, .15]]);
      bed("pink", 12, "bandpass", 2000, .7, .085, .5, .985, [[.077, .25]]);
    },
    hearth: function () {
      bed("brown", 10.6, "lowpass", 300, .6, .14, -.2, 1, [[.13, .2], [.31, .1]]);
      bed("brown", 11.4, "lowpass", 300, .6, .14, .2, .98, [[.17, .2]]);
      bed("pink", 9.2, "bandpass", 650, .7, .05, 0, 1, [[.21, .3]]);
      AMB.embers = 1;
    },
    archive: function () {
      bed("brown", 11, "lowpass", 220, .6, .1, -.4, 1, [[.05, .1]]);
      bed("brown", 10.1, "lowpass", 220, .6, .1, .4, .99);
      bed("pink", 12, "lowpass", 1000, .5, .045, -.3, 1, [[.031, .3]]);
      bed("pink", 9.4, "lowpass", 1000, .5, .045, .3, .97, [[.043, .3]]);
    }
  };
  AMBS.rainhearth = function () { AMBS.rain(); AMBS.hearth(); };
  var AMBLVL = { rain: .29, hearth: .3, archive: .2, rainhearth: .2 };
  function ambience(name, fade) {
    if (!init()) return;
    fade = fade == null ? 2 : fade;
    if (AMB.out) { var old = AMB.out, oldN = AMB.nodes, t = now(); old.gain.cancelScheduledValues(t); old.gain.setValueAtTime(old.gain.value, t); old.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(function () { oldN.forEach(function (x) { try { x.stop(); } catch (e) {} }); try { old.disconnect(); } catch (e) {} }, fade * 1000 + 200); }
    if (AMB.sched) { clearInterval(AMB.sched); AMB.sched = null; }
    AMB.out = null; AMB.nodes = []; AMB.embers = 0; AMB.name = name || null;
    if (!name || !AMBS[name]) return;
    var lvl = AMBLVL[name] || 1;
    AMB.out = G(0); AMB.out.connect(ambBus()); AMBS[name]();
    AMB.out.gain.setValueAtTime(0, now()); AMB.out.gain.linearRampToValueAtTime(lvl, now() + fade + .01);
    AMB.nextT = now();
    if (AMB.embers) AMB.sched = setInterval(function () { var to = now() + .5; if (AMB.nextT < to) { schedEmbers(Math.max(AMB.nextT, now()), to); AMB.nextT = to; } }, 150);
  }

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
      while (nextBar < now() + .6) { try { tr.bar(barN, nextBar, B); } catch (e) { console.warn(e); } barN++; nextBar += barLen; }
    }, 120);
  }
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
    if (kind === "amb" && AMB.bus) AMB.bus.gain.setTargetAtTime(v, now(), .05);
  }
  return { hearth: function (o) { if (o) for (var k in o) HO[k] = !!o[k]; return HO; }, hearthCalm: function (v) { HS.calm = !!v; }, hearthResolve: function () { HS.resolve = true; }, hearthAge: function (sec) { HS.ageOffset = sec; }, setDuck: function (v) { duckOn = !!v; }, analyser: function () { return init.an; }, uiSet: function (w) { return uiSet(w); }, themes: THEMES, keys: function (v) { QS.keys = !!v; }, audible: function (k) { return !!S[k] && !S[k]._silent; }, played: function () { return play.count || 0; }, ambience: ambience, ambienceName: function () { return AMB.name; }, _ambPre: function (s) { schedEmbers(now(), now() + s); }, init: init, play: play, music: music, stopMusic: stopMusic, duck: duck, setVol: setVol, vol: vol, list: S, tracks: TR, current: function () { return cur; } };
})();
