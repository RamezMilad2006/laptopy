import { ApiError, streamChat } from '../api.js';
import { onClick, onSubmit } from '../events.js';
import { ICONS, ROBOT } from '../icons.js';
import { $, $$, esc, money, richText, waLink } from '../utils.js';
import { state, store, visibleLaptops } from '../state.js';
import { compareButtonHTML, orderLinkHTML } from './laptopCard.js';
import { laptopVisual } from './laptopArt.js';
import { modelName } from '/shared/model-name.js';

const STORAGE_KEY = 'laptopy-robin';
const ROBIN_TIP = 'أنا روبن وموجود هنا لمساعدتك';
const MAX_HISTORY = 12;
const QUICK = [
  'Laptop for study and browsing under 10,000 EGP',
  'Laptop for gaming',
  'Laptop for design and editing',
];
const chat = { open: false, busy: false, messages: [], rendered: 0 };

const greetingText = () =>
  `أهلاً بيك! أنا **روبن**، خبير اللابتوبات في **${store().name}**. قولي **ميزانيتك** وهتستخدم اللابتوب في إيه (دراسة، برمجة، جيمنج، تصميم، شغل...) وأنا هرشحلك أنسب لابتوب من اللي عندنا.`;

/** Arabic first, with the English line in its own left-to-right block so punctuation stays correct. */
const greetingHTML = () =>
  `<div class="m a" dir="auto"><div class="txt">${richText(greetingText())}<div dir="ltr" class="en">You can also chat with me in English.</div></div></div>`;

const WA_TIP = 'كلمنا على واتساب';
/**
 * The owner wants both lines written out, one character at a time, starting together: the two bubbles are a pair
 * and they type as a pair. Both fade in on the same transition first (see .fabs-tips-in), then fill.
 * Reduced motion gets the finished lines with no typing.
 */
function showTips() {
  const robin = document.querySelector('.fab .tip');
  const wa = document.querySelector('.wfab .tip');
  const start = () => requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('fabs-tips-in')));
  if (!robin || reducedMotion()) {
    if (robin) robin.textContent = ROBIN_TIP;
    if (wa) wa.textContent = WA_TIP;
    start();
    return;
  }
  robin.textContent = '';
  if (wa) wa.textContent = '';
  start();
  let i = 0;
  const step = () => {
    i += 1;
    robin.textContent = ROBIN_TIP.slice(0, i);
    if (wa) wa.textContent = WA_TIP.slice(0, i);
    if (i < Math.max(ROBIN_TIP.length, WA_TIP.length)) setTimeout(step, 55);
  };
  setTimeout(step, 350);
}

function save() {
  try {
    const keep = chat.messages.filter((m) => !m.pending).slice(-20).map(({ role, content, mode, devices }) => ({ role, content, mode, ...(devices ? { devices } : {}) }));
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(keep));
  } catch { /* storage unavailable (private mode): the chat still works */ }
}

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    if (Array.isArray(saved)) chat.messages = saved.filter((m) => m && typeof m.content === 'string' && ['user', 'assistant'].includes(m.role));
  } catch { /* ignore corrupted data */ }
}

/**
 * Devices named in Robin's answer, as small cards with Compare / Order buttons.
 * A model can exist in several versions (different specs and prices), so a card is only shown for the version
 * whose price appears in the answer (or the cheapest one when no price is mentioned); at most three cards.
 */
function suggestionsHTML(text) {
  const cur = store().currency;
  const byModel = new Map();
  for (const l of visibleLaptops()) {
    if (!text.includes(l.model)) continue;
    const key = `${l.brand}|${l.model}|${l.type}`;
    byModel.set(key, [...(byModel.get(key) ?? []), l]);
  }
  const mentionsPrice = (l) => [l.price.toLocaleString('en-US'), String(l.price)].some((p) => text.includes(p));
  const picked = [...byModel.values()]
    .map((versions) => versions.find(mentionsPrice) ?? [...versions].sort((a, b) => a.price - b.price)[0])
    .slice(0, 3);
  return picked
    .map((l) => `<div class="mini"><span><b>${esc(l.brand)} ${esc(modelName(l))}</b><br>${esc([l.cpu, l.ram, l.storage].filter(Boolean).join(' · '))}<br>${money(l.price, cur)}</span>
      <span class="acts">${compareButtonHTML(l.id, 'btn small cmpb')}${orderLinkHTML(l, 'btn small wa', 'Order')}<a class="btn small" href="#laptop/${encodeURIComponent(l.id)}">Details</a></span></div>`)
    .join('');
}

