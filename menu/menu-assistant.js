(() => {
  'use strict';
  const ENDPOINT = 'https://lucca-menu-bot.lucca-academy.workers.dev/ask';
  const copy = {
    ar:{title:'مساعد لوكا', sub:'اسأل عن المنيو', intro:'أهلًا بيك في لوكا ☕ تحب تعرف سعر صنف أو أساعدك تختار حاجة على ذوقك؟', placeholder:'اسأل عن صنف أو سعر…', send:'اسأل', close:'اقفل المساعد', waiting:'بشوف المنيو…', found:'دي اختيارات من منيو لوكا:', exact:'ده الموجود في المنيو:', missing:'مش شايف الصنف ده بالاسم في المنيو الحالي. لو تحب، اسأل عن صنف تاني أو كلم فريق لوكا.', clarify:'ممكن تكتب اسم الصنف أو تقول لي نفسك في قهوة، فطار ولا حاجة حلوة؟', scope:'أنا مختص بأصناف منيو لوكا وأسعارها. لأي سؤال تاني، كلم فريق لوكا على واتساب.', busy:'المساعد مش متاح دلوقتي. المنيو شغال عادي، وفريق لوكا موجود على واتساب.', allergy:'المكونات المكتوبة في المنيو مش كفاية لتأكيد الحساسية أو احتياجات الأكل الخاصة. الأفضل تتأكد مع فريق لوكا على واتساب.', wa:'كلمنا على واتساب', privacy:'من غير ما تشارك بيانات شخصية.', ideas:['ترشّح إيه للفطار؟','قهوة ساقعة','حاجة حلوة'], pending:'السعر قريبًا', sold:'خلص', money:'ج.م'},
    en:{title:'Lucca Assistant', sub:'Ask about the menu', intro:'Welcome to Lucca ☕ Want a price or help finding something you’ll like?', placeholder:'Ask about an item or price…', send:'Ask', close:'Close assistant', waiting:'Checking the menu…', found:'Try these from the Lucca menu:', exact:'Here’s what’s on the menu:', missing:'I don’t see that item by name on our current menu. Ask about another item, or check with the Lucca team.', clarify:'Can you name an item or tell me if you’re after coffee, breakfast or something sweet?', scope:'I can help with Lucca’s menu and prices. For anything else, ask the Lucca team on WhatsApp.', busy:'The assistant is unavailable right now. You can still browse the menu or reach the Lucca team on WhatsApp.', allergy:'The menu can’t confirm allergen or dietary suitability. Please check with the Lucca team on WhatsApp.', wa:'Chat on WhatsApp', privacy:'Don’t enter personal info.', ideas:['Breakfast picks','Iced coffee','Something sweet'], pending:'Price soon', sold:'Sold out', money:'EGP'}
  };
  const categories = {
    breakfast:/فط[او]ر|افطر|breakfast|toast|ساندويتش|توست/u,
    specialty:/مختص|specialty|v60|ايس دريب|ice drip|iced drip|فلتر|filter/u,
    'iced-coffee':/قهوه (?:ساقعه|بارده|مثلجه)|قهوه بارد|ice[dy]? coffee|cold coffee|ايس/u,
    desserts:/حلوه|حلويات|حلو(?:\s|$)|sweet|dessert|كريب|وافل|بان\s?كيك/u,
    coffee:/قهوه|coffee|espresso|اسبرسو|اسبريسو/u,
    juice:/عصير|عصاير|juice|سموزي|smoothie/u,
    soda:/soda|صودا|سودا|موهيتو|mojito/u,
    milkshake:/milk\s?shake|ميلك\s?شيك/u,
    'hot-drinks':/شاي|tea|مشروب ساخن|hot drink/u,
    pizza:/بيتزا|pizza/u,
    winter:/شتوي|winter|سحلب|sahlab/u,
    'soft-drinks':/soft drink|غازيه/u
  };
  function norm(value) {
    return String(value || '').toLowerCase().normalize('NFKC').replace(/[\u064B-\u065F\u0670ـ]/g,'')
      .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }
  function num(value) {
    const text = String(value ?? '').trim().replace(/[٠-٩]/g, n => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n)));
    return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : null;
  }
  function prices(item) {
    return (Array.isArray(item.p) ? item.p : [item.p]).map(num).filter(v => v !== null);
  }
  function catalog() {
    return getAccessibleCategories().flatMap(cat => getPublishedItems(cat.id).map((item, index) => ({
      cat:cat.id, catName:cat.name(), index, key:item.__sourceKey || item.n,
      item, price:prices(item), name:item.n, en:itemEnName(item), available:!isUnavailable(item)
    }))).filter(r => r.name);
  }
  function includesName(q, name) {
    const n = norm(name);
    if (!n || n.length < 3) return false;
    return (` ${q} `).includes(` ${n} `) || (` ${q} `).includes(` ال${n} `);
  }
  function choosePlan(question, all) {
    const q = norm(question);
    if (/حساس|allerg|gluten|جلوتين|غلوتين|سيلיאك|سيلياك|vegan|نباتي|لاكتوز|lactose/u.test(q)) return {done:'allergy'};
    if (/توصيل|ديليفري|delivery|خصم|discount|coupon|مواعيد|opening hours|address|عنوان|حجز|reservation|refund|رقم واتساب/u.test(q)) return {done:'scope'};
    const matching = all.filter(r => includesName(q,r.name) || includesName(q,r.en));
    const named = matching.filter(r => !matching.some(other => other !== r &&
      [other.name,other.en].some(long => [r.name,r.en].some(short => norm(short).length >= 3 && norm(long).length > norm(short).length && includesName(norm(long),short)))));
    const budget = q.replace(/[٠-٩]/g, n => String('٠١٢٣٤٥٦٧٨٩'.indexOf(n))).match(/(?:في حدود|تحت|اقل من|لحد|حده|حدود|under|up to|less than|max|budget|no more than)\s*(\d{1,4})/u);
    const limit = budget ? Number(budget[1]) : null;
    const generic = /احلي|افضل|رشح|ترشح|اقتراح|ارخص|ايه عندك|خيارات|recommend|best|picks|suggest|cheapest|options|something|what do you have|تحت|لحد|under|up to/u.test(q);
    // Cold brew and ice drip are different. A cold brew price must be a true name match.
    if (!named.length && /كولد برو|cold brew/u.test(q)) return {done:'missing'};
    if (named.length && !generic && limit === null) return {done:'exact', rows:named.slice(0,3)};
    const askedPrice = /كام|بكم|بكام|سعر|تمن|ثمن|price|cost|how much/u.test(q);
    const hits = Object.keys(categories).filter(cat => categories[cat].test(q));
    const rankedCats = hits.length > 1 ? hits.filter(cat => cat !== 'coffee' || !hits.includes('iced-coffee')) : hits;
    const available = all.filter(r => r.cat !== 'addons' && r.available && r.price.length && (limit === null || r.price.some(p => p <= limit)));
    const relevant = available.filter(r => rankedCats.includes(r.cat));
    if (askedPrice && !generic && !named.length && !rankedCats.length) return {done:'missing'};
    if (!relevant.length && rankedCats.length) return {done:'clarify'};
    const tokens = q.split(/\s+/).filter(t => t.length >= 3 && !/^(ايه|احلي|افضل|ارخص|حاجه|ترشح|عندك|عايز|كام|the|and|what|that|some|want|recommend|price|would|please|have)$/u.test(t));
    const score = r => (named.includes(r) ? 30 : 0) + tokens.reduce((acc,token) => acc + (norm(`${r.name} ${r.en} ${r.item.d || ''}`).includes(token) ? 2 : 0),0);
    const shortlist = (relevant.length ? relevant : available).sort((a,b) => score(b)-score(a));
    if (/ارخص|cheapest|lowest price/u.test(q)) shortlist.sort((a,b) => Math.min(...a.price)-Math.min(...b.price));
    return {rows:shortlist.slice(0,28), limit, local: rankedCats.length === 1 && !/بدون|من غير|مش عايز|without|not|except/u.test(q) && tokens.length <= 4};
  }
  const root = document.getElementById('luccaAssistant');
  if (!root) return;
  const $ = selector => root.querySelector(selector);
  const launch = $('.la-launch'), panel = $('.la-panel'), close = $('.la-close'), log = $('.la-log'), input = $('.la-form input'), send = $('.la-send');
  const whats = $('.la-links a');
  const viewLanguage = () => document.dir === 'ltr' ? 'en' : 'ar';
  const qLanguage = q => /[\u0621-\u064a]/.test(q) ? 'ar' : (/[A-Z]/i.test(q) ? 'en' : viewLanguage());
  function follow() { log.scrollTop = log.scrollHeight; }
  function bubble(text, language, own = false) {
    const el = document.createElement('div');
    el.className = `la-message${own ? ' is-self' : ''}`;
    el.dir = own ? 'auto' : language === 'ar' ? 'rtl' : 'ltr';
    el.lang = language;
    el.textContent = text;
    log.append(el);
    while (log.children.length > 31) log.firstElementChild.remove();
    follow();
    return el;
  }
  function renderReply(textKey, rows, l) {
    const words = copy[l];
    const el = bubble(words[textKey],l);
    if (!rows?.length) return;
    const list = document.createElement('ul');
    list.className = 'la-list';
    rows.forEach(r => {
      const li = document.createElement('li');
      li.className = 'la-product';
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = l === 'en' && r.en ? r.en : r.name;
      b.addEventListener('click', () => {
        const now = catalog().find(entry => entry.cat === r.cat && entry.key === r.key);
        if (now) { dismiss(false); openProductDetail(now.cat,now.index); }
      });
      const value = document.createElement('span');
      value.className = 'la-price';
      value.textContent = r.item.soldOut ? words.sold : (r.price.length ? `${r.price.join(' / ')} ${words.money}` : words.pending);
      li.append(b,value);
      const desc = l === 'en' && r.item.de ? r.item.de : r.item.d;
      if (desc) { const detail = document.createElement('span'); detail.className='la-desc'; detail.dir='auto'; detail.textContent=desc; li.append(detail); }
      list.append(li);
    });
    el.append(list);
    follow();
  }
  let inFlight = false;
  async function ask(text) {
    const question = text.trim().slice(0,240);
    if (!question || inFlight) return;
    const l = qLanguage(question);
    input.value = '';
    bubble(question,l,true);
    inFlight = true;
    send.disabled = true;
    let loading;
    try {
      const plan = choosePlan(question,catalog());
      if (plan.done) { renderReply(plan.done,plan.rows,l); return; }
      if (!plan.rows.length) { renderReply('clarify',null,l); return; }
      loading = bubble(copy[l].waiting,l);
      const shortlist = plan.rows.map(r => ({name:r.name.slice(0,72),en:r.en.slice(0,72),category:`${r.cat} / ${r.catName}`.slice(0,60),description:String(r.item.d || '').slice(0,78),prices:r.price}));
      while (new TextEncoder().encode(JSON.stringify({question,items:shortlist})).length > 11500 && shortlist.length > 1) shortlist.pop();
      const response = await fetch(ENDPOINT,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,items:shortlist}),credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(14000)});
      if (!response.ok) throw new Error('unavailable');
      const {intent,ids} = await response.json();
      const fresh = catalog();
      const picks = (Array.isArray(ids) ? [...new Set(ids)].slice(0,3) : [])
        .map(id => Number.isInteger(id) && id >= 0 && id < shortlist.length ? plan.rows[id] : null)
        .filter(Boolean).map(r => fresh.find(now => now.cat === r.cat && now.key === r.key))
        .filter(r => r?.available && (plan.limit === null || r.price.some(price => price <= plan.limit)));
      if (intent === 'outside') renderReply('scope',null,l);
      else if (intent === 'choose' && picks.length) renderReply('found',picks,l);
      else renderReply('clarify',null,l);
    } catch { renderReply('busy',null,l); }
    finally { loading?.remove(); inFlight=false; send.disabled=false; follow(); }
  }
  function updateLabels() {
    const l = viewLanguage(), words = copy[l];
    panel.dir = l === 'ar' ? 'rtl' : 'ltr';
    panel.lang = l;
    launch.querySelector('span').textContent = words.title;
    $('.la-brand strong').textContent = words.title;
    $('.la-brand small').textContent = words.sub;
    close.setAttribute('aria-label',words.close);
    input.placeholder = words.placeholder;
    input.setAttribute('aria-label',words.placeholder);
    send.textContent = words.send;
    whats.textContent = words.wa;
    const phone = typeof getContactWhatsapp === 'function' ? getContactWhatsapp() : '';
    whats.hidden = !/^\d{8,15}$/.test(phone);
    if (!whats.hidden) whats.href = `https://wa.me/${phone}`;
    $('.la-links small').textContent = words.privacy;
    const ideas = $('.la-ideas');
    ideas.replaceChildren(...words.ideas.map(text => {
      const b = document.createElement('button'); b.type='button'; b.textContent=text;
      b.addEventListener('click', () => ask(text)); return b;
    }));
    if (!log.children.length && !panel.hidden) bubble(words.intro,l);
  }
  function fitPanel() {
    const viewport = window.visualViewport;
    if (!viewport || panel.hidden) return;
    const height = viewport.height;
    const bottomShift = Math.max(0, window.innerHeight - height - viewport.offsetTop);
    panel.style.setProperty('--la-height-cap', `${Math.floor(.72 * height)}px`);
    panel.style.setProperty('--la-bottom-shift', `${Math.ceil(bottomShift)}px`);
    panel.toggleAttribute('data-compact', height < 535);
  }
  function dismiss(focus = true) {
    panel.hidden = true;
    launch.hidden = false;
    launch.setAttribute('aria-expanded','false');
    if (focus) launch.focus({preventScroll:true});
  }
  launch.addEventListener('click', () => {
    if (!panel.hidden) { dismiss(); return; }
    panel.hidden = false;
    launch.hidden = true;
    fitPanel();
    launch.setAttribute('aria-expanded','true');
    updateLabels();
    close.focus({preventScroll:true});
    follow();
  });
  close.addEventListener('click', () => dismiss());
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); dismiss(); } });
  $('.la-form').addEventListener('submit', e => { e.preventDefault(); ask(input.value); });
  window.visualViewport?.addEventListener('resize', fitPanel);
  window.visualViewport?.addEventListener('scroll', fitPanel);
  window.addEventListener('resize', fitPanel);
  new MutationObserver(updateLabels).observe(document.documentElement,{attributes:true,attributeFilter:['dir']});
  updateLabels();
  root.hidden = false;
})();
