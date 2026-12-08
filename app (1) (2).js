(() => {
  'use strict';
  const CFG = window.APP_CONFIG;
  const $ = (id) => document.getElementById(id);
  const DEFAULT_SETTINGS = { ads_whatsapp: '963938768965' };
  const state = {
    data: {},
    settings: { ...DEFAULT_SETTINGS },
    neighborhoods: [],
    pharmacyRows: [],
    emergencyRows: [],
    ads: [],
    deferredInstall: null,
    swRegistration: null,
    lastRefresh: 0,
    activeView: 'home',
    activeSubview: 'emergency',
    installPromptShown: false,
    lastError: '',
    dataSource: 'none',
    pharmacyDate: '',
    pharmacyShift: 'day',
    pharmacyManual: false,
    pharmacyManualDate: ''
  };

  const text = (value, fallback = '') =>
    value == null || String(value).trim() === '' ? fallback : String(value).trim();

  const bool = (value) =>
    ['true', '1', 'yes', 'نعم', 'active', 'فعال'].includes(String(value ?? '').trim().toLowerCase());

  const escapeURL = (raw, allowed = ['https:', 'http:']) => {
    const cleaned = text(raw);
    if (!cleaned) return '';
    try {
      const u = new URL(cleaned);
      return allowed.includes(u.protocol) ? u.href : '';
    } catch {
      return '';
    }
  };

  const normalizeDigits = (raw) =>
    String(raw ?? '')
      .replace(/[٠-٩]/g, (d) => '0123456789'['٠١٢٣٤٥٦٧٨٩'.indexOf(d)])
      .replace(/[۰-۹]/g, (d) => '0123456789'['۰۱۲۳۴۵۶۷۸۹'.indexOf(d)]);

  const phoneURL = (raw) => {
    const p = normalizeDigits(raw).replace(/[\s()-]/g, '');
    return /^\+?[0-9]{5,18}$/.test(p) ? `tel:${p}` : '';
  };

  const normalizeWhatsApp = (raw) => {
    let wa = normalizeDigits(raw).replace(/[^0-9]/g, '');
    if (wa.startsWith('00')) wa = wa.slice(2);
    return /^[1-9][0-9]{7,14}$/.test(wa) ? wa : '';
  };

  const safeDate = (value) => {
    const s = normalizeDigits(String(value ?? '').trim());
    if (!s) return null;
    const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1, 6).map((v) => (v === undefined ? 0 : Number(v)));
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
    return { y, mo, d, h, mi };
  };

  const damascusOffset = (date) => {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: CFG.TIME_ZONE,
      timeZoneName: 'shortOffset'
    });
    const part = fmt.formatToParts(date).find((p) => p.type === 'timeZoneName')?.value || 'GMT+3';
    const m = part.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
    if (!m) return 180;
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
  };

  const damascusDateToEpoch = (p) => {
    if (!p || typeof p.y !== 'number') return NaN;
    const utc = Date.UTC(p.y, p.mo - 1, p.d, p.h || 0, p.mi || 0);
    let guess = utc - damascusOffset(new Date(utc)) * 60000;
    guess = utc - damascusOffset(new Date(guess)) * 60000;
    return guess;
  };

  const fmtDate = (epoch) => {
    if (!Number.isFinite(epoch)) return 'غير محدد';
    const date = new Intl.DateTimeFormat('ar-SY', {
      timeZone: CFG.TIME_ZONE, weekday: 'long', month: 'long', day: 'numeric'
    }).format(new Date(epoch));
    const parts = new Intl.DateTimeFormat('ar-SY', {
      timeZone: CFG.TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: true
    }).formatToParts(new Date(epoch));
    const get = (type) => parts.find((part) => part.type === type)?.value || '';
    const period = /م/.test(get('dayPeriod')) ? 'مساءً' : 'صباحاً';
    return `${date} · الساعة ${get('hour')}:${get('minute')} ${period}`;
  };

  const fmtRelative = (epoch) => {
    const now = Date.now();
    const diff = epoch - now;
    if (diff <= 0) return 'الموعد انتهى';
    const mins = Math.floor(diff / 60000);
    const days = Math.floor(mins / 1440);
    const hours = Math.floor((mins % 1440) / 60);
    const rest = mins % 60;
    if (days > 0) return `بعد ${days} يوم${hours ? ` و${hours} ساعة` : ''}`;
    if (hours > 0) return `بعد ${hours} ساعة${rest ? ` و${rest} دقيقة` : ''}`;
    return `بعد ${Math.max(1, rest)} دقيقة`;
  };

  function humanClock(raw) {
    const m = normalizeDigits(String(raw || '').trim()).match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return 'وقت غير محدد';
    const h = Number(m[1]), minute = Number(m[2]);
    const period = h < 12 ? 'صباحاً' : h < 17 ? 'ظهراً' : 'مساءً';
    const hour12 = h % 12 || 12;
    const words = ['الثانية عشرة','الواحدة','الثانية','الثالثة','الرابعة','الخامسة','السادسة','السابعة','الثامنة','التاسعة','العاشرة','الحادية عشرة'];
    const hourText = words[hour12 % 12];
    const minuteText = minute ? ` و${minute} دقيقة` : '';
    return `${hourText}${minuteText} ${period}`;
  }

  function humanShiftTimes(r) {
    const start = humanClock(r.start_time);
    const end = humanClock(r.end_time);
    const times = getPharmacyTimes(r);
    const crossesMidnight = !!times && (() => {
      const startParts = normalizeDigits(String(r.start_time || '')).split(':').map(Number);
      const endParts = normalizeDigits(String(r.end_time || '')).split(':').map(Number);
      return endParts[0] * 60 + endParts[1] <= startParts[0] * 60 + startParts[1];
    })();
    return { start, end: crossesMidnight ? `${end.replace(/ صباحاً$/, '')} بعد منتصف الليل` : end, crossesMidnight };
  }

  function logTelemetry(source, raw, extra = {}) {
    try {
      const timeStr = state.lastRefresh ? fmtDate(state.lastRefresh) : 'الآن';
      console.groupCollapsed(`[خدمات جيرود | Telemetry] المصدر: ${source} | الوقت: ${timeStr}`);
      console.log('مصدر البيانات:', source);
      console.log('وقت آخر مزامنة:', timeStr);
      const counts = {};
      (CFG.DATA_TABS || []).forEach((tab) => {
        counts[tab] = Array.isArray(raw?.[tab]) ? raw[tab].length : 0;
      });
      console.table(counts);
      if (extra.rejectedAds?.length) {
        console.warn('إعلانات مستبعدة بسبب شروط الفلترة:', extra.rejectedAds);
      }
      if (extra.error) {
        console.error('تفاصيل الخطأ:', extra.error);
      }
      console.groupEnd();
    } catch {}
  }

  function parseCSV(csv) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    csv = String(csv ?? '').replace(/^\uFEFF/, '');
    for (let i = 0; i < csv.length; i++) {
      const c = csv[i];
      if (quoted) {
        if (c === '"' && csv[i + 1] === '"') {
          field += '"';
          i++;
        } else if (c === '"') {
          quoted = false;
        } else {
          field += c;
        }
      } else {
        if (c === '"' && field === '') {
          quoted = true;
        } else if (c === ',') {
          row.push(field);
          field = '';
        } else if (c === '\n') {
          row.push(field.replace(/\r$/, ''));
          if (row.some((v) => v.trim() !== '')) rows.push(row);
          row = [];
          field = '';
        } else {
          field += c;
        }
      }
    }
    row.push(field.replace(/\r$/, ''));
    if (row.some((v) => v.trim() !== '')) rows.push(row);
    if (!rows.length) return [];
    const headers = rows.shift().map((h) => h.trim());
    return rows.map((cols) => {
      const o = {};
      headers.forEach((h, i) => {
        o[h] = cols[i] ?? '';
      });
      return o;
    });
  }

  async function fetchTab(tab) {
    const bust = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(CFG.SHEET_ID)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}&t=${bust}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CFG.FETCH_TIMEOUT_MS);
    try {
      const r = await fetch(url, {
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const csv = await r.text();
      if (/<!doctype html|<html/i.test(csv.slice(0, 500))) {
        throw new Error('الشيت مقيد: اجعل المشاركة "أي شخص لديه الرابط" وانشره على الويب');
      }
      return parseCSV(csv);
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchAll() {
    if (CFG.GAS_URL) {
      const bust = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const sep = CFG.GAS_URL.includes('?') ? '&' : '?';
      const r = await fetch(`${CFG.GAS_URL}${sep}t=${bust}`, { cache: 'no-store' });
      if (r.ok) {
        const json = await r.json();
        if (json && typeof json === 'object') return json;
      }
    }
    if (!CFG.SHEET_ID || CFG.SHEET_ID.includes('PUT_')) {
      throw new Error('لم يتم إعداد مصدر Google Sheets');
    }
    const settled = await Promise.allSettled(
      CFG.DATA_TABS.map(async (tab) => [tab, await fetchTab(tab)])
    );
    const fulfilled = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
    if (!fulfilled.length) {
      const firstErr =
        settled.find((s) => s.status === 'rejected')?.reason?.message ||
        'تعذر الاتصال بـ Google Sheets (تحقق من CORS أو صلاحية الشيت)';
      throw new Error(firstErr);
    }
    const result = {};
    CFG.DATA_TABS.forEach((t) => {
      result[t] = [];
    });
    fulfilled.forEach(([tab, rows]) => {
      result[tab] = rows;
    });
    return result;
  }

  function getSettings(rows) {
    const out = { ...DEFAULT_SETTINGS };
    (rows || []).forEach((r) => {
      const k = text(r.key);
      if (k && r.value != null && String(r.value).trim() !== '') {
        out[k] = String(r.value).trim();
      }
    });
    return out;
  }

  function validateAndApply(raw, sourceLabel = 'Google Sheets') {
    const settings = getSettings(raw.Settings);
    state.settings = settings;
    state.data = raw;
    state.dataSource = sourceLabel;

    state.neighborhoods = (raw.Neighborhoods || [])
      .filter((r) => text(r.name) && bool(r.active))
      .sort((a, b) => (Number(a.sort_order) || 999) - (Number(b.sort_order) || 999))
      .map((r) => text(r.name));

    if (!state.neighborhoods.length && Array.isArray(raw.Water)) {
      const inferred = new Set();
      raw.Water.forEach((r) => {
        if (text(r.neighborhood)) inferred.add(text(r.neighborhood));
      });
      state.neighborhoods = Array.from(inferred);
    }

    state.pharmacyRows = (raw.Pharmacies || []).filter((r) => text(r.name) && bool(r.active));
    state.emergencyRows = (raw.Emergency || []).filter(
      (r) => text(r.name) && bool(r.active) && text(r.phone)
    );
    state.ads = (raw.Ads || []).filter((r) => bool(r.active));

    applySettings();
    renderAll();
  }

  function applySettings() {
    const s = state.settings;
    document.title = text(s.app_name, 'خدمات جيرود');
    if ($('app-name')) $('app-name').textContent = text(s.app_name, 'خدمات جيرود');
    if ($('welcome-message'))
      $('welcome-message').textContent = text(s.welcome_message, 'أخبار وخدمات أهل جيرود، أولاً بأول');
    if ($('install-title'))
      $('install-title').textContent = text(
        s.install_prompt_title,
        'هل تريد إضافة خدمات جيرود إلى الشاشة الرئيسية؟'
      );
    if ($('install-copy'))
      $('install-copy').textContent = text(
        s.install_prompt_copy,
        'افتح التطبيق بسرعة من شاشة هاتفك.'
      );
    if ($('install-accept'))
      $('install-accept').textContent = text(s.install_prompt_add, 'إضافة إلى الشاشة الرئيسية');
    if ($('install-dismiss'))
      $('install-dismiss').textContent = text(s.install_prompt_later, 'ليس الآن');
    const logo = escapeURL(s.logo_url);
    if (logo && $('app-logo')) $('app-logo').src = logo;
    document.documentElement.style.setProperty('--primary', document.documentElement.getAttribute('data-theme') === 'dark' ? '#16A36A' : '#0E6B47');
  }

  function currentNeighborhood() {
    const saved = localStorage.getItem('jeroud-neighborhood');
    if (saved && state.neighborhoods.includes(saved)) return saved;
    return state.neighborhoods[0] || saved || '';
  }

  const norm = (s) => String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().trim();

  function nbSaved() {
    const s = localStorage.getItem('jeroud-neighborhood');
    return s && (!state.neighborhoods.length || state.neighborhoods.includes(s)) ? s : '';
  }

  const rvIO = 'IntersectionObserver' in window
    ? new IntersectionObserver((es) => es.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target;
        rvIO.unobserve(el);
        el.classList.add('in');
        setTimeout(() => el.classList.remove('rv', 'rv-l', 'in'), 800);
      }), { threshold: 0.1, rootMargin: '0px 0px -5% 0px' })
    : null;

  function reveal() {
    if (!rvIO || (state.rvCalls = (state.rvCalls || 0) + 1) > 3) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    document.querySelectorAll('main .panel, #pharmacy-list > *, #emergency-list > *, #home-pharmacies > *, #home-emergency > *').forEach((el) => {
      if (el.dataset.rv) return;
      el.dataset.rv = '1';
      el.classList.add('rv');
      if (Array.prototype.indexOf.call(el.parentElement.children, el) % 2) el.classList.add('rv-l');
      rvIO.observe(el);
    });
  }

  function openPicker(first) {
    if ($('nb-sheet') || !state.neighborhoods.length) return;
    const wrap = create('div', 'nb-sheet');
    wrap.id = 'nb-sheet';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    const card = create('div', 'nb-card');
    const input = create('input', 'field');
    input.type = 'search';
    input.placeholder = 'اكتب اسم حارتك أو حيك...';
    input.setAttribute('aria-label', 'ابحث عن حيك');
    input.autocomplete = 'off';
    const list = create('div', 'nb-list');
    const paint = () => {
      const q = norm(input.value);
      const hits = state.neighborhoods.filter((n) => !q || norm(n).includes(q));
      list.replaceChildren();
      if (!hits.length) list.append(create('p', 'muted', 'لا يوجد حي بهذا الاسم.'));
      hits.forEach((n) => {
        const b = create('button', 'nb-item', n);
        b.type = 'button';
        b.addEventListener('click', () => {
          const firstTime = !localStorage.getItem('jeroud-neighborhood');
          localStorage.setItem('jeroud-neighborhood', n);
          wrap.remove();
          renderAll();
          if (firstTime) document.dispatchEvent(new CustomEvent('jyr:nb-chosen'));
        });
        list.append(b);
      });
    };
    input.addEventListener('input', paint);
    paint();
    card.append(create('h2', '', first ? 'اختر حيك' : 'تغيير الحي'), input, list);
    if (!first) {
      const c = create('button', 'secondary-button', 'إلغاء');
      c.type = 'button';
      c.addEventListener('click', () => wrap.remove());
      card.append(c);
    }
    wrap.append(card);
    document.body.append(wrap);
    input.focus();
  }

  function create(tag, cls, content) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (content !== undefined) el.textContent = content;
    return el;
  }

  function empty(container, msg) {
    if (container) container.replaceChildren(create('div', 'empty-state', msg));
  }

  function renderWater(container, neighborhood) {
    if (!container) return;
    if (!Object.keys(state.data).length && !state.lastError) {
      return;
    }
    const target = text(neighborhood);
    const rows = (state.data.Water || []).filter(
      (r) => text(r.neighborhood) === target && text(r.next_time)
    );
    const now = Date.now();
    const parsedRows = rows
      .map((r) => {
        const parsed = safeDate(r.next_time);
        const epoch = parsed ? damascusDateToEpoch(parsed) : NaN;
        return { r, epoch };
      })
      .filter((x) => Number.isFinite(x.epoch));

    const future = parsedRows.filter((x) => x.epoch > now).sort((a, b) => a.epoch - b.epoch);
    container.replaceChildren();

    if (!future.length) {
      container.append(
        create(
          'p',
          'muted',
          parsedRows.length
            ? 'لا يوجد موعد قادم مسجل حالياً.'
            : 'لا توجد بيانات مياه مسجلة لهذا الحي.'
        )
      );
      return;
    }

    const { r, epoch } = future[0];
    container.append(create('div', 'big-time', fmtRelative(epoch)), create('p', 'water-date', fmtDate(epoch)));
    if (text(r.note)) container.append(create('p', 'muted', text(r.note)));
    const share = create('a', 'small-link share-link', 'مشاركة واتساب');
    share.href = `https://wa.me/?text=${encodeURIComponent(`موعد المياه في حي ${target}: ${fmtRelative(epoch)}، ${fmtDate(epoch)}. خدمات جيرود`)}`;
    share.target = '_blank'; share.rel = 'noopener noreferrer';
    container.append(share);

    const updated = safeDate(r.updated_at);
    if (updated) {
      const updatedEpoch = damascusDateToEpoch(updated);
      const age = Date.now() - updatedEpoch;
      const limit = Math.max(1, Number(state.settings.water_stale_hours) || 24) * 3600000;
      if (age > limit) {
        container.append(
          create('p', 'warning', 'قد يكون موعد المياه قد تغيّر، يرجى التأكد من آخر تحديث.')
        );
      }
      container.append(create('p', 'last-updated', `آخر تحديث: ${fmtDate(updatedEpoch)}`));
    } else {
      container.append(create('p', 'warning', 'وقت تحديث البيانات غير مسجل.'));
    }
  }

  function getPharmacyTimes(r) {
    const d = safeDate(r.date);
    const start = normalizeDigits(String(r.start_time || '').trim()).match(/^(\d{1,2}):(\d{2})$/);
    const end = normalizeDigits(String(r.end_time || '').trim()).match(/^(\d{1,2}):(\d{2})$/);
    if (!d || !start || !end) return null;
    const a = { ...d, h: Number(start[1]), mi: Number(start[2]) };
    const b = { ...d, h: Number(end[1]), mi: Number(end[2]) };
    let startEpoch = damascusDateToEpoch(a);
    let endEpoch = damascusDateToEpoch(b);
    if (endEpoch <= startEpoch) endEpoch += 86400000;
    return { startEpoch, endEpoch };
  }

  function pharmacyNow(r) {
    const t = getPharmacyTimes(r);
    return !!t && Date.now() >= t.startEpoch && Date.now() < t.endEpoch;
  }

  function pharmacyCard(r, badge = '') {
    const card = create('article', 'item-card pharmacy-card');
    card.append(create('h4', '', text(r.name)));
    const shift = text(r.shift_type).toLowerCase() === 'night' ? 'ليلي' : 'صباحي';
    card.append(create('p', '', `${text(r.neighborhood, 'الحي غير محدد')} · مناوبة ${shift}`));
    if (text(r.address)) card.append(create('p', '', text(r.address)));
    const times = getPharmacyTimes(r);
    const dateLabel = times ? new Intl.DateTimeFormat('ar-SY', {
      timeZone: CFG.TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long'
    }).format(new Date(times.startEpoch)) : text(r.date);
    const human = humanShiftTimes(r);
    if (text(r.date)) {
      card.append(create('p', 'pharmacy-date', dateLabel));
      const timeBox = create('div', 'pharmacy-time-range');
      timeBox.append(create('span', '', `تبدأ: ${human.start}`), create('span', '', `تنتهي: ${human.end}`));
      card.append(timeBox);
    }
    if (badge) {
      const label = badge === 'now' ? 'مناوبة الآن' : `المناوبة القادمة · تبدأ الساعة ${human.start}`;
      const badgeEl = create('span', badge === 'now' ? 'live-badge' : 'next-badge', label);
      card.append(badgeEl);
    }
    const actions = create('div', 'item-actions');
    const tel = phoneURL(r.phone);
    if (tel) { const a = create('a', 'small-link', 'اتصال'); a.href = tel; actions.append(a); }
    const lat = Number(normalizeDigits(r.latitude));
    const lon = Number(normalizeDigits(r.longitude));
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
        text(r.latitude) !== '' && text(r.longitude) !== '') {
      const a = create('a', 'small-link', 'الموقع');
      a.href = `https://www.google.com/maps?q=${lat},${lon}`; a.target = '_blank'; a.rel = 'noopener noreferrer'; actions.append(a);
    }
    const share = create('button', 'small-link share-link', 'مشاركة كصورة');
    share.type = 'button';
    share.addEventListener('click', () => sharePharmacyImage(r));
    actions.append(share);
    if (actions.childElementCount) card.append(actions);
    return card;
  }

  async function sharePharmacyImage(r) {
    const width = 1080, height = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const shift = text(r.shift_type).toLowerCase() === 'night' ? 'مناوبة ليلية' : 'مناوبة صباحية';
    const times = humanShiftTimes(r);
    const parsed = getPharmacyTimes(r);
    const date = parsed ? new Intl.DateTimeFormat('ar-SY', {
      timeZone: CFG.TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long'
    }).format(new Date(parsed.startEpoch)) : text(r.date);
    ctx.fillStyle = '#F4F9F6'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#0E6B47'; ctx.fillRect(0, 0, width, 390);
    ctx.textAlign = 'center'; ctx.direction = 'rtl';
    ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 58px Cairo, Tahoma, sans-serif';
    ctx.fillText('خدمات جيرود', width / 2, 135);
    ctx.font = '36px Cairo, Tahoma, sans-serif';
    ctx.fillText('خدمة لأهلنا في جيرود', width / 2, 205);
    try {
      const logo = new Image(); logo.src = 'icons/icon-192.png';
      await new Promise((resolve) => { logo.onload = resolve; logo.onerror = resolve; });
      if (logo.complete && logo.naturalWidth) ctx.drawImage(logo, width / 2 - 66, 245, 132, 132);
    } catch {}
    ctx.fillStyle = '#163024'; ctx.font = 'bold 64px Cairo, Tahoma, sans-serif';
    ctx.fillText(text(r.name), width / 2, 565, 900);
    ctx.fillStyle = '#0E6B47'; ctx.font = 'bold 43px Cairo, Tahoma, sans-serif';
    ctx.fillText(shift, width / 2, 660);
    ctx.fillStyle = '#456357'; ctx.font = '38px Cairo, Tahoma, sans-serif';
    ctx.fillText(date, width / 2, 760);
    ctx.fillStyle = '#163024'; ctx.font = 'bold 38px Cairo, Tahoma, sans-serif';
    ctx.fillText(`تبدأ: ${times.start}`, width / 2, 900);
    ctx.fillText(`تنتهي: ${times.end}`, width / 2, 985);
    ctx.font = '34px Cairo, Tahoma, sans-serif'; ctx.fillStyle = '#456357';
    ctx.fillText(text(r.neighborhood, 'جيرود'), width / 2, 1085);
    ctx.fillText(text(r.address, ''), width / 2, 1145, 900);
    ctx.fillStyle = '#0E6B47'; ctx.font = 'bold 32px Cairo, Tahoma, sans-serif';
    ctx.fillText('الله يعطيكم العافية', width / 2, 1270);
    if (document.fonts?.ready) await document.fonts.ready;
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'jeroud-pharmacy.png', { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ files: [file], title: 'الصيدلية المناوبة - خدمات جيرود' });
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'jeroud-pharmacy.png';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    if ($('status-bar')) $('status-bar').textContent = 'تم تجهيز صورة الصيدلية وحفظها على جهازك للمشاركة.';
  }

  function damascusTodayKey() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: CFG.TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  }

  function dateKey(value) {
    const d = safeDate(value);
    return d ? `${String(d.y).padStart(4,'0')}-${String(d.mo).padStart(2,'0')}-${String(d.d).padStart(2,'0')}` : '';
  }

  function dateLabel(key) {
    const [y,m,d] = key.split('-').map(Number);
    const epoch = damascusDateToEpoch({y,mo:m,d,h:12,mi:0});
    const day = new Intl.DateTimeFormat('ar-SY', {timeZone:CFG.TIME_ZONE, weekday:'long', day:'numeric', month:'long'}).format(new Date(epoch));
    const diff = Math.round((Date.UTC(y,m-1,d)-Date.UTC(...damascusTodayKey().split('-').map(Number).map((v,i)=>i===1?v-1:v)))/86400000);
    return `${diff === 0 ? 'اليوم · ' : diff === 1 ? 'غداً · ' : ''}${day}`;
  }

  function smartPharmacySelection() {
    const today = damascusTodayKey();
    const todays = state.pharmacyRows.filter(r => dateKey(r.date) === today);
    const live = todays.find(pharmacyNow);
    if (live) return { date: today, shift: text(live.shift_type).toLowerCase() === 'night' ? 'night' : 'day', live };
    const upcomingToday = todays.filter(r => {
      const t = getPharmacyTimes(r);
      return t && t.startEpoch > Date.now();
    }).sort((a,b) => getPharmacyTimes(a).startEpoch - getPharmacyTimes(b).startEpoch)[0];
    const upcoming = upcomingToday || state.pharmacyRows.filter(r => {
      const t = getPharmacyTimes(r);
      return t && t.startEpoch > Date.now();
    }).sort((a,b) => getPharmacyTimes(a).startEpoch - getPharmacyTimes(b).startEpoch)[0];
    return {
      date: upcoming ? dateKey(upcoming.date) : today,
      shift: upcoming ? (text(upcoming.shift_type).toLowerCase() === 'night' ? 'night' : 'day') : 'day',
      upcoming
    };
  }

  function renderPharmacyControls() {
    if (state.pharmacyManual && state.pharmacyManualDate !== damascusTodayKey()) state.pharmacyManual = false;
    const host = $('pharmacy-controls');
    if (!host) return;
    host.replaceChildren();
    const dates = [...new Set(state.pharmacyRows.map(r => dateKey(r.date)).filter(Boolean))].sort();
    const today = damascusTodayKey();
    if (!state.pharmacyDate || !dates.includes(state.pharmacyDate) || (!state.pharmacyManual && state.pharmacyDate !== today)) {
      const smart = smartPharmacySelection();
      state.pharmacyDate = dates.includes(smart.date) ? smart.date : (dates.includes(today) ? today : (dates[0] || today));
      state.pharmacyShift = smart.shift;
    }
    const dayStrip = create('div', 'day-switcher');
    dayStrip.setAttribute('role','group'); dayStrip.setAttribute('aria-label','اختيار اليوم');
    dates.forEach(key => {
      const b = create('button', `day-pill${state.pharmacyDate === key ? ' active' : ''}`, dateLabel(key));
      b.type='button'; b.setAttribute('aria-pressed', String(state.pharmacyDate === key));
      b.addEventListener('click', () => { state.pharmacyDate=key; state.pharmacyManual=true; state.pharmacyManualDate=damascusTodayKey(); renderPharmacies(); renderHomePharmacies(); });
      dayStrip.append(b);
    });
    const shifts = create('div','shift-switcher');
    [['day','مناوبة صباحية'],['night','مناوبة ليلية']].forEach(([v,label]) => {
      const b=create('button',`shift-pill${state.pharmacyShift===v?' active':''}`,label);
      b.type='button'; b.setAttribute('aria-pressed',String(state.pharmacyShift===v));
      b.addEventListener('click',()=>{state.pharmacyShift=v;state.pharmacyManual=true;state.pharmacyManualDate=damascusTodayKey();renderPharmacies();renderHomePharmacies();});
      shifts.append(b);
    });
    host.append(dayStrip,shifts);
  }

  function renderPharmacies() {
    const searchEl = $('pharmacy-search');
    const list = $('pharmacy-list');
    if (!list) return;
    renderPharmacyControls();
    const query = (searchEl?.value || '').trim().toLowerCase();
    const rows = state.pharmacyRows.filter(r =>
      dateKey(r.date) === state.pharmacyDate &&
      text(r.shift_type).toLowerCase() === state.pharmacyShift &&
      [r.name,r.neighborhood,r.address].join(' ').toLowerCase().includes(query)
    );
    list.replaceChildren();
    if (!rows.length) { empty(list, 'لا توجد صيدليات مسجلة لهذه المناوبة في اليوم المحدد.'); return; }
    const smart = smartPharmacySelection();
    rows.forEach(r => {
      const badge = pharmacyNow(r) ? 'now' : (!state.pharmacyManual && smart.upcoming === r ? 'next' : '');
      list.append(pharmacyCard(r,badge));
    });
  }

  function renderHomePharmacies() {
    if (state.pharmacyManual && state.pharmacyManualDate !== damascusTodayKey()) state.pharmacyManual = false;
    const homePh = $('home-pharmacies');
    if (!homePh) return;
    const smart = smartPharmacySelection();
    if (!state.pharmacyDate) {
      state.pharmacyDate = smart.date;
      state.pharmacyShift = smart.shift;
    }
    const date = state.pharmacyDate;
    const shift = state.pharmacyShift;
    const rows = state.pharmacyRows.filter(r => dateKey(r.date) === date && text(r.shift_type).toLowerCase() === shift).slice(0,3);
    homePh.replaceChildren();
    if (!rows.length) { empty(homePh, 'لا توجد صيدليات مسجلة للمناوبة المحددة حالياً.'); return; }
    rows.forEach(r => homePh.append(pharmacyCard(r, pharmacyNow(r) ? 'now' : (!state.pharmacyManual && smart.upcoming===r ? 'next' : ''))));
  }

  function renderEmergency(container) {
    if (!container) return;
    container.replaceChildren();
    const query = norm($('emergency-search')?.value || '');
    const filteredEmergencyRows = state.emergencyRows.filter(r => !query ||
      norm([r.name, r.category].join(' ')).includes(query));
    if (!state.emergencyRows.length) {
      empty(container, 'لا توجد أرقام مضافة حالياً.');
      return;
    }
    if (!filteredEmergencyRows.length) {
      container.append(create('p', 'empty-state', 'ما لقينا نتيجة مطابقة. جرّب كلمة ثانية.'));
      return;
    }
    filteredEmergencyRows
      .slice()
      .sort((a, b) => (Number(a.sort_order) || 999) - (Number(b.sort_order) || 999))
      .forEach((r) => {
        const card = create('article', 'item-card');
        card.append(create('h4', '', text(r.name)));
        card.append(create('p', '', text(r.category, 'أرقام مهمة')));
        const tel = phoneURL(r.phone);
        if (tel) {
          const actions = create('div', 'item-actions');
          const a = create('a', 'small-link', `اتصال (${text(r.phone)})`);
          a.href = tel;
          actions.append(a);
          card.append(actions);
        }
        container.append(card);
      });
  }

  function evaluateAd(r, placement) {
    if (!bool(r.active)) {
      return { valid: false, reason: 'inactive' };
    }
    const rowPlace = text(r.placement);
    if (placement && rowPlace && rowPlace !== placement) {
      return { valid: false, reason: 'placement_mismatch' };
    }
    const title = text(r.title);
    const desc = text(r.description);
    const imgUrl = escapeURL(r.image_url);
    if (!title && !desc && !imgUrl) {
      return { valid: false, reason: 'empty_content' };
    }

    const now = Date.now();
    const start = safeDate(r.start_date);
    const end = safeDate(r.end_date);
    if (start && now < damascusDateToEpoch(start)) {
      return { valid: false, reason: 'not_started_yet' };
    }
    if (end && now > damascusDateToEpoch({ ...end, h: 23, mi: 59 })) {
      return { valid: false, reason: 'expired' };
    }

    return { valid: true, reason: 'ok' };
  }

  function buildAdPlaceholder() {
    const box = create('div', 'ad-placeholder');
    box.setAttribute('role', 'button');
    box.setAttribute('tabindex', '0');
    box.setAttribute('aria-label', 'اضغط للتواصل من أجل إضافة إعلان');
    const heading = create('h3', 'ad-placeholder-title', 'ضع إعلانك هنا');
    box.append(
      heading,
      create('p', '', 'أعلن عن نشاطك التجاري في خدمات جيرود.'),
      create('span', 'ad-placeholder-action', 'اضغط هنا للتواصل وإضافة إعلانك ←')
    );
    return box;
  }

  function adNode(placement) {
    const rows = state.ads
      .filter((r) => evaluateAd(r, placement).valid)
      .sort((a, b) => (Number(a.sort_order) || 999) - (Number(b.sort_order) || 999));

    if (rows.length) {
      const r = rows[0];
      const destUrl = escapeURL(r.destination_url);
      const wa = normalizeWhatsApp(state.settings.ads_whatsapp);
      const fallbackWaUrl = wa
        ? `https://wa.me/${wa}?text=${encodeURIComponent(`مرحباً، أستفسر بخصوص إعلان: ${text(r.title, 'خدمات جيرود')}`)}`
        : '';

      const a = create('a', 'ad-card');
      const finalHref = destUrl || fallbackWaUrl;
      if (finalHref) {
        a.href = finalHref;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      } else {
        a.href = '#ads';
        a.addEventListener('click', (e) => e.preventDefault());
      }

      const imgUrl = escapeURL(r.image_url);
      const hasTextContent = Boolean(text(r.title) || text(r.description));

      if (imgUrl) {
        const img = document.createElement('img');
        img.src = imgUrl;
        img.alt = text(r.title, 'إعلان');
        img.width = 800;
        img.height = 300;
        img.onerror = () => {
          img.remove();
          if (!hasTextContent && a.parentNode) {
            a.replaceWith(buildAdPlaceholder());
          }
        };
        a.append(img);
      }

      const c = create('div', 'ad-content');
      c.append(create('span', 'ad-label', 'إعلان'));
      if (text(r.title)) c.append(create('h3', '', text(r.title)));
      if (text(r.description)) c.append(create('p', '', text(r.description)));
      a.append(c);
      return a;
    }

    return buildAdPlaceholder();
  }

  function renderAds() {
    [
      ['home-ad', 'home_banner'],
      ['home-inline-ad', 'inline_card'],
      ['water-ad', 'inline_card'],
      ['pharmacy-ad', 'inline_card'],
      ['footer-ad', 'footer']
    ].forEach(([id, p]) => {
      const el = $(id);
      if (el) el.replaceChildren(adNode(p));
    });

    const list = $('ads-list');
    if (!list) return;
    list.replaceChildren();
    const all = state.ads.filter((r) => evaluateAd(r, '').valid);
    if (!all.length) {
      empty(list, 'لا توجد إعلانات فعالة حالياً.');
      return;
    }
    all.forEach((r) => {
      const card = create('article', 'item-card');
      if (text(r.title)) card.append(create('h4', '', text(r.title)));
      if (text(r.description)) card.append(create('p', '', text(r.description)));
      const destUrl = escapeURL(r.destination_url);
      if (destUrl) {
        const actions = create('div', 'item-actions');
        const link = create('a', 'small-link', 'زيارة الرابط');
        link.href = destUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        actions.append(link);
        card.append(actions);
      }
      list.append(card);
    });
  }

  function renderAll() {
    const n = nbSaved();
    ['home', 'water', 'settings'].forEach((k) => {
      if ($(`${k}-nb-name`)) $(`${k}-nb-name`).textContent = n || 'لم يُحدَّد بعد';
    });
    if (n) {
      renderWater($('home-water'), n);
      renderWater($('water-detail'), n);
    } else {
      empty($('home-water'), 'اختر حيك لعرض موعد المياه.');
      empty($('water-detail'), 'اختر حيك لعرض موعد المياه.');
      openPicker(true);
    }

    renderHomePharmacies();

    const contacts = $('home-emergency');
    if (contacts) {
      contacts.replaceChildren();
      state.emergencyRows.slice(0, 4).forEach((r) => {
        const tel = phoneURL(r.phone);
        if (tel) {
          const a = create('a', '', text(r.name));
          a.href = tel;
          contacts.append(a);
        }
      });
      if (!contacts.childElementCount) empty(contacts, 'لا توجد أرقام مضافة.');
    }

    renderEmergency($('emergency-list'));
    renderPharmacies();

    const shortcuts = $('home-shortcuts');
    if (shortcuts) {
      shortcuts.replaceChildren();
      [
        ['water', 'موعد المياه'],
        ['pharmacies', 'الصيدليات'],
        ['more', 'الأرقام المهمة'],
        ['more', 'الإعدادات']
      ].forEach(([view, label], i) => {
        const b = create('button', '', label);
        b.type = 'button';
        b.dataset.nav = view;
        if (i === 2) b.dataset.subview = 'emergency';
        if (i === 3) b.dataset.subview = 'settings';
        shortcuts.append(b);
      });
    }

    renderAds();
    reveal();

    if ($('footer-status')) {
      $('footer-status').textContent = state.lastRefresh
        ? `آخر تحديث للبيانات: ${fmtDate(state.lastRefresh)}`
        : 'لم يتم تحديث البيانات بعد';
    }
  }

  function showView(name) {
    state.activeView = name;
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `${name}-view`));
    document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === name));
    window.scrollTo(0, 0);
  }

  function showSubview(name) {
    state.activeSubview = name;
    document.querySelectorAll('.subview').forEach((v) => v.classList.toggle('active', v.id === `${name}-subview`));
  }

  async function refresh({ silent = false } = {}) {
    if (state.refreshing) return;
    state.refreshing = true;
    if ($('refresh-button')) $('refresh-button').disabled = true;
    if (!silent && $('status-bar')) {
      $('status-bar').textContent = 'جارٍ تحديث المعلومات…';
    }
    $('refresh-button')?.classList.add('loading');
    try {
      const raw = await fetchAll();
      const meaningful = Object.values(raw).some((rows) => Array.isArray(rows) && rows.length);
      if (!meaningful) throw new Error('الجداول فارغة أو لم يتم نشر التبويبات بعد');

      state.lastError = '';
      const prevSnapshot = JSON.stringify(state.data);
      const nextSnapshot = JSON.stringify(raw);

      state.lastRefresh = Date.now();
      localStorage.setItem(
        CFG.CACHE_KEY,
        JSON.stringify({ savedAt: state.lastRefresh, data: raw })
      );

      if (prevSnapshot !== nextSnapshot || !Object.keys(state.data).length) {
        validateAndApply(raw, 'Google Sheets (Live)');
      } else {
        state.dataSource = 'Google Sheets (Unchanged)';
        if ($('footer-status')) {
          $('footer-status').textContent = `آخر تحديث للبيانات: ${fmtDate(state.lastRefresh)}`;
        }
      }

      const rejectedAds = (raw.Ads || [])
        .filter((r) => bool(r.active))
        .map((r) => ({ title: r.title, placement: r.placement, check: evaluateAd(r, '') }))
        .filter((x) => !x.check.valid);

      logTelemetry(state.dataSource, raw, { rejectedAds });

      if ($('status-bar')) {
        $('status-bar').textContent = silent ? '' : 'تم تحديث المعلومات بنجاح';
        if (!silent) {
          setTimeout(() => {
            if ($('status-bar')?.textContent === 'تم تحديث المعلومات بنجاح') {
              $('status-bar').textContent = '';
            }
          }, 3500);
        }
      }
      trackVisit();
    } catch (err) {
      state.lastError = err?.message || 'خطأ غير معروف';
      const cached = localStorage.getItem(CFG.CACHE_KEY);
      if (cached && !Object.keys(state.data).length) {
        try {
          const parsed = JSON.parse(cached);
          if (Date.now() - parsed.savedAt < CFG.MAX_CACHE_AGE_MS) {
            state.lastRefresh = parsed.savedAt;
            validateAndApply(parsed.data, 'LocalStorage (Fallback)');
          }
        } catch {}
      }

      if (!Object.keys(state.data).length) {
        empty($('home-water'), 'تعذر تحميل بيانات المياه. تحقق من الاتصال ثم اضغط زر التحديث.');
        renderAll();
      }

      if ($('status-bar')) {
        $('status-bar').textContent = Object.keys(state.data).length
          ? `تعذر التحديث المباشر (${state.lastError})؛ تظهر آخر بيانات محفوظة.`
          : `تعذر تحميل البيانات: ${state.lastError}`;
      }
      logTelemetry('Error / Fallback', state.data, { error: state.lastError });
    } finally {
      $('refresh-button')?.classList.remove('loading');
      if ($('refresh-button')) $('refresh-button').disabled = false;
      state.refreshing = false;
    }
  }

  function trackVisit() {
    const id =
      localStorage.getItem(CFG.USER_KEY) ||
      crypto.randomUUID?.() ||
      `${Date.now()}-${Math.random()}`;
    localStorage.setItem(CFG.USER_KEY, id);
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: CFG.TIME_ZONE }).format(new Date());
    const prev = JSON.parse(localStorage.getItem(CFG.VISIT_KEY) || '{}');
    if (prev.day !== day) {
      localStorage.setItem(CFG.VISIT_KEY, JSON.stringify({ day }));
      sendStats({ visitor_id: id, day, kind: prev.day ? 'returning' : 'new' });
    }
    const session =
      sessionStorage.getItem('jeroud-session') || crypto.randomUUID?.() || String(Date.now());
    if (!sessionStorage.getItem('jeroud-session')) {
      sessionStorage.setItem('jeroud-session', session);
    }
    if (prev.session_sent !== session) {
      const current = JSON.parse(localStorage.getItem(CFG.VISIT_KEY) || '{}');
      current.session_sent = session;
      localStorage.setItem(CFG.VISIT_KEY, JSON.stringify(current));
      sendStats({ visitor_id: id, day, kind: 'open', session_id: session });
    }
  }

  function sendStats(payload) {
    const endpoint = text(state.settings.stats_endpoint);
    if (!endpoint || !escapeURL(endpoint)) return;
    try {
      fetch(endpoint, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(() => {});
    } catch {}
  }

  function setupInstall() {
    const dialog = $('install-dialog');
    if (!dialog) return;
    const standalone =
      matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (standalone) {
      if ($('install-settings')) {
        $('install-settings').textContent = 'التطبيق مثبت على جهازك';
        $('install-settings').disabled = true;
      }
      return;
    }
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstall = e;
      if ($('install-accept')) $('install-accept').textContent = 'ثبّت التطبيق الآن بضغطة واحدة';
    });
    window.addEventListener('appinstalled', () => {
      state.deferredInstall = null;
      localStorage.setItem('jeroud-installed', '1');
      dialog.close();
      if ($('install-settings')) $('install-settings').textContent = 'تمت إضافة التطبيق';
    });
    $('install-accept')?.addEventListener('click', async () => {
      if (state.deferredInstall) {
        const prompt = state.deferredInstall;
        state.deferredInstall = null;
        dialog.close();
        await prompt.prompt();
        const result = await prompt.userChoice;
        if (result?.outcome === 'accepted') localStorage.setItem('jeroud-installed', '1');
        return;
      }
      const ua = navigator.userAgent;
      const steps = $('install-steps');
      if (!steps) return;
      steps.replaceChildren();
      let items = [];
      if (/iphone|ipad|ipod/i.test(ua)) {
        items = [
          'اضغط زر المشاركة في Safari.',
          'اختر «إضافة إلى الشاشة الرئيسية».',
          'اضغط «إضافة» للتأكيد.'
        ];
      } else if (/android/i.test(ua)) {
        items = [
          'افتح قائمة Chrome (⋮) أعلى المتصفح.',
          'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
          'اتبع رسالة التأكيد التي تظهر.'
        ];
      } else {
        items = [
          'افتح قائمة المتصفح (⋮) بجانب شريط العنوان.',
          'اختر «تثبيت خدمات جيرود» أو «Install app».',
          'أكد التثبيت في النافذة التي تظهر.'
        ];
      }
      items.forEach((t) => {
        const li = document.createElement('li');
        li.textContent = t;
        steps.append(li);
      });
      steps.hidden = false;
      if ($('install-copy')) {
        $('install-copy').textContent =
          'اتبع الخطوات التالية حسب نوع جهازك. إذا لم يظهر خيار التثبيت، جرّب Chrome أو حدّث الصفحة بعد قليل.';
      }
    });
    $('install-dismiss')?.addEventListener('click', () => dialog.close());
    $('install-settings')?.addEventListener('click', () => {
      if (!dialog.open) {
        if ($('install-steps')) $('install-steps').hidden = true;
        if ($('install-copy')) {
          $('install-copy').textContent = 'أضف التطبيق إلى الشاشة الرئيسية للوصول إليه بسرعة.';
        }
        dialog.showModal();
      }
    });
  }

  function setupTheme() {
    const select = $('theme-select');
    if (!select) return;
    const saved = localStorage.getItem('jeroud-theme') || 'light';
    select.value = saved;
    applyTheme(saved);
    select.addEventListener('change', () => {
      localStorage.setItem('jeroud-theme', select.value);
      applyTheme(select.value);
    });
  }

  function applyTheme(theme) {
    const root = document.documentElement;
    const resolved = theme === 'system'
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : theme;
    root.setAttribute('data-theme', resolved);
    ['--bg', '--surface', '--text', '--muted', '--line', '--warning'].forEach((v) => root.style.removeProperty(v));
    const color = resolved === 'dark' ? '#0B1612' : '#F4F9F6';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', color);
    const appleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (appleStatus) appleStatus.setAttribute('content', 'black-translucent');
    const toggle = $('header-theme-toggle');
    if (toggle) {
      toggle.innerHTML = resolved === 'dark'
        ? '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>';
      toggle.setAttribute('aria-label', resolved === 'dark' ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي');
    }
    const select = $('theme-select');
    if (select && select.value !== theme) select.value = theme;
  }

  function setupEvents() {
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.ad-placeholder')) {
        e.preventDefault();
        e.target.closest('.ad-placeholder').click();
      }
    });
    document.addEventListener('click', (e) => {
      const ad = e.target.closest('.ad-placeholder');
      if (ad) {
        const wa = normalizeWhatsApp(state.settings.ads_whatsapp);
        if (wa) {
          window.open(
            `https://wa.me/${wa}?text=${encodeURIComponent('مرحباً، أريد الإعلان في تطبيق خدمات جيرود.')}`,
            '_blank',
            'noopener'
          );
        } else if ($('status-bar')) {
          $('status-bar').textContent = state.lastError || 'التواصل لإضافة إعلان غير مفعّل بعد.';
        }
        return;
      }
      if (e.target.closest('[data-change-nb]')) {
        openPicker(false);
        return;
      }
      const nav = e.target.closest('[data-nav]');
      if (nav) {
        showView(nav.dataset.nav);
        return;
      }
      const sub = e.target.closest('[data-subview]');
      if (sub) {
        showSubview(sub.dataset.subview);
        return;
      }
    });

    $('pharmacy-search')?.addEventListener('input', renderPharmacies);
    $('emergency-search')?.addEventListener('input', () => renderEmergency($('emergency-list')));
    $('header-theme-toggle')?.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      const next = current === 'dark' ? 'light' : 'dark';
      localStorage.setItem('jeroud-theme', next);
      if ($('theme-select')) $('theme-select').value = next;
      applyTheme(next);
    });
    $('refresh-button')?.addEventListener('click', () => refresh({ silent: false }));
    $('clear-cache')?.addEventListener('click', () => {
      localStorage.removeItem(CFG.CACHE_KEY);
      state.data = {};
      if ($('status-bar')) $('status-bar').textContent = 'جارٍ تحديث وإصلاح البيانات…';
      refresh({ silent: false });
    });
  }

  function setupServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        state.swRegistration = reg;
        reg.update().catch(() => {});
        if (reg.waiting && $('update-banner')) $('update-banner').hidden = false;
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (worker) {
            worker.addEventListener('statechange', () => {
              if (
                worker.state === 'installed' &&
                navigator.serviceWorker.controller &&
                $('update-banner')
              ) {
                $('update-banner').hidden = false;
              }
            });
          }
        });
      })
      .catch(() => {});

    $('update-button')?.addEventListener('click', () => {
      const waiting = state.swRegistration?.waiting;
      if (waiting) {
        waiting.postMessage({ type: 'SKIP_WAITING' });
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), {
          once: true
        });
      }
    });
  }

  async function init() {
    setupEvents();
    setupTheme();
    setupInstall();
    setupServiceWorker();

    let hasCached = false;
    try {
      const cached = localStorage.getItem(CFG.CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.data && Date.now() - parsed.savedAt < CFG.MAX_CACHE_AGE_MS) {
          state.lastRefresh = parsed.savedAt;
          validateAndApply(parsed.data, 'LocalStorage (Instant Cache)');
          logTelemetry('LocalStorage (Instant Cache)', parsed.data);
          hasCached = true;
        }
      }
    } catch {}

    if (!hasCached) {
      renderAll();
    }

    await refresh({ silent: hasCached });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !state.pharmacyManual) {
        const smart = smartPharmacySelection();
        state.pharmacyDate = smart.date;
        state.pharmacyShift = smart.shift;
        renderPharmacies();
        renderHomePharmacies();
      }
    });

    setInterval(
      () => refresh({ silent: true }),
      Math.max(60, Number(state.settings.refresh_interval) || CFG.REFRESH_INTERVAL_MS / 1000) * 1000
    );
  }

  init().catch(() => {
    if ($('status-bar')) {
      $('status-bar').textContent = 'حدث خطأ أثناء تشغيل التطبيق. حاول تحديث الصفحة.';
    }
  });
})();

