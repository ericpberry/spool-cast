// Live Threads' Cast receiver (D-107, D-112, D-159), on the family's TV page kit (kit/kit.js: the Cast start, the
// last-sender ask, the finish hold, the keys, touch, the stage, the heartbeat and phone lost, the 5-minute rest).
// Plays each post's audio from the phone and draws the thread the way the app would. The phone sends messages on the
// app's channel (shapes in core/cast/TvMessages.kt):
//   post     the post that's starting: text, sentence timings (with each sentence's words [{start, end, from, to}]),
//            headline, note, up next, behind live, the thread glossary, photos/link/quote, text scale, the speed, the
//            "Underline the spoken word" switch, and whether it opens with the catch-up summary
//   status   new posts arrived: total and behind live (and the speed, when it changed)
//   caughtUp at the live edge, waiting for the next post: where things stand, the latest post, another live thread
//   end      a finished thread, with the listener's live threads to play next
// and the kit's envelope: hello {v, tvName}, ping and pong both ways. The page asks the phone for "post", "next",
// "previous", "toggle", "play" (a thread from the end page) and "ended". ES2017 only (old Cast firmware).
(() => {
  const NAMESPACE = "urn:x-cast:app.spool";
  const params = new URLSearchParams(location.search);
  const PREVIEW = params.get("preview");
  // Preview only: &at=SECONDS holds the clock at one moment (the TV scroll test, the renders).
  const AT = PREVIEW && params.get("at") != null ? Number(params.get("at")) : null;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  let kit = null;
  /** Seconds into the playing post; in preview, a clock that loops. */
  const now = () => (kit && kit.player ? kit.time() : AT != null ? AT : ((Date.now() / 1000) % 12));

  let post = null;     // the last post message
  let points = [];     // [{ el, start, end }] for the catch-up summary
  let firstSourced = 0;
  let screen = "idle";
  let embeds = [];     // [{ el, start, end }]: the card or photo a sentence reads from (D-134)
  let alsoCards = [];  // the live thread the caught-up screen offers (D-134)
  const isTouch = () => document.body.classList.contains("touch");
  // The kit's pages (FAM-236 to FAM-238, LT-324): the words being read, the end with what is on now, the waiting page.
  const read = VediKit.reader("text", { all: true });
  const end = VediKit.endPage("endBox", { onPlay: (t) => showVoicing(t), onBack: () => { starting = null; showEnd(); } });
  VediKit.waitingPage("idle", { app: "Live Threads" });
  /** The phone's reduced-motion setting (D-132): the page keeps still too. */
  const still = (m) => { if (m && m.reducedMotion != null) document.body.classList.toggle("still", !!m.reducedMotion); };

  function show(name) {
    screen = name;
    for (const id of ["idle", "post", "caught", "end", "starting"]) $(id).hidden = id !== name;
  }

  function ask(type, extra) { return kit ? kit.ask(type, extra) : console.log("ask", type, extra); }

  // ---- post ------------------------------------------------------------------------------

  function renderPost(m) {
    const playing = kit && kit.playingId();
    if (playing && m.id && m.id !== playing) return; // a late message for a post that's no longer playing (D-113)
    starting = null;
    end.arrived();
    post = m;
    still(m);
    document.documentElement.style.setProperty("--scale", m.scale || 1);
    $("headline").textContent = m.headline || "";
    meta(m.index, m.total);
    $("live").hidden = !m.live;
    if (kit) kit.setSpeed(m.speed);

    // The text: as many of its sentences as there is room for, the spoken one large (the kit's reader).
    const sourced = (m.sentences || []).filter((s) => s.from != null && s.to != null);
    read.set(m.text || "", m.sentences || []);
    read.wordMode(m.underline !== false); // the phone's switch "Underline the spoken word" (on unless it says off)

    // The catch-up summary: the spoken sentences before the post's own.
    firstSourced = sourced.length ? Math.min.apply(null, sourced.map((s) => s.start)) : Infinity;
    points = [];
    const list = $("points");
    list.replaceChildren();
    if (m.summary) {
      for (const s of (m.sentences || []).filter((s) => s.from == null && s.say && s.start < firstSourced)) {
        const li = el("li", null, s.say);
        list.append(li);
        points.push({ el: li, start: s.start, end: s.end });
      }
    }

    renderSide(m);
    renderTouch(m);
    embeds = embedSpans(m);
    renderBar($("bar"), m.index, m.total);
    show("post");
    sideOn();
  }

  /**
   * D-134: the sentences read from the post's photo, link card or quoted post, each tied to what it
   * reads, so it's highlighted as it's read. "Quoting …" is the quote; "Photo…", "N photos" and "Video"
   * the photo; anything else the link card.
   */
  function embedSpans(m) {
    const quote = $("cardsSide").querySelector(".card.quote");
    const link = $("cardsSide").querySelector(".card.link");
    const out = [];
    for (const s of (m.sentences || []).filter((s) => s.embed)) {
      const say = s.say || "";
      const visual = /^(Photo|Video|GIF|\w+ photos)/.test(say);
      const target = /^Quoting/.test(say) ? quote : visual ? (isTouch() ? $("thumb") : $("photoImg")) : link;
      if (target) out.push({ el: target, start: s.start, end: s.end });
    }
    return out;
  }

  /** D-134: on a touch display the side column is gone; a photo thumbnail and one status line stand in for it. */
  function renderTouch(m) {
    const images = m.images || [];
    const thumb = $("thumb");
    thumb.hidden = !images.length;
    if (images.length) { thumb.src = images[0].url; thumb.alt = images[0].alt || ""; }
    touchStatus(m.note, m.behindPosts, m.behindMinutes, m.live);
  }

  function touchStatus(note, posts, minutes, live) {
    const t = $("touchStatus");
    t.className = "tstatus";
    if (note) t.textContent = `“${note}”`;
    else if (posts > 0) { t.textContent = `${posts} post${posts === 1 ? "" : "s"} behind live${minutes > 0 ? ` · ~${minutes} min` : ""}`; t.classList.add("behindlive"); }
    else if (live) { t.textContent = "At the live edge"; t.classList.add("edge"); }
    else t.textContent = "";
    // D-135: with no photo and no status line, the row takes no room (a class, since older Cast firmware lacks :has()).
    $("touchExtra").classList.toggle("empty", $("thumb").hidden && !t.textContent);
  }

  function meta(index, total) {
    $("meta").textContent = [post && post.author, `Post ${index + 1} of ${total}`, post && post.postedAt].filter(Boolean).join(" · ");
  }

  /**
   * D-117: the side column. A post with a photo shows it there, large, so the text keeps its full
   * width; otherwise the thread's abbreviations (this post's first, marked), the post's link or quote
   * card, the quoted status, and how far behind live.
   */
  function renderSide(m) {
    const images = m.images || [];
    $("photo").hidden = !images.length;
    $("post").classList.toggle("withphoto", images.length > 0);
    $("info").hidden = images.length > 0;
    if (images.length) {
      $("photoImg").src = images[0].url;
      $("photoImg").alt = images[0].alt || "";
      $("photoAlt").textContent = images[0].alt || "";
      $("photoMore").textContent = images.length > 1 ? `+${images.length - 1} more` : "";
    }

    const terms = m.glossary || [];
    const dl = $("glossary");
    dl.replaceChildren();
    for (const t of terms) dl.append(el("dt", t.inPost ? "in" : null, t.short), el("dd", t.inPost ? "in" : null, t.long));
    $("terms").hidden = !terms.length;

    const cards = $("cardsSide");
    cards.replaceChildren();
    if (m.link) {
      const card = el("div", "card link");
      if (m.link.thumb) {
        const t = el("img");
        t.alt = "";
        t.onload = t.onerror = fitSide; // the picture takes its room only once it's here
        t.src = m.link.thumb;
        card.append(t);
      }
      card.append(el("div", "t", m.link.title), el("div", "d", m.link.domain));
      cards.append(card);
    }
    if (m.quote) {
      const card = el("div", "card quote");
      card.append(el("div", "d", `Quoting ${m.quote.author}`), el("div", "q", m.quote.text));
      cards.append(card);
    }

    $("note").hidden = !m.note;
    $("note").textContent = m.note ? `“${m.note}”` : "";
    behind(m.behindPosts, m.behindMinutes, m.live);
  }

  /**
   * The side column is there for a photo, a link, a quote or the thread's names (Eric, Dec 27: 5); without it the words have
   * the whole width, and where things stand is one line over the bar (LT-324). A touch display has its own line.
   */
  function sideOn() {
    const on = !$("photo").hidden || $("glossary").children.length > 0 || $("cardsSide").children.length > 0;
    VediKit.side("side", on);
    $("under").hidden = on || isTouch() || $("stand").hidden;
    $("underNote").textContent = $("note").textContent;
    $("underBehind").textContent = $("behind").textContent;
    $("underBehind").className = $("behind").className;
    fitSide();
  }

  /**
   * Q-352: a full side column shortens the names, never the card or "Where things stand". The last names go first
   * (the ones this post uses are at the top) and "+N more" stands for them; with room for none, the section goes.
   * It measures the page, so it runs once the post is shown, and again when something in the column changes size.
   */
  function fitSide() {
    const info = $("info");
    if (screen !== "post" || info.hidden || isTouch()) return;
    const names = $("glossary").children; // a dt and a dd each
    const count = names.length / 2;
    const full = () => info.scrollHeight > info.clientHeight + 1;
    const keep = (n) => {
      for (let i = 0; i < names.length; i++) names[i].hidden = i >= n * 2;
      $("termsMore").hidden = n >= count;
      $("termsMore").textContent = n < count ? `+${count - n} more` : "";
      $("terms").hidden = n < 1;
    };
    let shown = count;
    keep(shown);
    while (shown > 0 && full()) keep(--shown);
    // A link and a quote together can still be too tall: the quote's own text gives lines (six at most, style.css).
    const quote = $("cardsSide").querySelector(".q");
    if (!quote) return;
    quote.style.webkitLineClamp = "";
    for (let lines = 5; lines > 0 && full(); lines--) quote.style.webkitLineClamp = lines;
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitSide());

  function behind(posts, minutes, live) {
    const b = $("behind");
    b.classList.toggle("edge", !posts);
    if (posts > 0) b.textContent = `${posts} post${posts === 1 ? "" : "s"} behind live${minutes > 0 ? ` · ~${minutes} min` : ""}`;
    else b.textContent = live ? "At the live edge" : "";
    $("stand").hidden = !b.textContent && $("note").hidden;
  }

  function renderBar(bar, index, total) {
    bar.replaceChildren();
    const ticks = Math.min(total, 24);
    const at = Math.floor(index / Math.max(total, 1) * ticks);
    for (let i = 0; i < ticks; i++) bar.append(el("i", i < at ? "p" : i === at ? "c" : null));
  }

  function toast(text) {
    const t = $("toast");
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 5000);
  }

  // Each frame: the summary point or sentence being read (and in it the word), those already said, and keep it in view.
  function tick() {
    if (screen === "post" && post) {
      const ms = now() * 1000;
      const inSummary = points.length > 0 && ms < firstSourced;
      $("summary").hidden = !inSummary;
      $("content").hidden = inSummary;
      for (const p of points) { p.el.classList.toggle("now", ms >= p.start && ms < p.end + 200); p.el.classList.toggle("said", ms >= p.end + 200); }
      if (!inSummary) read.draw(ms, ($("audio").duration || 0) * 1000);
      for (const e of embeds) e.el.classList.remove("now");
      for (const e of embeds) if (ms >= e.start && ms < e.end + 200) e.el.classList.add("now");
    }
    requestAnimationFrame(tick);
  }

  // ---- caught up and end ---------------------------------------------------------------------

  /**
   * D-134: waiting at the live edge (or through a quiet spell) is when the room looks up, so the screen
   * says where things stand, shows the latest post dimmed, and offers another live thread for OK.
   */
  let caught = null;
  function renderCaught(m) {
    caught = m;
    starting = null;
    still(m);
    $("caughtLabel").textContent = "You're caught up";
    $("caughtTitle").textContent = `Waiting for ${m.author}'s next post`;
    $("caughtLive").hidden = !m.live;
    $("caughtMore").hidden = false;
    $("caughtBar").hidden = !m.total;
    $("latest").hidden = !m.latest;
    $("latestLabel").textContent = ["Latest", m.latestAt].filter(Boolean).join(" · ");
    $("latestText").textContent = m.latest || "";
    alsoCards = m.also || [];
    $("also").hidden = !alsoCards.length;
    $("caughtMore").classList.toggle("solo", !alsoCards.length);
    const box = $("alsoCards");
    box.replaceChildren();
    for (const t of alsoCards) {
      const c = el("button", "tc sel");
      c.type = "button";
      c.append(el("div", "s" + (t.live ? " islive" : ""), t.live ? "● LIVE" : t.status.toUpperCase()), el("div", "t", t.headline));
      c.addEventListener("click", () => startThread(t));
      box.append(c);
    }
    $("alsoHint").textContent = isTouch() ? "Tap to switch, or choose on your phone" : "Press OK to switch, or choose on your phone";
    if (m.total) renderBar($("caughtBar"), m.total - 1, m.total);
    updateCaught();
    show("caught");
    if (box.firstChild) box.firstChild.focus(); // OK presses it (D-116)
  }
  function updateCaught() {
    if (!caught) return;
    const mins = Math.max(0, Math.round((Date.now() - caught.lastPostAtMs) / 60000));
    const ago = mins < 1 ? "Last post just now" : mins < 120 ? `Last post ${mins} min ago` : `Last post ${Math.round(mins / 60)} hours ago`;
    // The quoted status in the author's words, its first letter lowered to run on in the line ("court is in recess…").
    const note = caught.note && (/^[A-Z][a-z]/.test(caught.note) ? caught.note[0].toLowerCase() + caught.note.slice(1) : caught.note);
    $("caughtText").textContent = [ago, note, "the next post plays here"].filter(Boolean).join(" · ");
  }
  setInterval(updateCaught, 30000);

  /** The end of a thread: the kit's page (FAM-237), with up to three of the listener's other threads to play next. */
  let ended = null;
  function renderEnd(m) {
    ended = m;
    still(m);
    starting = null;
    showEnd();
  }
  function showEnd() {
    const m = ended, threads = m.threads || [];
    const posts = `${m.posts} post${m.posts === 1 ? "" : "s"}`;
    show("end");
    end.draw({
      label: "End of thread", title: m.headline,
      line: [m.note ? `“${m.note}”` : null, posts, threads.length ? null : "pick another thread on your phone"].filter(Boolean).join(" · "),
      // "On now" is for a live one (D-156: no app name in sentences); quiet and ended threads alone are more to hear.
      nextLabel: threads.some((t) => t.live) ? "On now" : "More threads",
      next: threads.map((t) => ({ id: t.root, title: t.headline, line: `${t.author} · ${t.posts} post${t.posts === 1 ? "" : "s"}`, status: t.live ? null : t.status.toUpperCase(), live: t.live, author: t.author })),
    });
    // ui-tv-end: a still screen doesn't sit on the TV for hours: idle after 5 minutes.
    if (kit) kit.restAfter("end");
  }

  /**
   * D-115: OK (or a tap) on a thread to play next. The phone has to load it and voice its first post before the TV has
   * anything to play, which takes a few seconds, so the page shows that at once and ignores more presses; if nothing comes
   * in 30 s it goes back to where it was (the kit's end page does that by itself).
   */
  let starting = null;
  function showVoicing(t) {
    starting = t.id;
    if (kit) kit.cancelRest();
    $("caughtLabel").textContent = "Starting";
    $("caughtTitle").textContent = t.title;
    $("caughtText").textContent = `${t.author} · voicing the first post…`;
    $("caughtLive").hidden = !t.live;
    $("caughtMore").hidden = true;
    $("caughtBar").hidden = true;
    caught = null;
    show("caught");
    ask("play", { root: t.id });
  }
  /** The other live thread the caught-up screen offers. */
  function startThread(t) {
    if (starting) return;
    const was = caught;
    showVoicing({ id: t.root, title: t.headline, author: t.author, live: t.live });
    clearTimeout(startThread.timer);
    startThread.timer = setTimeout(() => { if (starting === t.root && screen === "caught" && was) renderCaught(was); }, 30000);
  }

  /** ui-tv-missing-states: a post is loading and nothing is on screen for it yet: "Starting <title>". */
  function showStarting(media) {
    const title = media && media.metadata && media.metadata.title;
    $("startTitle").textContent = title ? `Starting ${title}` : "Starting…";
    if (kit) kit.cancelRest();
    show("starting");
  }

  // ---- input: TV remote keys (the kit names them, one per press, at most every 0.7 s), smart display touch ---------

  /**
   * ui-tv-remote-keys, update plan T3 (Eric, Dec 6; LT-196): Left and Right step a post on every screen that reads one
   * (the phone's rule: Previous restarts the post, a second press within a moment goes to the one before); on the post
   * OK and Play/Pause play or pause, the first press too; on the end page the arrows choose a card and OK plays it.
   * A remote's Rewind and Fast forward step a post as Left and Right do (LT-228: the lab recheck, Dec 7, found them
   * reaching the page and doing nothing; Live Threads steps by post, LT-197, so there is no time to skip).
   * Waiting at the live edge, Left goes back to the latest post and OK still switches to the other live thread the
   * screen offers (M-078); Up, Down and Right keep the focus on that button.
   */
  function onKey(k) {
    if (screen === "end") end.key(k);
    else if (screen === "caught" && caught) {
      const button = $("alsoCards").firstChild;
      if (k === "ok" && alsoCards.length) startThread(alsoCards[0]);
      else if (k === "left" || k === "previous" || k === "rewind") ask("previous");
      else if (k === "playpause" || k === "play" || k === "pause") ask("toggle");
      else if (button && (k === "right" || k === "up" || k === "down" || k === "next")) button.focus();
    } else if (screen === "post") {
      const paused = kit ? kit.isPaused() : false;
      if (k === "right" || k === "next" || k === "forward") ask("next");
      else if (k === "left" || k === "previous" || k === "rewind") ask("previous");
      else if (k === "ok" || k === "playpause" || (k === "play" && paused) || (k === "pause" && !paused)) ask("toggle");
    }
  }

  /**
   * C-319 (LT-296): with nothing to read out, a paused post or one heard to its end, Android puts the app to sleep after some
   * minutes, and only opening it on the phone brings it back. While it reads or waits it stays awake, so then it is the Wi-Fi.
   */
  function lostHelp() {
    const quiet = !!kit && screen === "post" && (kit.isPaused() || (!!kit.player && kit.playerState() === "IDLE"));
    $("lostHelp").textContent = quiet ? "Open Live Threads on your phone to go on." : "Keep Live Threads open on the same Wi-Fi. It picks up again by itself.";
  }

  function onMessage(m) {
    if (!m || !m.type) return;
    if (m.type === "post" || m.type === "caughtUp" || m.type === "end") { if (kit) kit.cancelRest(); }
    if (m.type === "post") renderPost(m);
    else if (m.type === "status") {
      if (m.speed != null && kit) kit.setSpeed(m.speed);
      if (!post) return;
      if (m.speed != null) post.speed = m.speed;
      if (m.total == null) return;
      post.total = m.total;
      meta(post.index, m.total);
      renderBar($("bar"), post.index, m.total);
      behind(m.behindPosts, m.behindMinutes, post.live);
      sideOn();
      touchStatus(post.note, m.behindPosts, m.behindMinutes, post.live);
      if (m.newPosts > 0 && m.behindPosts > 0 && screen === "post") toast(`${m.newPosts} new post${m.newPosts === 1 ? "" : "s"}`);
    } else if (m.type === "caughtUp") renderCaught(m);
    else if (m.type === "end") renderEnd(m);
  }

  // D-113: the TV, not the phone, knows when a post starts and when the last one ends. A new post
  // clears the old one's highlight and asks the phone for it; the last one finishing (held 2 s by the kit, D-114) asks
  // for the caught-up screen or the end page.
  function onItem(id, media) {
    if (post && post.id !== id) { read.clear(); points = []; embeds = []; $("photo").hidden = true; $("thumb").hidden = true; }
    if (screen === "idle" || screen === "end") showStarting(media);
    ask("post", { post: id });
  }

  // ---- start -------------------------------------------------------------------------------

  kit = VediKit.start({
    namespace: NAMESPACE,
    mediaElement: "audio",
    onMessage: onMessage,
    onItem: onItem,
    onEnded: () => ask("ended"),
    onLoading: (media) => { if (screen === "idle" || screen === "end") showStarting(media); },
    onKey: onKey,
    // Update plan T1 (Eric, Dec 6; FAM-82, LT-194): Home on the remote ends the cast, and Back asks first ("Press Back
    // again to stop casting"); the phone is told the page left and stays paused at the place the TV reached. Nothing is
    // kept on the TV.
    stopOnLeave: true,
    onPhoneLost: (on) => { lostHelp(); $("lost").hidden = !on; },
    onPaused: () => lostHelp(),
    // The phone is gone (or the end page has sat 5 minutes): the waiting screen, ready for the next cast.
    onRest: () => { post = null; caught = null; starting = null; $("lost").hidden = true; show("idle"); },
    // Lost contact matters while something is playing or waiting for the next post, not on the idle screen or a board.
    watching: () => screen === "post" || screen === "caught" || screen === "starting",
    // A browser with ?preview=: the kit calls this before start() returns, so the page takes the kit here.
    preview: (state, k) => { kit = k; preview(state); }
  });
  requestAnimationFrame(tick);

  // ---- preview (a browser, no Cast) ----------------------------------------------------------

  function preview(state) {
    // Each sentence 2.6 s, its words spread evenly over it (the phone sends the voice's own word times).
    const sentences = (t, list) => {
      const out = []; let at = 0, ms = 0;
      for (const s of list) {
        const f = t.indexOf(s, at);
        const words = []; const re = /\S+/g; let w; const ws = [];
        while ((w = re.exec(s))) ws.push({ from: f + w.index, to: f + w.index + w[0].replace(/[.,:;!?]+$/, "").length });
        ws.forEach((x, i) => words.push({ start: ms + Math.round(2600 * i / ws.length), end: ms + Math.round(2600 * (i + 1) / ws.length), from: x.from, to: Math.max(x.to, x.from + 1) }));
        out.push({ start: ms, end: ms + 2600, from: f, to: f + s.length, words });
        at = f + s.length; ms += 2800;
      }
      return out;
    };
    if (state === "hub") kit.setTouch(true);
    const text = "PBS: I have to go, I have a whole afternoon of hearings. If you file by Wednesday, file by Wednesday. If you feel you can't respond, tell me. DM/KS: Understood. Hearing adjourned.";
    const base = {
      type: "post", headline: "First Circuit rules on mandatory detention for non-criminal aliens", author: "John Hawkinson",
      index: 72, total: 102, postedAt: "1:54 PM", live: true, note: "Court is in recess until 2:15 PM", text,
      sentences: sentences(text, ["PBS: I have to go, I have a whole afternoon of hearings.", "If you file by Wednesday, file by Wednesday.", "If you feel you can't respond, tell me.", "DM/KS: Understood.", "Hearing adjourned."]),
      behindPosts: 29, behindMinutes: 14, scale: 1, speed: 1.25,
      glossary: [{ short: "PBS", long: "Judge Patti B. Saris", inPost: true }, { short: "DM", long: "Dan Mitchell", inPost: true }, { short: "KS", long: "Kate Smith", inPost: true },
        { short: "CLR", long: "Cultural Landscape Report" }, { short: "DOI", long: "Dept of Interior" }, { short: "ICE", long: "Immigration and Customs Enforcement" }],
    };
    if (params.get("underline") === "0") base.underline = false;
    if (params.get("scale")) base.scale = Number(params.get("scale")); // the TV text size: 0.85, 1 or 1.2
    if (params.get("long") === "1") {
      // A long post (the TV scroll test): ten sentences, so a later one needs the text moved up.
      const ss = Array.from({ length: 10 }, (_, i) => `Sentence ${i + 1} of a long courtroom post runs on for a while, so that it wraps across the column.`);
      const t = ss.join(" ");
      Object.assign(base, { text: t, sentences: sentences(t, ss) });
    }
    if (params.get("long") === "2") {
      // One sentence longer than the room at the smallest size: it moves up by whole lines as it is read.
      const t = "The clerk reads the whole list of exhibits into the record, " + Array.from({ length: 24 }, (_, i) => `exhibit ${i + 1} with its pages and its date`).join(", ") + ".";
      const one = sentences(t, [t]);
      one[0].words.forEach((w, i, all) => { w.start = Math.round(24000 * i / all.length); w.end = Math.round(24000 * (i + 1) / all.length); });
      one[0].end = 24000;
      Object.assign(base, { text: t, sentences: one });
    }
    const photoText = "Sketch from the courtroom: Gorsuch leaning in during the Solicitor General's rebuttal.";
    const photo = Object.assign({}, base, {
      text: photoText, legend: [], note: null,
      sentences: sentences(photoText, ["Sketch from the courtroom: Gorsuch leaning in during the Solicitor General's rebuttal."]).concat([{ start: 2800, end: 11000, say: "Photo: Pencil sketch of the justices on the bench.", embed: true }]),
      images: [{ url: "data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' width='800' height='600'><rect width='800' height='600' fill='#2c3a40'/><text x='400' y='310' fill='#9EA1A8' font-size='34' text-anchor='middle' font-family='monospace'>courtroom sketch</text></svg>"), alt: "Pencil sketch of the justices on the bench" }],
    });
    const linkText = "The Globe's story on today's ruling is up.";
    const link = Object.assign({}, base, { text: linkText, sentences: sentences(linkText, [linkText]).concat([{ start: 2800, end: 6800, say: "A Boston Globe link: Judge orders new hearings for detained immigrants.", embed: true }, { start: 7000, end: 11800, say: "Quoting Chris Geidner: This is the third ruling this month.", embed: true }]), legend: [], note: null, link: { title: "Judge orders new hearings for detained immigrants", domain: "bostonglobe.com" }, quote: { author: "Chris Geidner", text: "This is the third ruling this month to reach the same conclusion on the detention policy." } });
    const summary = Object.assign({}, base, {
      summary: true, legend: [],
      sentences: [{ start: 0, end: 2600, say: "The judge denied the government's motion to stay her order." }, { start: 2800, end: 5400, say: "Both sides must file briefs by Wednesday on the scope of relief." }, { start: 5600, end: 8200, say: "The hearing adjourned; the clerk's notes followed at 3:46 PM." }]
        .concat(sentences(text, ["PBS: I have to go, I have a whole afternoon of hearings."]).map((s) => Object.assign({}, s, { start: 8400, end: 11000, words: s.words.map((w) => Object.assign({}, w, { start: w.start + 8400, end: w.end + 8400 })) }))),
    });
    const end = { type: "end", headline: "First Circuit rules on mandatory detention", posts: 102, note: "Hearing adjourned.", threads: [
      { root: "a", headline: "Judge weighs a halt to the golf course changes", author: "Roger Parloff", posts: 8, status: "LIVE", live: true },
      { root: "b", headline: "City Council returns with livestream options", author: "John Hawkinson", posts: 37, status: "LIVE", live: true },
      { root: "c", headline: "Supreme Court hears arguments on tariff powers", author: "Molly Roberts", posts: 191, status: "Quiet 34 min", live: false },
    ] };
    if (params.get("demo") === "1") {
      // Invented content for store and site pictures (Q-248): no real person, post or case. scripts/demo_threads.py has
      // the same made-up threads for the phone.
      const demoText = "Councilmember Ortiz proposes moving the café to the second floor so the children's corner can stay where it is. The amendment passes 6 to 1.";
      Object.assign(base, {
        headline: "Harbor City council votes on the waterfront library", author: "Nora Whitfield", index: 5, total: 8,
        postedAt: "7:42 PM", note: "Short recess before the final vote", text: demoText, behindPosts: 3, behindMinutes: 4, glossary: [],
        sentences: sentences(demoText, ["Councilmember Ortiz proposes moving the café to the second floor so the children's corner can stay where it is.", "The amendment passes 6 to 1."]),
      });
      end.headline = base.headline;
      end.threads = [
        { root: "a", headline: "Lakeside Marathon: two runners break away", author: "Sam Okoro", posts: 6, status: "Quiet 34 min", live: false },
        { root: "b", headline: "Northfield Book Prize: the winners", author: "Lena Marsh", posts: 6, status: "Ended 3 h ago", live: false },
      ];
    }
    if (state === "post" || state === "hub") { onMessage(base); if (state === "post") setTimeout(() => toast("3 new posts"), 50); }
    else if (state === "photo") onMessage(photo);
    else if (state === "link") onMessage(link);
    else if (state === "summary") onMessage(summary);
    else if (state === "caught") onMessage({ type: "caughtUp", author: "John Hawkinson", headline: base.headline, lastPostAtMs: Date.now() - 360000, live: true,
      note: "Court is in recess until 2:15 PM", latest: "PBS: I have to go, I have a whole afternoon of hearings. If you file by Wednesday, file by Wednesday.", latestAt: "1:54 PM", total: 102,
      also: [end.threads[0]] });
    else if (state === "quiet") onMessage({ type: "caughtUp", author: "Molly Roberts", headline: "Supreme Court hears arguments on tariff powers", lastPostAtMs: Date.now() - 34 * 60000, live: false,
      latest: "That's it for the morning session. Back after lunch.", latestAt: "12:31 PM", total: 191, also: [] });
    else if (state === "end") onMessage(end);
    else if (state === "paused") { onMessage(base); kit.setPaused(true); }
    else if (state === "voicing") { onMessage(base); kit.setWaiting(true); }
    else if (state === "starting") showStarting({ metadata: { title: base.headline } });
    else if (state === "lost") { onMessage(base); kit.setLost(true, 24000); }
    else if (state === "idle" && !params.get("tv")) kit.setTvName("Living Room TV");
  }
})();
