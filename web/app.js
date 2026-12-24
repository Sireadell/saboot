// The page. Everything from papers, the AI and the person goes in as text nodes, never as HTML.
import { WORDS } from "/words.js";

const app = document.getElementById("app"), say = document.getElementById("say"), viewer = document.getElementById("viewer");
let lang = localStorage.getItem("lang") === "hi" ? "hi" : "en";
let info, data, pack = null, notice = "", error = "", polling, sending = false;
// What the person has typed, kept apart so redrawing the page does not lose it.
let form = {};
// Which openers the person has opened, so that redrawing does not close them.
let opened = {};

const t = (key, more = {}) => Object.entries(more).reduce((s, [k, v]) => s.replace(`{${k}}`, v), WORDS[key]?.[lang === "hi" ? 1 : 0] ?? WORDS[key]?.[0] ?? key);
// A count of one has its own wording.
const count = (key, n) => t(n === 1 ? `${key}1` : key, { n });
const niceDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(lang === "hi" ? "hi-IN" : "en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const money = (n) => `Rs. ${Number(n).toLocaleString("en-IN")}`;

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "class") e.className = v;
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
  return e;
}
// Text that comes from the case is English even when the interface is in Hindi.
const en = (tag, props, ...kids) => h(tag, { lang: "en", ...props }, ...kids);
const button = (label, onclick, more = {}) => h("button", { type: "button", onclick, ...more }, label);
const busy = () => sending || !!data?.job?.running;
const act = (label, onclick, more = {}) => button(label, onclick, { ...more, disabled: busy() || more.disabled });

async function call(path, options = {}) {
  let res;
  try { res = await fetch(path, options); } catch { throw new Error(t("offline")); }
  const v = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(v.error || t("offline")), { status: res.status });
  return v;
}
const post = (path, body = {}) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function store(key, value) { value ? sessionStorage.setItem(key, value) : sessionStorage.removeItem(key); }

function show(next) {
  const before = data;
  data = next;
  store("case", next.id);
  if (!next.sample) store("own", next.id);
  if (before && before.id === next.id && before.step.why !== next.step.why) say.textContent = `${t("next")}: ${next.step.why}`;
  if (next.job?.running) poll();
  draw();
}

function poll() {
  clearTimeout(polling);
  polling = setTimeout(async () => {
    const id = data.id;
    try {
      const v = await call(`/api/cases/${id}`);
      if (data.id !== id) return;
      // Redraw only when something moved, so reading and typing are not disturbed.
      if (JSON.stringify(v.job) !== JSON.stringify(data.job)) {
        const last = v.job?.steps.at(-1);
        if (v.job?.running && last) say.textContent = t(`step_${last.step}`);
        show(v);
      } else poll();
    } catch (e) { if (e.status === 404) return lost(); poll(); }
  }, 1200);
}

async function run(work) {
  if (sending) return;
  sending = true; error = ""; notice = "";
  try { await work(); }
  catch (e) {
    if (e.status === 404 && data) { sending = false; return lost(); }
    error = e.message; say.textContent = error;
  }
  sending = false; draw();
  if (error) document.getElementById("error")?.scrollIntoView({ block: "center" });
}
const action = (name, body) => run(async () => show(await post(`/api/cases/${data.id}/${name}`, body)));

async function lost() {
  store("case", ""); store("own", ""); data = null;
  await openSample(info.samples[0]?.key);
  notice = t("gone"); draw();
}

async function openSample(key) {
  await run(async () => {
    const old = data?.sample ? data.id : null;
    form = {}; opened = {}; pack = null; clearTimeout(polling);
    const v = await post("/api/cases", key ? { sample: key } : {});
    // An example left behind is deleted. A person's own case is only deleted when they say so.
    if (old) call(`/api/cases/${old}`, { method: "DELETE" }).catch(() => {});
    show(v);
    window.scrollTo(0, 0);
  });
}
async function openOwn() {
  const id = sessionStorage.getItem("own");
  if (id) {
    try { const v = await call(`/api/cases/${id}`); form = {}; show(v); return; } catch { store("own", ""); }
  }
  await openSample(null);
}

