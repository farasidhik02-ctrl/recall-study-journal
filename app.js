(() => {
  "use strict";

  const cfg = window.RECALL_CONFIG || {};
  const configReady = cfg.supabaseUrl && cfg.supabasePublishableKey &&
    !cfg.supabaseUrl.includes("PASTE_") && !cfg.supabasePublishableKey.includes("PASTE_");
  const clientFactory = window.supabase?.createClient;
  const supabase = configReady && clientFactory
    ? clientFactory(cfg.supabaseUrl, cfg.supabasePublishableKey)
    : null;

  const $ = (id) => document.getElementById(id);
  const state = { user: null, notes: [], activeNote: null, authMode: "signin", view: "overview", calendarMonth: new Date(), searchTimer: null, reviewedToday: new Set() };
  const intervals = [1, 3, 7, 14, 30, 60, 90];
  const today = () => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
  const addDays = (iso, days) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const formatDate = (iso, options = { day: "numeric", month: "long", year: "numeric" }) =>
    new Intl.DateTimeFormat("en-IN", { ...options, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const dateInIndia = (timestamp) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date(timestamp));
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (message) => {
    $("toast").textContent = message;
    $("toast").classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => $("toast").classList.remove("show"), 2800);
  };
  const setMessage = (message, good = false) => {
    $("auth-message").textContent = message;
    $("auth-message").style.color = good ? "var(--accent)" : "var(--danger)";
  };
  const show = (id) => $(id).classList.remove("hidden");
  const hide = (id) => $(id).classList.add("hidden");

  function showAuth() {
    show("auth-view"); hide("app-view"); hide("note-view"); hide("sign-out");
    $("connection-label").textContent = configReady ? "Sign in required" : "Setup required";
    if (!configReady) setMessage("Add your Supabase URL and publishable key to config.js before signing in.");
  }
  function showApp() {
    hide("auth-view"); show("app-view"); hide("note-view"); show("sign-out");
    $("connection-label").textContent = "Cloud connected";
  }
  function switchAuthMode(mode) {
    state.authMode = mode;
    const signup = mode === "signup";
    $("auth-eyebrow").textContent = signup ? "CREATE YOUR PRIVATE SPACE" : "WELCOME BACK";
    $("auth-title").textContent = signup ? "Create your account" : "Sign in to Recall";
    $("auth-description").textContent = signup ? "Use the same account on your laptop and phone." : "Your notes and revision schedule are private to your account.";
    $("auth-submit").textContent = signup ? "Create account" : "Sign in";
    $("auth-switch").textContent = signup ? "Already have an account? Sign in" : "Create an account";
    $("auth-password").autocomplete = signup ? "new-password" : "current-password";
    setMessage("");
  }

  async function handleAuth(event) {
    event.preventDefault();
    if (!supabase) { setMessage("Supabase is not configured. Follow the setup guide in README.md."); return; }
    const email = $("auth-email").value.trim();
    const password = $("auth-password").value;
    $("auth-submit").disabled = true;
    setMessage(state.authMode === "signup" ? "Creating account…" : "Signing in…", true);
    try {
      const result = state.authMode === "signup"
        ? await supabase.auth.signUp({ email, password })
        : await supabase.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      if (state.authMode === "signup" && !result.data.session) {
        setMessage("Account created. Check your email to confirm it, then sign in.", true);
        return;
      }
      state.user = result.data.user || result.data.session?.user;
      await loadNotes();
    } catch (error) {
      setMessage(error.message || "Authentication failed.");
    } finally {
      $("auth-submit").disabled = false;
    }
  }

  async function loadNotes() {
    if (!supabase || !state.user) return;
    $("connection-label").textContent = "Syncing…";
    const { data, error } = await supabase.from("daily_notes")
      .select("id,user_id,note_date,body_md,revision_step,next_review_date,last_reviewed_at,updated_at")
      .order("note_date", { ascending: false });
    if (error) {
      toast(`Could not load notes: ${error.message}`);
      $("connection-label").textContent = "Sync error";
      return;
    }
    state.notes = data || [];
    state.reviewedToday = new Set(state.notes.filter(n => n.last_reviewed_at && dateInIndia(n.last_reviewed_at) === today()).map(n => n.id));
    showApp();
    renderDashboard();
  }

  function noteCard(note, due = false) {
    const d = new Date(`${note.note_date}T00:00:00Z`);
    const day = d.getUTCDate();
    const month = d.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
    const status = due ? (note.next_review_date < today() ? "Overdue" : "Due today") : `Next: ${formatDate(note.next_review_date, { day: "numeric", month: "short" })}`;
    return `<article class="note-card" role="button" tabindex="0" data-note-id="${escapeHtml(note.id)}">
      <div class="date-tile"><strong>${day}</strong><span>${escapeHtml(month)}</span></div>
      <div class="note-card-copy"><strong>${escapeHtml(formatDate(note.note_date))}</strong><span>${escapeHtml(status)}</span></div>
      <div class="note-card-meta">${due ? `<span class="stage-pill">R${Math.min(note.revision_step + 1, 7)}</span>` : ""}<span class="chevron">›</span></div>
    </article>`;
  }
  function emptyState(title, body) {
    return `<div class="empty-state"><strong>${escapeHtml(title)}</strong>${escapeHtml(body)}</div>`;
  }
  function bindNoteCards(container) {
    container.querySelectorAll("[data-note-id]").forEach(el => {
      const open = () => openNote(el.dataset.noteId);
      el.addEventListener("click", open);
      el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
  }
  function renderDashboard() {
    const t = today();
    const due = state.notes.filter(n => n.next_review_date <= t).sort((a,b) => a.next_review_date.localeCompare(b.next_review_date) || a.note_date.localeCompare(b.note_date));
    const overdue = due.filter(n => n.next_review_date < t);
    $("today-heading").textContent = formatDate(t, { weekday: "long", day: "numeric", month: "long" });
    $("today-subheading").textContent = "Your study journal, one day at a time.";
    $("stat-total").textContent = state.notes.length;
    $("stat-due").textContent = due.length;
    $("stat-overdue").textContent = overdue.length;
    $("stat-done").textContent = state.reviewedToday.size;
    $("due-count-label").textContent = `${due.length} due`;
    $("due-list").innerHTML = due.length ? due.map(n => noteCard(n, true)).join("") : emptyState("You're all caught up.", "No daily notes are due for revision today.");
    bindNoteCards($("due-list"));
    const upcoming = state.notes.filter(n => n.next_review_date > t).sort((a,b) => a.next_review_date.localeCompare(b.next_review_date)).slice(0,5);
    $("upcoming-list").innerHTML = upcoming.length ? upcoming.map(n => `<div class="upcoming-item"><strong>${escapeHtml(formatDate(n.note_date,{day:"numeric",month:"short"}))} note</strong><span>${escapeHtml(formatDate(n.next_review_date,{day:"numeric",month:"short"}))}</span></div>`).join("") : `<span class="muted small">No upcoming revisions.</span>`;
    $("all-count-label").textContent = `${state.notes.length} notes`;
    $("all-notes-list").innerHTML = state.notes.length ? state.notes.map(n => noteCard(n, false)).join("") : emptyState("Your journal is empty.", "Create your first daily note in Pages CMS. All subjects studied on that date belong in that one document.");
    bindNoteCards($("all-notes-list"));
    renderCalendar();
  }

  async function renderNoteBody(markdown) {
    const raw = window.marked ? marked.parse(markdown || "") : `<pre>${escapeHtml(markdown || "")}</pre>`;
    const safe = window.DOMPurify ? DOMPurify.sanitize(raw) : escapeHtml(markdown || "").replace(/\\n/g, "<br>");
    $("reader-body").innerHTML = safe;
    const images = [...$("reader-body").querySelectorAll("img")];
    for (const img of images) {
      const src = img.getAttribute("src") || "";
      if (src.startsWith("/uploads/") && supabase && state.user) {
        const relative = src.replace(/^\/uploads\//, "").split("/").map(encodeURIComponent).join("/");
        const storagePath = `${state.user.id}/${relative}`;
        const { data, error } = await supabase.storage.from("study-media").createSignedUrl(storagePath, 3600);
        if (!error && data?.signedUrl) img.src = data.signedUrl;
        else img.alt = `${img.alt || "Image"} (image unavailable; check media sync)`;
      }
    }
  }

  async function openNote(id) {
    const note = state.notes.find(n => n.id === id);
    if (!note) return;
    state.activeNote = note;
    hide("app-view"); hide("auth-view"); show("note-view");
    $("reader-title").textContent = formatDate(note.note_date);
    $("reader-meta").textContent = `Created ${formatDate(note.note_date)} · Next revision ${formatDate(note.next_review_date)}`;
    const due = note.next_review_date <= today();
    $("reader-status").textContent = state.reviewedToday.has(note.id) ? "REVISED TODAY" : (due ? (note.next_review_date < today() ? "OVERDUE" : "DUE TODAY") : "NOT YET DUE");
    $("review-action").classList.toggle("hidden", !due);
    $("mark-reviewed").disabled = state.reviewedToday.has(note.id);
    $("mark-reviewed").textContent = state.reviewedToday.has(note.id) ? "Revision completed today" : "Mark revision complete";
    await renderNoteBody(note.body_md);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function markReviewed() {
    const note = state.activeNote;
    if (!note || note.next_review_date > today() || state.reviewedToday.has(note.id)) return;
    const nextStep = Math.min(Number(note.revision_step || 0) + 1, intervals.length - 1);
    const nextDate = addDays(today(), intervals[nextStep]);
    $("mark-reviewed").disabled = true;
    $("mark-reviewed").textContent = "Saving…";
    const { error } = await supabase.from("daily_notes").update({
      revision_step: nextStep,
      next_review_date: nextDate,
      last_reviewed_at: new Date().toISOString()
    }).eq("id", note.id);
    if (error) {
      $("mark-reviewed").disabled = false;
      $("mark-reviewed").textContent = "Mark revision complete";
      toast(`Could not save revision: ${error.message}`);
      return;
    }
    state.reviewedToday.add(note.id);
    note.revision_step = nextStep;
    note.next_review_date = nextDate;
    note.last_reviewed_at = new Date().toISOString();
    state.activeNote = note;
    renderDashboard();
    $("reader-meta").textContent = `Created ${formatDate(note.note_date)} · Next revision ${formatDate(nextDate)}`;
    $("reader-status").textContent = "REVISED TODAY";
    $("mark-reviewed").textContent = "Revision completed today";
    $("mark-reviewed").disabled = true;
    toast(`Next revision scheduled for ${formatDate(nextDate)}.`);
  }

  function setView(view) {
    state.view = view;
    ["overview","all-notes","calendar"].forEach(v => {
      $(`${v}-view`).classList.toggle("hidden", v !== view);
    });
    hide("search-view");
    document.querySelectorAll(".tab").forEach(tab => {
      const active = tab.dataset.view === view;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
  }

  function runSearch(query) {
    const q = query.trim().toLocaleLowerCase();
    if (!q) { setView("overview"); return; }
    hide("overview-view"); hide("all-notes-view"); hide("calendar-view"); show("search-view");
    $("search-heading").textContent = `Results for “${query.trim()}”`;
    const matches = state.notes.filter(n => n.note_date.includes(q) || n.body_md.toLocaleLowerCase().includes(q));
    $("search-results").innerHTML = matches.length ? matches.map(n => {
      const plain = n.body_md.replace(/[#>*_`[\]()!-]/g, " ").replace(/\s+/g, " ");
      const index = plain.toLocaleLowerCase().indexOf(q);
      const snippet = index >= 0 ? `…${plain.slice(Math.max(0,index-55), index+110)}…` : "Date match";
      return `<article class="note-card" role="button" tabindex="0" data-note-id="${escapeHtml(n.id)}"><div class="date-tile"><strong>${new Date(`${n.note_date}T00:00:00Z`).getUTCDate()}</strong><span>${escapeHtml(new Date(`${n.note_date}T00:00:00Z`).toLocaleDateString("en-IN",{month:"short",timeZone:"UTC"}))}</span></div><div class="note-card-copy"><strong>${escapeHtml(formatDate(n.note_date))}</strong><span>${escapeHtml(snippet)}</span></div><span class="chevron">›</span></article>`;
    }).join("") : emptyState("No matching notes.", "Try another word or phrase. Search checks the full text of every daily note.");
    bindNoteCards($("search-results"));
    document.querySelectorAll(".tab").forEach(t => { t.classList.remove("active"); t.setAttribute("aria-selected","false"); });
  }

  function renderCalendar() {
    const y = state.calendarMonth.getFullYear(), m = state.calendarMonth.getMonth();
    $("calendar-month").textContent = new Intl.DateTimeFormat("en-IN",{month:"long",year:"numeric"}).format(new Date(y,m,1));
    const first = new Date(Date.UTC(y,m,1));
    const offset = (first.getUTCDay()+6)%7;
    const start = new Date(Date.UTC(y,m,1-offset));
    const dueDates = new Set(state.notes.map(n => n.next_review_date));
    const studyDates = new Set(state.notes.map(n => n.note_date));
    const cells = [];
    for (let i=0;i<42;i++) {
      const d = new Date(start); d.setUTCDate(start.getUTCDate()+i);
      const iso = d.toISOString().slice(0,10);
      const inMonth = d.getUTCMonth() === m;
      const isToday = iso === today();
      cells.push(`<div class="calendar-day ${inMonth?"":"muted-day"} ${isToday?"today":""}"><span class="day-number">${d.getUTCDate()}</span><div class="calendar-markers">${dueDates.has(iso)?'<span class="calendar-marker" title="Revision due"></span>':""}${studyDates.has(iso)?'<span class="calendar-marker study" title="Note created"></span>':""}</div></div>`);
    }
    $("calendar-days").innerHTML = cells.join("");
  }

  function setupEvents() {
    $("auth-form").addEventListener("submit", handleAuth);
    $("auth-switch").addEventListener("click", () => switchAuthMode(state.authMode === "signin" ? "signup" : "signin"));
    $("sign-out").addEventListener("click", async () => { await supabase.auth.signOut(); state.user=null; state.notes=[]; showAuth(); });
    $("mark-reviewed").addEventListener("click", markReviewed);
    $("back-button").addEventListener("click", () => { hide("note-view"); show("app-view"); renderDashboard(); });
    document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => setView(tab.dataset.view)));
    $("search-input").addEventListener("input", e => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => runSearch(e.target.value), 160);
    });
    $("calendar-prev").addEventListener("click", () => { state.calendarMonth.setMonth(state.calendarMonth.getMonth()-1); renderCalendar(); });
    $("calendar-next").addEventListener("click", () => { state.calendarMonth.setMonth(state.calendarMonth.getMonth()+1); renderCalendar(); });
    $("theme-toggle").addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("recall-theme", next); } catch (_) {}
    });
  }

  async function boot() {
    try {
      const savedTheme = localStorage.getItem("recall-theme");
      if (savedTheme) document.documentElement.dataset.theme = savedTheme;
    } catch (_) {}
    setupEvents();
    if (!configReady || !supabase) { showAuth(); return; }
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user) {
      state.user = session.user;
      await loadNotes();
    } else showAuth();
    supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) { state.user=null; state.notes=[]; showAuth(); }
    });
  }
  boot();
})();
