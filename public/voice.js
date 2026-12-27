// Talking through this computer: the browser listens and speaks. No phone needed.
// The browser may send the microphone sound to its maker (for example Google) to
// turn it into text, so use practice names only.
const Voice = (() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = Boolean(Recognition && window.speechSynthesis);
  let on = false, job = 0, ears = null, spoken = '', reached = 0, quiet = 0, hooks = {}, timer = null;
  const readable = (text) => text.replace(/₹\s?([\d,]*\d)/g, `$1 ${hooks.lang().rupees}`);
  if (supported) speechSynthesis.getVoices(); // browsers load the list on first asking

  function hush() {
    job += 1; clearTimeout(timer);
    if (ears) { const e = ears; ears = null; e.abort(); }
    if (supported) speechSynthesis.cancel();
  }

  function listen() {
    hush();
    if (!on) return;
    const mine = job;
    const e = ears = new Recognition();
    e.lang = hooks.lang().tag; e.interimResults = true; e.continuous = false;
    let heard = '';
    e.onresult = (event) => {
      if (mine !== job) return;
      const all = [...event.results];
      hooks.interim(all.map((r) => r[0].transcript).join(' '));
      heard = all.filter((r) => r.isFinal).map((r) => r[0].transcript).join(' ').trim();
    };
    e.onerror = (event) => {
      if (mine !== job || ['no-speech', 'aborted'].includes(event.error)) return;
      const why = { 'not-allowed': 'The microphone is blocked. Allow it in the browser, or type instead.', 'audio-capture': 'No microphone was found. You can type instead.' }[event.error]
        ?? 'Voice is not working in this browser. Try Chrome, or type instead.';
      stop(); hooks.failed(why);
    };
    e.onend = () => {
      if (mine !== job || !on) return;
      ears = null;
      if (heard) { quiet = 0; hooks.state('thinking'); hooks.said(heard); return; }
      quiet += 1;
      if (quiet < 3) listen(); else hooks.state('paused');
    };
    hooks.state('listening'); hooks.interim('');
    try { e.start(); } catch { hooks.state('paused'); }
  }

  function speak(text, then = listen) {
    hush();
    if (!on) return;
    const mine = job;
    spoken = readable(text); reached = 0;
    const { tag, code } = hooks.lang();
    const voices = speechSynthesis.getVoices();
    // Natural voices sound best. Marathi shares its script with Hindi, so a Hindi voice can read it.
    const best = (start) => {
      const fits = voices.filter((v) => v.lang.replace('_', '-').startsWith(start));
      return fits.find((v) => v.name?.includes('Natural')) ?? fits[0];
    };
    const voice = best(tag) ?? best(code) ?? (code === 'mr' ? best('hi') : undefined);
    if (voices.length && !voice) { // better silent than read out by the wrong voice
      hooks.novoice(); hooks.state('silent'); hooks.interim('');
      timer = setTimeout(() => { if (mine === job) then(); }, Math.min(9000, 2000 + spoken.length * 50));
      return;
    }
    const u = new SpeechSynthesisUtterance(spoken);
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? tag;
    u.onboundary = (event) => { reached = event.charIndex; };
    const next = () => { if (mine === job) { clearTimeout(timer); then(); } };
    u.onend = next; u.onerror = next;
    // Some browsers forget to say they finished. The first sentence can also be slow to start.
    timer = setTimeout(next, spoken.length * 110 + 15000);
    u.onstart = () => { if (mine === job) { clearTimeout(timer); timer = setTimeout(next, spoken.length * 130 + 5000); } };
    hooks.state('speaking'); hooks.interim('');
    speechSynthesis.speak(u);
  }

  function stop() { on = false; hush(); }
  return {
    supported, speak, listen, stop,
    start(h) { hooks = h; on = true; quiet = 0; },
    resume() { quiet = 0; listen(); },
    // Stops the agent mid-sentence and returns the part that was really heard.
    cut() { const heard = spoken.slice(0, reached).trim(); listen(); return heard; },
    get on() { return on; },
  };
})();