// ---------- paper viewer ----------
const paperOf = (id) => (id === "rules" ? data.rules : data.papers.find((p) => p.id === id));
function findIn(page, source) {
  let best = -1;
  for (let i = page.indexOf(source.quote); i >= 0; i = page.indexOf(source.quote, i + 1))
    if (best < 0 || Math.abs(i - source.start) < Math.abs(best - source.start)) best = i;
  return best;
}
function openPaper(id, pageNo = 1, source) {
  const paper = paperOf(id);
  if (!paper) return;
  const draw = (n) => {
    const text = paper.pages[n - 1] ?? "", at = source && source.page === n ? findIn(text, source) : -1;
    const mark = at >= 0 ? h("mark", {}, text.slice(at, at + source.quote.length)) : null;
    viewer.replaceChildren(...[
      h("div", { class: "viewer-head" },
        h("h2", { id: "viewer-title", lang: "en" }, paper.title),
        button(t("close"), () => viewer.close(), { autofocus: true })),
      h("p", { class: "muted" }, t("pageOf", { n, all: paper.pages.length })),
      en("div", { class: "page-text", tabindex: "0" }, mark ? [text.slice(0, at), mark, text.slice(at + source.quote.length)] : text),
      source && source.page === n && h("div", {}, h("h3", {}, t("wholeSentence")), en("blockquote", {}, source.sentence)),
      paper.pages.length > 1 && h("div", { class: "row" },
        button("‹", () => draw(n - 1), { disabled: n <= 1, "aria-label": t("pageOf", { n: n - 1, all: paper.pages.length }) }),
        button("›", () => draw(n + 1), { disabled: n >= paper.pages.length, "aria-label": t("pageOf", { n: n + 1, all: paper.pages.length }) }))].filter(Boolean));
    if (mark) requestAnimationFrame(() => mark.scrollIntoView({ block: "center" }));
  };
  draw(pageNo);
  if (!viewer.open) viewer.showModal();
}
const cite = (source, label) => button(
  [h("span", { class: "q", lang: "en" }, `“${label ?? source.quote}”`), h("span", { class: "where" }, `${paperOf(source.paper)?.title ?? source.paper}, ${t("page", { n: source.page })}`)],
  () => openPaper(source.paper, source.page, source), { class: "cite" });

// ---------- parts of the page ----------
function chooser() {
  const own = data && !data.sample;
  return h("nav", { class: "chooser", "aria-label": t("examples") },
    info.samples.map((s) => button(
      h("span", { lang: "en" }, s.title), () => openSample(s.key),
      { class: "tab", "aria-current": data?.sample?.key === s.key ? "true" : undefined, disabled: busy() })),
    button(sessionStorage.getItem("own") && !own ? t("backOwn") : t("own"), openOwn, { class: "tab own", "aria-current": own ? "true" : undefined, disabled: busy() }));
}

function opener(key, summary, content, start = false, props = {}) {
  return h("details", { ...props, open: opened[key] ?? start, ontoggle: (e) => { opened[key] = e.target.open; } }, h("summary", {}, summary), content);
}

function about() {
  const s = data.sample;
  if (!s) return !data.ai && h("p", { class: "banner" }, t("liveOffOwn"));
  const line = [s.invented ? t("inventedShort") : t("realShort"), data.saved && t("savedShort", { date: niceDate(data.saved.date) })].filter(Boolean).join(" · ");
  return opener("about", [h("span", {}, line), " ", h("span", { class: "more" }, t("details"))], h("div", {},
    h("p", {}, s.invented ? t("invented") : t("decided")),
    s.source && h("p", {}, h("a", { href: s.source.url, rel: "noreferrer noopener", target: "_blank" }, `${t("source")}: ${s.source.name}`)),
    s.outcome && h("p", {}, h("strong", {}, `${t("outcome")}: `), h("span", { lang: "en" }, s.outcome)),
    data.saved ? h("p", {}, t("savedRun", { date: niceDate(data.saved.date) })) : !data.report && h("p", {}, t("notRun")),
    data.saved && h("p", {}, data.ai ? act(t("runLive"), () => action("check", { fresh: true }), { class: "quiet" }) : h("span", { class: "muted" }, t("liveOff")))),
    false, { class: "about" });
}

// The strongest quote first: not knocked out, then decisive, then from a record rather than a side's own word.
const ROLES = ["policy_term", "fact", "procedure", "fairness"];
const weakness = (f) => [f.rebutted ? 1 : 0, f.weight === "supporting" ? 1 : 0, f.kind === "family" || (f.saidBy && f.saidBy !== "record") ? 1 : 0, ROLES.indexOf(f.role)];
const strongest = (list) => [...list].sort((a, b) => weakness(a).map((x, i) => x - weakness(b)[i]).find((d) => d) ?? 0);