/**
 * Device cards for one Robin answer. The list comes from the server (src/services/reply-devices.js), which matched
 * the names in the answer against our own catalogue rows, so every card here is a real device with a real id.
 * The image and the two buttons are the ones the rest of the site uses: Order on WhatsApp carries the store number
 * and the compare button is the same toggle the grid uses, so a device can be pushed into the tray from the chat.
 */
function devicesHTML(devices) {
  const cur = store().currency;
  const cards = devices.map((l) => {
    // memory and storage only: the CPU name is long enough to be cut off on a 390-wide chat card
    const specs = [l.ram, l.storage].filter(Boolean).join(' · ');
    const name = `${l.brand ? `${l.brand} ` : ''}${modelName(l)}`;
    return `<article class="rcard">
      <a class="rcard-main" href="#laptop/${encodeURIComponent(l.id)}" aria-label="${esc(name)}: full details">
        <span class="rcard-pic">${laptopVisual(l)}</span>
        <span class="rcard-txt" dir="ltr"><b>${esc(name)}</b><span>${esc(specs)}</span><em>${money(l.price, cur)}</em></span>
      </a>
      <span class="rcard-acts">${orderLinkHTML(l, 'btn wa rcard-wa', 'Order on WhatsApp')}${compareButtonHTML(l.id, 'btn rcard-cmp')}</span>
    </article>`;
  }).join('');
  return `<div class="rcards" aria-label="Devices in this answer">${cards}</div>`;
}

function bubbleHTML(m, animate) {
  const mine = m.role === 'user';
  const body = m.content ? richText(m.content) : '<span class="dots" role="status" aria-label="Robin is typing"><i></i><i></i><i></i></span>';
  const extra = mine || m.pending ? '' : (Array.isArray(m.devices) && m.devices.length ? devicesHTML(m.devices) : suggestionsHTML(m.content));
  const note = m.mode === 'local' && state.config.aiEnabled && !mine ? '<div class="note">Instant suggestions (the AI assistant is busy right now).</div>' : '';
  return `<div class="m ${mine ? 'u' : 'a'}${animate ? ' pp' : ''}" dir="auto"><div class="txt">${body}</div>${extra ? `<div class="mc">${extra}</div>` : ''}${note}</div>`;
}

function renderMessages() {
  const box = $('#chat');
  const fresh = chat.messages.length > chat.rendered;
  chat.rendered = chat.messages.length;
  const hasUser = chat.messages.some((m) => m.role === 'user');
  box.innerHTML =
    greetingHTML() +
    chat.messages.map((m, i) => bubbleHTML(m, fresh && i >= chat.messages.length - 2)).join('') +
    (hasUser ? '' : `<div class="qk" aria-label="Suggested questions">${QUICK.map((t) => `<button type="button" data-action="chat-quick" data-text="${esc(t)}" dir="auto">${esc(t)}</button>`).join('')}</div>`);
  box.scrollTop = box.scrollHeight;
}

