import { laptopSlotHTML } from '../components/laptop3d.js';
import { ICONS, MARK } from '../icons.js';
import { esc, waLink } from '../utils.js';
import { store, visibleLaptops } from '../state.js';

export function heroHTML() {
  const s = store();
  const laptops = visibleLaptops();
  return `<section class="hero" aria-labelledby="home-title">
    <div class="hi">
      <div>
        <span class="pill" dir="rtl" lang="ar">${esc(s.slogan)}</span>
        <h1 id="home-title">${MARK}<span>${esc(s.name)}</span></h1>
        <div class="row">
          <button type="button" class="btn primary" data-action="open-chat">${ICONS.spark} Chat with Robin</button>
          <button type="button" class="btn ghost" data-action="scroll-shop">Browse devices</button>
          <a class="btn wa" href="${esc(waLink(s.whatsapp, 'مرحباً 👋 عايز أستفسر عن لابتوب'))}" target="_blank" rel="noopener">${ICONS.wa} WhatsApp</a>
        </div>
      </div>
      <div class="hv">
        ${laptopSlotHTML()}
        <div class="fl a">${ICONS.check} Full specifications</div>
        <div class="fl b">${ICONS.spark} Picked by Robin</div>
      </div>
    </div>
  </section>`;
}