function hero() {
  const r = data.report;
  if (!r?.reasons.length) return null;
  const answerTo = (x) => strongest(x.findings.filter((f) => f.side === "against_refusal" && !f.rebutted && f.kind !== "letter"))[0];
  // The quotes must show what the heading says, so a harder case opens on the reason that holds.
  let i = r.outlook === "WEAK" ? r.reasons.findIndex((x) => x.verdict.status === "BACKED") : r.reasons.findIndex((x) => answerTo(x));
  if (i < 0) i = 0;
  const reason = r.reasons[i];
  const backing = reason.verdict.status === "BACKED";
  const finding = backing ? strongest(reason.findings.filter((f) => f.side === "for_refusal" && !f.rebutted && f.kind !== "letter"))[0] : answerTo(reason);
  const heading = !finding ? null : backing ? t("supportsInsurer") : finding.source.paper === "rules" ? t("rulesAnswer") : data.sample ? t("familyAnswers") : t("yourAnswers");
  const quoteBox = (cls, title, source, why) => h("button", { type: "button", class: `quote ${cls}`, onclick: () => openPaper(source.paper, source.page, source) },
    h("span", { class: "quote-title" }, title),
    h("span", { class: "q", lang: "en" }, h("mark", {}, source.quote)),
    why && h("span", { class: "why-line", lang: "en" }, why),
    h("span", { class: "where", lang: "en" }, `${paperOf(source.paper)?.title ?? source.paper}, ${t("page", { n: source.page })}`));
  return h("section", { class: "hero", "aria-labelledby": "hero-h" },
    h("h1", { id: "hero-h" }, t(`hero_${r.outlook}`)),
    h("div", { class: "pair" },
      quoteBox("says", t("insurerSays"), reason.reason.source),
      finding ? quoteBox(backing ? "says" : "answers", heading, finding.source, finding.why) : h("p", { class: "quote" }, t("noAnswer"))),
    h("p", { class: "all" }, button(`${t("allReasons")} (${r.reasons.length})`, () => jump("reasons-h"), { class: "link" })));
}

// Counted from the report itself: every different quote in it, and what became of each.
function strip() {
  const r = data.report;
  if (!r) return null;
  const quotes = new Set(), add = (q) => q && quotes.add(`${q.paper}|${q.quote}`);
  for (const x of r.reasons) { add(x.reason.source); for (const f of x.findings) { add(f.source); add(f.rebutted); } }
  for (const c of r.calculations ?? []) c.sources.forEach(add);
  // Dropped for a sum or an absence: the words were there, but the claim made from them was not allowed.
  const overruled = r.dropped.filter((d) => /date check|absence check/.test(d.step)), missing = r.dropped.filter((d) => !overruled.includes(d));
  r.dropped.forEach(add);
  const aside = r.reasons.flatMap((x) => x.findings).filter((f) => f.rebutted).length + overruled.length;
  const step = (title, text) => h("li", {}, h("strong", {}, title), h("span", {}, text));
  return h("ol", { class: "strip", "aria-label": t("how") },
    step(t("howRead"), count("howReadN", r.reasons.length)),
    step(t("howArgue"), count("howArgueN", aside)),
    step(t("howQuote"), t("howQuoteN", { n: quotes.size - missing.length, m: missing.length })));
}

function dateCard() {
  if (!data.needsDate) return null;
  return h("section", { class: "card ask-date" },
    h("label", { for: "letter-date" }, t("dateAsk")),
    h("p", { class: "muted small" }, t("dateWhy")),
    h("input", { id: "letter-date", type: "date", min: "2000-01-01", max: data.realToday, value: form.letterDate ?? "", oninput: (e) => { form.letterDate = e.target.value; } }),
    h("div", { class: "row" }, act(t("dateSave"), () => { if (form.letterDate) action("letter-date", { date: form.letterDate }); })));
}

function jobBox() {
  const job = data.job;
  if (!job || (!job.running && !job.error)) return null;
  return h("div", { class: "job" },
    job.running && h("p", {}, h("strong", {}, t("working"))),
    h("ol", { class: "steps" }, job.steps.map((s) => h("li", { class: s.state },
      h("span", {}, t(`step_${s.step}`)), h("span", { class: "tag" }, t(s.state === "working" ? "now" : s.state))))),
    job.error && en("p", { class: "error", role: "alert" }, job.error));
}