/** While Robin is typing: update only the last bubble (no full re-render, no flicker). */
function updateLastBubble() {
  const bubble = $$('#chat .m').at(-1);
  const last = chat.messages.at(-1);
  if (!bubble || !last) return;
  bubble.querySelector('.txt').innerHTML = last.content ? richText(last.content) : '';
  const box = $('#chat');
  box.scrollTop = box.scrollHeight;
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Typewriter effect: whatever arrives from the server (even all at once) is revealed gradually.
 * It speeds up when a lot of text is waiting, so a long answer never lags far behind.
 */
function createTypewriter(reply) {
  let target = '';
  let shown = 0;
  let timer = null;
  let onDrained = null;
  const tick = () => {
    const waiting = target.length - shown;
    if (waiting <= 0) {
      clearInterval(timer);
      timer = null;
      onDrained?.();
      onDrained = null;
      return;
    }
    shown = Math.min(target.length, shown + Math.max(1, Math.ceil(waiting / 50)));
    if (/[\uD800-\uDBFF]/.test(target[shown - 1] ?? '')) shown = Math.min(target.length, shown + 1); // never split an emoji
    reply.content = target.slice(0, shown);
    updateLastBubble();
  };
  return {
    push(text) {
      target += text;
      if (reduceMotion()) {
        shown = target.length;
        reply.content = target;
        updateLastBubble();
      } else if (!timer) timer = setInterval(tick, 18);
    },
    /** Resolves once everything received so far has been shown. */
    done: () => new Promise((resolve) => (shown >= target.length ? resolve() : (onDrained = resolve))),
    get text() {
      return target;
    },
  };
}

async function send(text) {
  if (chat.busy || !text.trim()) return;
  chat.busy = true;
  chat.messages.push({ role: 'user', content: text.trim() });
  const reply = { role: 'assistant', content: '', pending: true };
  chat.messages.push(reply);
  renderMessages();
  $('#chat-send').disabled = true;

  const history = chat.messages
    .filter((m) => !m.pending)
    .slice(-MAX_HISTORY)
    .map(({ role, content }) => ({ role, content: content.slice(0, 3500) }));

  const typer = createTypewriter(reply);
  try {
    const result = await streamChat(history, { onDelta: (delta) => typer.push(delta) });
    reply.mode = result.mode;
    if (Array.isArray(result.devices) && result.devices.length) reply.devices = result.devices;
  } catch (err) {
    if (!typer.text) {
      // Robin answers from the server, so with no connection he says so calmly instead of spinning or erroring.
      // Everything else in the app keeps working from the offline copy.
      const offline = !navigator.onLine || !(err instanceof ApiError);
      if (offline) {
        typer.push('روبن محتاج نت.\nRobin needs a connection to answer. The catalogue still works offline.');
        reply.retry = text.trim();
      } else {
        typer.push(err.status === 429 ? err.message : 'ماقدرتش أرد دلوقتي، جرّب تاني بعد شوية.\nSorry, I could not answer right now. Please try again.');
      }
    }
  }
  await typer.done();
  reply.content = typer.text;
  delete reply.pending;
  chat.busy = false;
  $('#chat-send').disabled = false;
  save();
  renderMessages();
  $('#chat-input').focus();
}

const MORPH_MS = 300;
const MORPH_EASE = 'cubic-bezier(0.2, 1.12, 0.3, 1)'; // quick, with a little weight at the end
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Where the ball is, relative to where the panel will be: the transform that turns one into the other. */
function ballToPanel(fab, panel) {
  const a = fab.getBoundingClientRect();
  const b = panel.getBoundingClientRect();
  const sx = Math.max(a.width / b.width, 0.04);
  const sy = Math.max(a.height / b.height, 0.04);
  const dx = a.left + a.width / 2 - (b.left + b.width / 2);
  const dy = a.top + a.height / 2 - (b.top + b.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
}

/**
 * The ball travels to the middle and opens out into the window (and back again on close).
 * Motion is skipped entirely for prefers-reduced-motion: the window just appears.
 */
function morph(panel, fab, direction) {
  if (reducedMotion()) {
    panel.classList.remove('flying');
    panel.style.cssText = '';
    return;
  }
  const fromBall = ballToPanel(fab, panel);
  if (direction === 'open') {
    panel.classList.add('flying');
    panel.style.transition = 'none';
    panel.style.transform = fromBall;
    panel.style.borderRadius = '999px';
    panel.style.opacity = '0.6';
    void panel.offsetWidth; // commit the start state before releasing it
    panel.style.transition = `transform ${MORPH_MS}ms ${MORPH_EASE}, border-radius ${MORPH_MS}ms ${MORPH_EASE}, opacity 140ms linear`;
    panel.style.transform = 'translate(0, 0) scale(1, 1)';
    panel.style.borderRadius = '';
    panel.style.opacity = '1';
    // the contents appear once the shape has finished travelling: their first paint (text, chips, input)
    // used to land in the middle of the transform and cost a frame
    setTimeout(() => panel.classList.remove('flying'), MORPH_MS);
    setTimeout(() => { panel.style.transition = ''; panel.style.transform = ''; }, MORPH_MS + 60);
  } else {
    panel.style.transition = `transform ${MORPH_MS}ms ${MORPH_EASE}, border-radius ${MORPH_MS}ms ${MORPH_EASE}, opacity 160ms linear`;
    panel.style.transform = fromBall;
    panel.style.borderRadius = '999px';
    panel.style.opacity = '0.5';
    setTimeout(() => {
      panel.classList.remove('show');
      panel.style.cssText = '';
      fab.focus();
    }, MORPH_MS);
  }
}

export function openChat() {
  chat.open = true;
  const panel = $('#panel');
  const fab = $('#fab');
  panel.classList.add('show');
  panel.classList.remove('anim');
  morph(panel, fab, 'open');
  // the ball stays for the first moment of the flight, so the eye sees it become the window
  setTimeout(() => fab.classList.add('hide'), 90);
  document.body.classList.add('chat-open');
  fab.setAttribute('aria-expanded', 'true');
  $('#chat').scrollTop = $('#chat').scrollHeight;
  setTimeout(() => $('#chat-input').focus(), 120);
}

export function closeChat() {
  chat.open = false;
  const panel = $('#panel');
  const fab = $('#fab');
  panel.classList.remove('anim');
  // the ball has to be measurable before the window can collapse back onto it
  fab.classList.remove('hide');
  document.body.classList.remove('chat-open');
  fab.setAttribute('aria-expanded', 'false');
  morph(panel, fab, 'close');
}

/** Opens the chat and sends a question (used by "Ask Robin about this laptop"). */
export function askRobin(text) {
  openChat();
  return send(text);
}

/** Builds the Robin chat window and the floating buttons. */
export function initChat() {
  load();
  const s = store();
  $('#bot').innerHTML = `
    <a class="wfab" href="${esc(waLink(s.whatsapp, 'مرحباً 👋'))}" target="_blank" rel="noopener" aria-label="Chat with the team on WhatsApp">${ICONS.wa}<span class="tip" dir="rtl" lang="ar">كلمنا على واتساب</span></a>
    <button type="button" class="fab" id="fab" data-action="open-chat" aria-haspopup="dialog" aria-expanded="false" aria-label="Chat with Robin, our AI laptop expert">
      <span class="pulse"></span>${ROBOT}<span class="tip" dir="rtl" lang="ar"></span>
    </button>
    <section class="panel" id="panel" role="dialog" aria-label="Chat with Robin">
      <div class="ph">
        <div class="av">${ROBOT}</div>
        <div><b>Robin</b><div class="st">Online · عربي / English</div></div>
        <button type="button" data-action="close-chat" aria-label="Close chat">${ICONS.close}</button>
      </div>
      <div class="chat" id="chat" aria-live="polite"></div>
      <form class="pf" data-submit="chat-send">
        <input id="chat-input" name="text" dir="auto" autocomplete="off" maxlength="500" placeholder="اكتب ميزانيتك واستخدامك… / Type here" aria-label="Your message">
        <button type="submit" id="chat-send" aria-label="Send message">${ICONS.send}</button>
      </form>
      <a class="wl" href="${esc(waLink(s.whatsapp))}" target="_blank" rel="noopener">${ICONS.wa} Prefer to talk to our team? WhatsApp us</a>
    </section>`;
  renderMessages();
  showTips();

  onClick('open-chat', openChat);
  onClick('close-chat', closeChat);
  onClick('chat-quick', (el) => send(el.dataset.text));
  onSubmit('chat-send', (form) => {
    const input = form.elements.text;
    const text = input.value;
    input.value = '';
    send(text);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chat.open) closeChat();
  });
}