(() => {
  'use strict';

  const jyr_ui_injectStyles = () => {
    if (document.getElementById('jyr_ui_styles')) return;
    const style = document.createElement('style');
    style.id = 'jyr_ui_styles';
    style.textContent = `
      .ad-slot, .ad-card, .ad-placeholder, #home-ad, #home-inline-ad, #water-ad, #pharmacy-ad, #footer-ad, [data-subview="ads"], #ads-subview {
        display: none !important;
        visibility: hidden !important;
      }
      .more-links {
        grid-template-columns: repeat(3, 1fr) !important;
      }
      @media (max-width: 420px) {
        .more-links {
          grid-template-columns: 1fr !important;
        }
      }
      .jyr_ui_overlay {
        position: fixed;
        inset: 0;
        z-index: 99999;
        background: rgba(15, 28, 21, 0.62);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        animation: jyr_ui_fadeIn 0.25s ease;
      }
      .jyr_ui_modal {
        background: var(--surface, #ffffff);
        color: var(--text, #163024);
        border: 1px solid var(--line, rgba(24, 78, 50, 0.14));
        border-radius: 24px;
        width: 100%;
        max-width: 410px;
        padding: 24px;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.28);
        direction: rtl;
        text-align: right;
      }
      .jyr_ui_modal_header {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-bottom: 12px;
      }
      .jyr_ui_modal_icon {
        width: 42px;
        height: 42px;
        border-radius: 14px;
        background: rgba(22, 163, 106, 0.12);
        color: var(--primary, #16a36a);
        display: grid;
        place-items: center;
        flex-shrink: 0;
      }
      .jyr_ui_modal h2 {
        margin: 0;
        font-size: 18.5px;
        font-weight: 750;
        line-height: 1.4;
      }
      .jyr_ui_modal p {
        margin: 0 0 16px;
        font-size: 14px;
        line-height: 1.65;
        color: var(--muted, #5b7366);
      }
      .jyr_ui_select {
        width: 100%;
        min-height: 48px;
        border: 1.5px solid var(--line, rgba(24, 78, 50, 0.2));
        background: var(--bg, #eef7f1);
        color: var(--text, #163024);
        border-radius: 14px;
        padding: 10px 14px;
        font-size: 15px;
        font-weight: 600;
        margin-bottom: 18px;
        outline: none;
      }
      .jyr_ui_select:focus {
        border-color: var(--primary, #16a36a);
      }
      .jyr_ui_steps {
        background: var(--bg, #eef7f1);
        border: 1px solid var(--line, rgba(24, 78, 50, 0.12));
        border-radius: 16px;
        padding: 14px 16px;
        margin-bottom: 18px;
        font-size: 13.5px;
        line-height: 1.7;
      }
      .jyr_ui_steps_title {
        font-weight: 700;
        color: var(--text, #163024);
        margin-bottom: 6px;
        display: block;
      }
      .jyr_ui_steps ol {
        margin: 0;
        padding-right: 18px;
        color: var(--muted, #5b7366);
      }
      .jyr_ui_actions {
        display: grid;
        gap: 10px;
      }
      .jyr_ui_btn_primary {
        min-height: 46px;
        border: none;
        border-radius: 14px;
        background: linear-gradient(135deg, #19b374, #128c5a);
        color: #ffffff;
        font-size: 14.5px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 8px 20px rgba(22, 163, 106, 0.26);
      }
      .jyr_ui_btn_secondary {
        min-height: 44px;
        border: 1px solid var(--line, rgba(24, 78, 50, 0.18));
        border-radius: 14px;
        background: transparent;
        color: var(--muted, #5b7366);
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
      }
      @keyframes jyr_ui_fadeIn {
        from { opacity: 0; transform: scale(0.97); }
        to { opacity: 1; transform: scale(1); }
      }
    `;
    document.head.appendChild(style);
  };

  const jyr_ui_showInstallModal = () => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone) return;
    if (localStorage.getItem('jyr_ui_install_dismissed') === '1') return;
    if (document.getElementById('jyr_ui_install_overlay')) return;

    const ua = navigator.userAgent || '';
    const isIOS = /iphone|ipad|ipod/i.test(ua);
    const stepsHtml = isIOS
      ? `<span class="jyr_ui_steps_title">طريقة التثبيت على أجهزة آيفون (Safari):</span>
         <ol>
           <li>اضغط على زر <strong>المشاركة</strong> في شريط المتصفح بالأسفل.</li>
           <li>اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong>.</li>
           <li>اضغط <strong>«إضافة»</strong> في الأعلى.</li>
         </ol>`
      : `<span class="jyr_ui_steps_title">طريقة التثبيت على أجهزة أندرويد (Chrome):</span>
         <ol>
           <li>اضغط على قائمة النقاط الثلاث <strong>(⋮)</strong> في أعلى المتصفح.</li>
           <li>اختر <strong>«تثبيت التطبيق»</strong> أو <strong>«إضافة إلى الشاشة الرئيسية»</strong>.</li>
           <li>أكد الإضافة ليظهر التطبيق بين برامجك.</li>
         </ol>`;

    const overlay = document.createElement('div');
    overlay.id = 'jyr_ui_install_overlay';
    overlay.className = 'jyr_ui_overlay';
    overlay.innerHTML = `
      <div class="jyr_ui_modal" role="dialog" aria-modal="true" aria-labelledby="jyr_ui_inst_title">
        <div class="jyr_ui_modal_header">
          <div class="jyr_ui_modal_icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="5" y="2" width="14" height="20" rx="2" ry="2"></rect>
              <line x1="12" y1="18" x2="12.01" y2="18"></line>
            </svg>
          </div>
          <h2 id="jyr_ui_inst_title">ثبّت التطبيق على شاشتك الرئيسية</h2>
        </div>
        <p>حتى تبقى مواعيد المياه والصيدليات المناوبة في جيرود أمامك بلمسة واحدة دون الحاجة لفتح المتصفح كل مرة.</p>
        <div class="jyr_ui_steps">${stepsHtml}</div>
        <div class="jyr_ui_actions">
          <button type="button" id="jyr_ui_install_close" class="jyr_ui_btn_primary">فهمت، شكراً</button>
          <button type="button" id="jyr_ui_install_later" class="jyr_ui_btn_secondary">لاحقاً</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const dismissInstall = () => {
      localStorage.setItem('jyr_ui_install_dismissed', '1');
      overlay.remove();
    };

    document.getElementById('jyr_ui_install_close')?.addEventListener('click', dismissInstall);
    document.getElementById('jyr_ui_install_later')?.addEventListener('click', dismissInstall);
  };

  const jyr_ui_initOnboarding = () => {
    jyr_ui_injectStyles();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', jyr_ui_initOnboarding);
  } else {
    jyr_ui_initOnboarding();
  }
})();