function jump(id) {
  const el = document.getElementById(id);
  for (let d = el?.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}
const needNow = () => {
  if (!data.papers.some((p) => p.kind === "letter")) return null;
  if (/sends? |asks for/i.test(data.step.why) && data.status.asked) return "document";
  if (/policy wording/i.test(data.step.why)) return "policy";
  if (/hospital papers/i.test(data.step.why)) return "hospital";
  return data.status.asked ? "document" : null;
};

function nextCard() {
  const step = data.step, draft = data.draft, kind = step.kind, buttons = [];
  const off = !data.ai;
  if (kind === "add_paper") {
    const need = needNow();
    buttons.push(act(t("addThis"), () => {
      form.kind = need === "policy" || need === "hospital" ? need : data.papers.some((p) => p.kind === "letter") ? "other" : "letter";
      draw(); jump("add");
    }, { class: "primary" }));
    if (need) buttons.push(act(t("cannotGet"), () => action("skip", { need })));
  }
  if (kind === "check") buttons.push(act(t("check"), () => action("check"), { class: "primary", disabled: off }));
  if (kind === "review_letter") buttons.push(draft?.to === "insurer"
    ? button(t("readLetter"), () => jump("letter"), { class: "primary" })
    : act(t("write"), () => action("draft", { to: "insurer" }), { class: "primary", disabled: off }));
  if (kind === "send") buttons.push(button(t("readLetter"), () => jump("letter"), { class: "primary" }));
  if (kind === "wait" && data.sent.length && !data.status.filed) buttons.push(button(t("playTitle"), () => jump("play"), { class: "primary" }));
  if (kind === "read_reply") buttons.push(data.status.unread
    ? act(t("readAgain"), () => action("reply", { text: paperOf(data.status.unread).pages[0] }), { class: "primary" })
    : button(t("payTitle"), () => jump("pay"), { class: "primary" }));
  if (kind === "file_ombudsman") {
    if (draft?.to !== "ombudsman" && !off) buttons.push(act(t("writeOmb"), () => action("draft", { to: "ombudsman" }), { class: "primary", disabled: off }));
    buttons.push(act(t("openPack"), openPack, { class: draft?.to === "ombudsman" || off ? "primary" : "" }));
    buttons.push(act(t("filed"), () => action("filed")));
  }
  return h("section", { class: "next", "aria-labelledby": "next-h" },
    h("h2", { id: "next-h" }, t("next"), lang === "hi" && h("span", { class: "muted small" }, ` ${t("stillEnglish")}`)),
    en("p", { class: "why" }, step.why),
    buttons.length > 0 && h("div", { class: "row" }, buttons),
    off && (kind === "check" || (kind === "review_letter" && draft?.to !== "insurer")) && h("p", { class: "muted" }, t("liveOff")),
    h("p", { class: "muted small" }, data.practiceDays ? t("practice", { date: niceDate(data.today) }) : t("today", { date: niceDate(data.today) })));
}

function letterText(paper) {
  const spots = [];
  (data.report?.reasons ?? []).forEach((r, i) => {
    if (r.reason.source.paper !== paper.id) return;
    const page = r.reason.source.page, at = findIn(paper.pages[page - 1] ?? "", r.reason.source);
    if (at >= 0) spots.push({ page, at, end: at + r.reason.source.quote.length, i });
  });
  return paper.pages.map((text, n) => {
    const out = [];
    let done = 0;
    for (const s of spots.filter((x) => x.page === n + 1).sort((a, b) => a.at - b.at)) {
      if (s.at < done) continue;
      const status = data.report.reasons[s.i].verdict.status;
      out.push(text.slice(done, s.at), h("a", {
        href: `#reason-${s.i + 1}`, class: `hl ${status}`, onclick: (e) => { e.preventDefault(); jump(`reason-${s.i + 1}`); document.getElementById(`reason-${s.i + 1}`)?.focus({ preventScroll: true }); },
      }, h("sup", {}, `${s.i + 1}`), text.slice(s.at, s.end), h("span", { class: "sr" }, ` (${t("reason", { n: s.i + 1 })}: ${t(status)})`)));
      done = s.end;
    }
    out.push(text.slice(done));
    return en("div", { class: "page-text" }, out);
  });
}

const finding = (f) => h("li", { class: f.rebutted ? "rebutted" : "" },
  en("p", {}, f.why), cite(f.source),
  f.rebutted && h("div", { class: "knock" }, h("p", {}, t("knocked")), cite(f.rebutted)));

// The best quote on each side is shown. The rest sit behind one opener.
function quotes(x, i) {
  const sides = [["helpsYou", "against_refusal"], ["helpsThem", "for_refusal"]].map(([key, side]) => [key, strongest(x.findings.filter((f) => f.side === side))]);
  const rest = sides.filter(([, list]) => list.length > 1);
  return [
    sides.map(([key, list]) => h("div", { class: `side ${key}` }, h("h4", {}, t(key)), list.length ? h("ul", {}, finding(list[0])) : h("p", { class: "muted" }, t("nothing")))),
    rest.length > 0 && opener(`q${i}`, t("showAll", { n: x.findings.length }), rest.map(([key, list]) => h("div", { class: `side ${key}` }, h("h4", {}, t(key)), h("ul", {}, list.slice(1).map(finding))))),
  ];
}

function reasons() {
  const letter = data.papers.find((p) => p.kind === "letter" && !p.id.startsWith("reply-"));
  if (!letter) return null;
  const r = data.report;
  return h("section", { "aria-labelledby": "reasons-h" },
    h("h2", { id: "reasons-h" }, t("reasonsTitle")),
    !r && h("p", { class: "muted" }, t("notChecked")),
    r && h("p", { class: "muted small" }, t("tapHint")),
    h("div", { class: "cols" },
      h("article", { class: "letterbox", "aria-label": t("theLetter"), tabindex: "0" },
        h("h3", {}, t("theLetter")), letterText(letter),
        button(t("open"), () => openPaper(letter.id), { class: "quiet" })),
      r && h("ol", { class: "reasons" }, r.reasons.map((x, i) => h("li", { id: `reason-${i + 1}`, tabindex: "-1", class: `reason ${x.verdict.status}` },
        h("div", { class: "reason-head" }, h("h3", {}, t("reason", { n: i + 1 })), h("span", { class: `status ${x.verdict.status}` }, t(x.verdict.status))),
        en("p", { class: "claim" }, x.reason.claim),
        en("p", {}, x.verdict.because),
        cite(x.reason.source),
        quotes(x, i))))),
    r?.calculations?.length > 0 && opener("worked", t("worked"),
      h("ul", {}, r.calculations.map((c) => h("li", {}, en("p", {}, c.text), opener(`c${c.what}`, t("showSources", { n: c.sources.length }), c.sources.map((s) => cite(s)))))), false, { class: "card" }));
}

function letter() {
  const d = data.draft;
  if (!d) return null;
  const key = d.id;
  if (form.draftId !== key) { form.draftId = key; form.subject = d.subject; form.body = d.body; form.unchecked = null; }
  const changed = () => form.subject !== d.subject || form.body !== d.body;
  const toInsurer = d.to === "insurer", isApproved = data.approved === d.id;
  const note = h("p", { class: "note", role: "status" });
  const words = () => ({ draftId: d.id, subject: form.subject, body: form.body });
  const mine = h("div", { class: "unchecked", role: "status" });
  const showMine = (list) => mine.replaceChildren(...(list.length ? [h("p", {}, h("strong", {}, t("unchecked"))), en("ul", {}, list.map((x) => h("li", {}, x)))] : []));
  // The server says which sentences are not the checked ones, a moment after typing stops.
  const findMine = () => {
    clearTimeout(form.wait);
    if (!changed()) return showMine(d.unchecked ?? []);
    const id = data.id;
    form.wait = setTimeout(async () => {
      try { const got = await post(`/api/cases/${id}/unchecked`, words()); if (data.id === id) { form.unchecked = got.unchecked; showMine(got.unchecked); } } catch { /* shown again on approval */ }
    }, 600);
  };
  showMine(changed() ? form.unchecked ?? [] : d.unchecked ?? []);
  const approveBtn = act(t("approve"), () => action("approve", words()), { class: "primary" });
  const sendBtn = act(t("send"), () => action("send", words()), { class: "primary" });
  const myselfBtn = act(t("myself"), () => action("sent-myself", words()));
  // Kept up to date while typing, without redrawing the box being typed in.
  const refresh = () => {
    const ch = changed();
    note.textContent = isApproved ? (ch ? t("changed") : t("approvedNote")) : ch ? t("edited") : "";
    note.classList.toggle("warn", ch);
    approveBtn.hidden = isApproved && !ch;
    sendBtn.hidden = myselfBtn.hidden = !isApproved || ch;
  };
  const area = h("textarea", { id: "body", rows: 16, lang: "en", value: form.body, oninput: (e) => { form.body = e.target.value; refresh(); findMine(); } });
  const box = h("section", { id: "letter", class: "card", "aria-labelledby": "letter-h" },
    h("h2", { id: "letter-h" }, t(toInsurer ? "letterTitle" : "ombTitle")),
    data.savedDraft && h("p", { class: "muted" }, t("savedLetter")),
    d.warning && en("p", { class: "banner" }, d.warning),
    h("label", { for: "subject" }, t("subject")),
    h("input", { id: "subject", lang: "en", value: form.subject, oninput: (e) => { form.subject = e.target.value; refresh(); findMine(); } }),
    h("label", { for: "body" }, t("letterText")), area, mine,
    h("details", {}, h("summary", {}, t("sources")), h("ul", { class: "lines" }, d.lines.map((l) => h("li", {}, en("p", {}, l.text),
      l.sources.map((s) => cite(s)), l.from === "record" && h("p", { class: "muted small" }, t("fromRecord")))))),
    d.problems.length > 0 && h("details", {}, h("summary", {}, t("removed", { n: d.problems.length })), h("ul", {}, d.problems.map((p) => en("li", {}, p)))),
    toInsurer ? [note, h("p", { class: "muted" }, t("testNote")), h("div", { class: "row" }, approveBtn, sendBtn, myselfBtn)]
      : h("div", { class: "row" },
      // A changed complaint is kept first, so the pack prints the family's words.
      act(t("openPack"), () => (changed() ? run(async () => { show(await post(`/api/cases/${data.id}/approve`, words())); pack = await call(`/api/cases/${data.id}/pack`); }) : openPack()), { class: "primary" })));
  if (toInsurer) refresh();
  return box;
}

function play() {
  if (!data.sent.length || data.status.filed || data.step.kind === "closed") return null;
  return h("section", { id: "play", class: "card", "aria-labelledby": "play-h" },
    h("h2", { id: "play-h" }, t("playTitle")),
    h("p", {}, t("playHint")),
    !data.ai && h("p", { class: "banner" }, data.sample?.savedReplies.length ? t("savedReply", { date: niceDate(info.samples.find((x) => x.key === data.sample.key).saved) }) : t("savedOnly")),
    h("fieldset", {}, h("legend", { class: "sr" }, t("playHint")),
      info.replies.map((r) => h("label", { class: "choice" },
        h("input", { type: "radio", name: "preset", checked: form.preset === r.id, disabled: !data.ai && !data.sample?.savedReplies.includes(r.id), onchange: () => { form.preset = r.id; form.reply = r.text; draw(); } }),
        h("span", {}, t(`reply_${r.id}`))))),
    h("label", { for: "reply" }, t("replyText")),
    h("textarea", { id: "reply", rows: 6, lang: "en", value: form.reply ?? "", oninput: (e) => { form.reply = e.target.value; } }),
    data.ai && info.dataNotice && h("p", { id: "reply-notice", class: "banner" }, t(info.dataNotice === "google" ? "noticeGoogle" : "noticeOther")),
    h("div", { class: "row" },
      act(t("receive"), () => { if (form.reply?.trim()) action("reply", { text: form.reply }); }, { class: "primary", "aria-describedby": data.ai && info.dataNotice ? "reply-notice" : undefined }),
      act(t("silence"), () => action("wait", { days: 31 }))));
}

function pay() {
  if (!data.status.saysPaid) return null;
  return h("section", { id: "pay", class: "card", "aria-labelledby": "pay-h" },
    h("h2", { id: "pay-h" }, t("payTitle")),
    h("label", { for: "amount" }, t("amount")),
    h("input", { id: "amount", type: "number", min: "1", inputmode: "numeric", value: form.amount ?? "", oninput: (e) => { form.amount = e.target.value; } }),
    h("div", { class: "row" },
      act(t("arrived"), () => action("payment", { arrived: true, amount: Number(form.amount) }), { class: "primary" }),
      act(t("notArrived"), () => action("payment", { arrived: false }))));
}

function record() {
  const s = data.status;
  return h("div", {},
    s.changes.map((c) => en("p", { class: "banner" }, c.note)),
    (s.complainedOn || s.claimed !== null) && h("section", { class: "card" }, h("h2", {}, t(s.complainedOn || s.window ? "dates" : "moneyTitle")),
      s.complainedOn && h("p", {}, t("complained", { date: niceDate(s.complainedOn) })),
      s.window && h("p", {}, t("window", { from: niceDate(s.window.from), until: niceDate(s.window.until) })),
      s.claimed !== null && h("p", {}, t("claimed", { a: money(s.claimed), b: money(s.paid), c: money(s.unpaid) }))),
    data.sent.length > 0 && h("section", { class: "card" }, h("h2", {}, t("inbox")),
      h("p", { class: "muted" }, t("testNote")),
      data.sent.map((m) => h("details", {}, h("summary", {}, `${niceDate(m.date)}: `, h("span", { lang: "en" }, m.subject)), en("div", { class: "page-text" }, m.body)))),
    data.sent.length > 0 && h("section", { class: "card" }, h("h2", {}, t("history")),
      h("ol", { class: "history" }, data.timeline.map((e) => h("li", {}, h("strong", {}, niceDate(e.date)), " ", h("span", { lang: "en" }, e.what))))));
}

function papers() {
  const body = data.papers.length ? h("ul", { class: "papers" }, data.papers.map((p) => h("li", {},
      h("div", {}, en("strong", {}, p.title), h("p", { class: "muted small" }, t(`k_${p.kind}`))),
      button(t("open"), () => openPaper(p.id), { class: "quiet", "aria-label": `${t("open")}: ${p.title}` })))) : h("p", { class: "muted" }, t("noPapers"));
  return data.sample
    ? opener("papers", `${t("papers")} (${data.papers.length})`, body, false, { class: "card", id: "papers" })
    : h("section", { class: "card", "aria-labelledby": "papers-h" }, h("h2", { id: "papers-h" }, t("papers")), body);
}

// A large photo is made smaller on the phone before it is sent.
async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1_500_000) return file;
  try {
    const img = await createImageBitmap(file), scale = Math.min(1, 2200 / Math.max(img.width, img.height));
    const c = h("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return (await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.85))) ?? file;
  } catch { return file; }
}

function addPaper() {
  const hasLetter = data.papers.some((p) => p.kind === "letter");
  const kinds = ["letter", "policy", "hospital", "family", "other"].filter((k) => k !== "letter" || !hasLetter);
  if (!kinds.includes(form.kind)) form.kind = kinds[0];
  const check = form.check;
  const read = () => run(async () => {
    form.readError = "";
    const file = form.file;
    if (!file && !form.text?.trim()) return;
    form.reading = true; draw();
    try {
      const body = file ? await shrink(file) : new Blob([form.text]);
      const got = await call("/api/read", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });
      // Typed text needs no second look. Everything read from a file is shown first.
      if (!file) await save(got.pages);
      else form.check = got;
    } finally { form.reading = false; }
  });
  const save = async (pages) => {
    const v = await post(`/api/cases/${data.id}/papers`, { kind: form.kind, pages, name: form.name, title: form.kind === "other" ? form.file?.name?.replace(/\.[^.]+$/, "") : undefined });
    form = { name: form.name };
    show(v);
  };
  const box = h("section", { id: "add", class: "card", "aria-labelledby": "add-h" },
    h("h2", { id: "add-h", class: data.sample && "sr" }, t("addTitle")),
    h("p", { class: "muted small" }, t("privacy")),
    !data.reader && h("p", { class: "muted small" }, t("readerOff")),
    check ? h("div", {},
      h("h3", {}, t("review")),
      (check.how === "photo" || check.how === "scan") && h("p", { class: "banner" }, t("fromPhoto")),
      check.pages.map((p, i) => [h("label", { for: `page-${i}` }, t("pageOf", { n: i + 1, all: check.pages.length })),
        h("textarea", { id: `page-${i}`, rows: 10, value: p, oninput: (e) => { check.pages[i] = e.target.value; } })]),
      h("div", { class: "row" },
        act(t("usePaper"), () => run(() => save(check.pages)), { class: "primary" }),
        act(t("cancel"), () => { form.check = null; form.file = null; draw(); })))
      : h("div", {},
        h("label", { for: "kind" }, t("kind")),
        h("select", { id: "kind", onchange: (e) => { form.kind = e.target.value; } }, kinds.map((k) => h("option", { value: k, selected: form.kind === k }, t(`k_${k}`)))),
        !data.sample && [h("label", { for: "name" }, t("name")),
          h("input", { id: "name", autocomplete: "off", value: form.name ?? "", oninput: (e) => { form.name = e.target.value; } })],
        h("label", { for: "file" }, t("file")),
        h("input", { id: "file", type: "file", accept: "application/pdf,image/jpeg,image/png,image/webp,text/plain", onchange: (e) => { form.file = e.target.files[0] ?? null; } }),
        h("label", { for: "text" }, t("orPaste")),
        h("textarea", { id: "text", rows: 5, value: form.text ?? "", oninput: (e) => { form.text = e.target.value; } }),
        info.dataNotice && h("p", { id: "data-notice", class: "banner" }, t(info.dataNotice === "google" ? "noticeGoogle" : "noticeOther")),
        h("div", { class: "row" }, act(form.reading ? t("reading") : t("readIt"), read, { class: "primary", "aria-describedby": info.dataNotice ? "data-notice" : undefined }))));
  return data.sample ? opener("add", t("addTitle"), box, false, { class: "add-opener" }) : box;
}

// ---------- ombudsman pack ----------
async function openPack() {
  await run(async () => { pack = await call(`/api/cases/${data.id}/pack`); });
  window.scrollTo(0, 0);
  document.getElementById("pack-h")?.focus();
}
function packPage() {
  const p = pack;
  return h("div", { class: "pack" },
    h("div", { class: "row noprint" },
      button(t("back"), () => { pack = null; draw(); }),
      button(t("print"), () => window.print(), { class: "primary" })),
    h("h1", { id: "pack-h", tabindex: "-1" }, t("packTitle")),
    data.sample?.invented && h("p", { class: "banner" }, t("invented")),
    !p.ready && h("p", { class: "banner" }, t("packNotReady"), " ", h("span", { lang: "en" }, p.notReady ?? "")),
    en("p", {}, p.filing),
    h("h2", {}, t("packComplaint")),
    p.complaint.body ? [en("p", {}, h("strong", {}, p.complaint.subject)), en("div", { class: "page-text", contenteditable: "plaintext-only", role: "textbox", "aria-multiline": "true", "aria-label": t("packComplaint") }, p.complaint.body)] : h("p", {}, "-"),
    p.complaint.unchecked?.length > 0 && h("div", { class: "unchecked noprint" }, h("p", {}, h("strong", {}, t("unchecked"))), en("ul", {}, p.complaint.unchecked.map((x) => h("li", {}, x)))),
    !/Signature/i.test(p.complaint.body) && h("p", { class: "sign" }, `${t("signature")}: ______________________`),
    h("h2", {}, t("packReasons")),
    en("ol", {}, p.reasons.map((r) => h("li", {}, h("p", {}, h("strong", {}, r.claim), ` ${t(r.status)}. ${r.because}`), h("p", {}, r.said),
      h("ul", {}, r.shows.map((s) => h("li", {}, `${s.side === "family" ? t("helpsYou") : t("helpsThem")}: ${s.paper}, ${t("page", { n: s.page })}: “${s.quote}”`)))))),
    h("h2", {}, t("packTimeline")),
    en("ul", {}, p.timeline.map((e) => h("li", {}, h("strong", {}, niceDate(e.date)), ` ${e.what}`))),
    h("h2", {}, t("packPapers")),
    en("ol", {}, p.papers.map((x) => h("li", {}, `${x.title} (${x.pages})`))),
    h("h2", {}, t("packMissing")),
    en("ul", {}, p.missing.map((m) => h("li", {}, m))));
}

function draw() {
  if (!info) return;
  document.documentElement.lang = lang;
  for (const e of document.querySelectorAll("[data-t]")) e.textContent = t(e.dataset.t);
  document.getElementById("hi-note").hidden = lang !== "hi";
  document.getElementById("lang").textContent = lang === "hi" ? "English" : "हिन्दी";
  const focused = document.activeElement?.id, at = document.activeElement?.selectionStart, y = window.scrollY;
  const errorBox = error && h("p", { id: "error", class: "error", role: "alert", lang: "en" }, error);
  if (!data) app.replaceChildren(...[errorBox || h("p", {}, t("loading"))]);
  else if (pack) app.replaceChildren(packPage());
  else {
    const own = !data.sample;
    app.replaceChildren(...[
      chooser(),
      notice && h("p", { class: "banner" }, notice),
      about(), hero(), strip(), nextCard(), dateCard(), errorBox, jobBox(),
      own && !data.papers.some((p) => p.kind === "letter") && addPaper(),
      pay(), reasons(), letter(), play(), record(), papers(),
      !(own && !data.papers.some((p) => p.kind === "letter")) && addPaper(),
      h("p", { class: "end" }, act(t("del"), remove, { class: "danger" })),
    ].filter(Boolean));
  }
  if (focused) {
    const el = document.getElementById(focused);
    if (el && el !== app) { el.focus({ preventScroll: true }); if (typeof at === "number" && el.setSelectionRange) try { el.setSelectionRange(at, at); } catch { /* not a text box */ } }
  }
  window.scrollTo(0, y);
  // On a narrow screen the examples sit in one row, so the chosen one is brought into sight.
  const row = app.querySelector(".chooser"), chosen = row?.querySelector("[aria-current]");
  if (chosen) row.scrollLeft = chosen.offsetLeft - row.offsetLeft - 12;
}

function remove() {
  if (!confirm(t("delAsk"))) return;
  run(async () => {
    await call(`/api/cases/${data.id}`, { method: "DELETE" });
    if (!data.sample) store("own", "");
    store("case", ""); data = null; form = {}; pack = null;
    const v = await post("/api/cases", info.samples[0] ? { sample: info.samples[0].key } : {});
    show(v); notice = t("deleted"); say.textContent = notice; window.scrollTo(0, 0);
  });
}

document.getElementById("lang").addEventListener("click", () => {
  lang = lang === "hi" ? "en" : "hi";
  localStorage.setItem("lang", lang);
  draw();
});

(async () => {
  try {
    info = await call("/api/start");
    const id = sessionStorage.getItem("case");
    if (id) {
      try { return show(await call(`/api/cases/${id}`)); } catch { store("case", ""); }
    }
    await openSample(info.samples[0]?.key);
  } catch (e) { app.replaceChildren(h("p", { class: "error", role: "alert" }, e.message)); }
})();
