// ==UserScript==
// @name         Daimonna 地址生成 · 一键自动填充
// @namespace    https://address.daimonna.com/
// @version      1.2.4
// @description  在任意网站一键调用 Daimonna 生成真实格式的身份/地址信息，并智能填充到当前页面表单。支持选国家/州省/城市/区县/邮编、快捷地区、IP 地区生成、批量生成、历史与收藏。
// @author       Muse
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_setClipboard
// @grant        GM_registerMenuCommand
// @connect      address.daimonna.com
// @downloadURL  https://raw.githubusercontent.com/seventhrainyday/daimonna-autofill/main/daimonna-autofill.user.js
// @updateURL    https://raw.githubusercontent.com/seventhrainyday/daimonna-autofill/main/daimonna-autofill.user.js
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  /* ================= 配置 ================= */
  const API_BASE = 'https://address.daimonna.com/web-api';

  const COUNTRIES = [
    ['US', '美国 United States'], ['CA', '加拿大 Canada'], ['MX', '墨西哥 Mexico'],
    ['GB', '英国 United Kingdom'], ['DE', '德国 Germany'], ['FR', '法国 France'],
    ['IT', '意大利 Italy'], ['ES', '西班牙 Spain'], ['NL', '荷兰 Netherlands'], ['RU', '俄罗斯 Russia'],
    ['CN', '中国 China'], ['HK', '香港 Hong Kong'], ['TW', '台湾 Taiwan'], ['JP', '日本 Japan'],
    ['SG', '新加坡 Singapore'], ['KR', '韩国 South Korea'],
    ['VN', '越南 Vietnam'], ['TH', '泰国 Thailand'], ['PH', '菲律宾 Philippines'], ['MY', '马来西亚 Malaysia'],
    ['IN', '印度 India'], ['AU', '澳大利亚 Australia'],
    ['TR', '土耳其 Türkiye'], ['SA', '沙特 Saudi Arabia'], ['BR', '巴西 Brazil'],
    ['NG', '尼日利亚 Nigeria'], ['ZA', '南非 South Africa'],
  ];
  const COUNTRY_NAME = Object.fromEntries(COUNTRIES.map(([c, n]) => [c, n]));
  const PLURAL = { region: 'regions', city: 'cities', district: 'districts', postcode: 'postcodes' };

  /* ================= 工具 ================= */
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`);
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  function toast(msg, ok = true) {
    let t = uiRoot.querySelector('#daimonna-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'daimonna-toast';
      t.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:2147483647;background:#111827;color:#fff;-webkit-text-fill-color:#fff;padding:10px 16px;border-radius:10px;font-size:13px;box-shadow:0 8px 30px rgba(0,0,0,.35);max-width:86vw;text-align:center;transition:opacity .3s;pointer-events:none;';
      uiRoot.appendChild(t);
    }
    t.textContent = msg;
    t.style.background = ok ? '#111827' : '#b91c1c';
    t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(() => { t.style.opacity = '0'; }, 2800);
  }

  function gmJson(url, timeout = 25000) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET', url, headers: { Accept: 'application/json' }, timeout,
        onload(res) {
          try { resolve(JSON.parse(res.responseText)); }
          catch (e) { reject(new Error('接口返回解析失败')); }
        },
        onerror: () => reject(new Error('网络请求失败')),
        ontimeout: () => reject(new Error('请求超时')),
      });
    });
  }

  // 兼容 React / Vue 受控组件的赋值方式
  function setNativeValue(el, value) {
    if (value == null) return false;
    const str = String(value);
    if (el.isContentEditable) { el.textContent = str; }
    else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
        : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter && el.value !== str) setter.call(el, str); else el.value = str;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  // 文本归一化：小写、德语变音展开（ü→ue 等）、去重音符号、标点转空格
  function normTxt(v) {
    return String(v || '').toLowerCase()
      .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  }
  function stripArticles(t) { return t.replace(/^(a|la|el|los|las|the) /, '').replace(/ (a|la|el|los|las|the)$/, ''); }

  function setSelectValue(sel, candidates) {
    const opts = [...sel.options].map((o) => ({ o, v: normTxt(o.value), t: normTxt(o.textContent) }));
    for (const cand of candidates) {
      if (!cand) continue;
      const c = normTxt(cand);
      if (!c) continue;
      const cs = stripArticles(c);
      const hit = opts.find((x) => x.v === c || x.t === c)
        || opts.find((x) => stripArticles(x.v) === cs || stripArticles(x.t) === cs)
        || (c.length >= 3 ? opts.find((x) => x.t.includes(c) || (x.v && x.v.includes(c))) : null)
        || opts.find((x) => { const toks = new Set((x.t || x.v).split(' ')); return c.split(' ').every((w) => toks.has(w)); });
      if (hit) { setNativeValue(sel, hit.o.value); return true; }
    }
    return false;
  }

  // 法国 WHMCS 名单是「省」(département) 而 Daimonna 给的是大区名 —— 用邮编前两位反查省名
  const FR_DEP = {'01':'Ain','02':'Aisne','03':'Allier','04':'Alpes-de-Haute-Provence','05':'Hautes-Alpes','06':'Alpes-Maritimes','07':'Ardèche','08':'Ardennes','09':'Ariège','10':'Aube','11':'Aude','12':'Aveyron','13':'Bouches-du-Rhône','14':'Calvados','15':'Cantal','16':'Charente','17':'Charente-Maritime','18':'Cher','19':'Corrèze','21':"Côte-d'Or",'22':"Côtes-d'Armor",'23':'Creuse','24':'Dordogne','25':'Doubs','26':'Drôme','27':'Eure','28':'Eure-et-Loir','29':'Finistère','30':'Gard','31':'Haute-Garonne','32':'Gers','33':'Gironde','34':'Hérault','35':'Ille-et-Vilaine','36':'Indre','37':'Indre-et-Loire','38':'Isère','39':'Jura','40':'Landes','41':'Loir-et-Cher','42':'Loire','43':'Haute-Loire','44':'Loire-Atlantique','45':'Loiret','46':'Lot','47':'Lot-et-Garonne','48':'Lozère','49':'Maine-et-Loire','50':'Manche','51':'Marne','52':'Haute-Marne','53':'Mayenne','54':'Meurthe-et-Moselle','55':'Meuse','56':'Morbihan','57':'Moselle','58':'Nièvre','59':'Nord','60':'Oise','61':'Orne','62':'Pas-de-Calais','63':'Puy-de-Dôme','64':'Pyrénées-Atlantiques','65':'Hautes-Pyrénées','66':'Pyrénées-Orientales','67':'Bas-Rhin','68':'Haut-Rhin','69':'Rhône','70':'Haute-Saône','71':'Saône-et-Loire','72':'Sarthe','73':'Savoie','74':'Haute-Savoie','75':'Paris','76':'Seine-Maritime','77':'Seine-et-Marne','78':'Yvelines','79':'Deux-Sèvres','80':'Somme','81':'Tarn','82':'Tarn-et-Garonne','83':'Var','84':'Vaucluse','85':'Vendée','86':'Vienne','87':'Haute-Vienne','88':'Vosges','89':'Yonne','90':'Territoire de Belfort','91':'Essonne','92':'Hauts-de-Seine','93':'Seine-Saint-Denis','94':'Val-de-Marne','95':"Val-d'Oise",'971':'Guadeloupe','972':'Martinique','973':'Guyane','974':'La Réunion','976':'Mayotte'};
  // 西班牙 WHMCS 名单是「省」而 Daimonna 给的是自治区 —— 同样用邮编前两位反查
  const ES_PROV = {'01':'Álava','02':'Albacete','03':'Alicante','04':'Almería','05':'Ávila','06':'Badajoz','07':'Illes Balears','08':'Barcelona','09':'Burgos','10':'Cáceres','11':'Cádiz','12':'Castellón','13':'Ciudad Real','14':'Córdoba','15':'A Coruña','16':'Cuenca','17':'Girona','18':'Granada','19':'Guadalajara','20':'Gipuzkoa','21':'Huelva','22':'Huesca','23':'Jaén','24':'León','25':'Lleida','26':'La Rioja','27':'Lugo','28':'Madrid','29':'Málaga','30':'Murcia','31':'Navarra','32':'Ourense','33':'Asturias','34':'Palencia','35':'Las Palmas','36':'Pontevedra','37':'Salamanca','38':'Santa Cruz de Tenerife','39':'Cantabria','40':'Segovia','41':'Sevilla','42':'Soria','43':'Tarragona','44':'Teruel','45':'Toledo','46':'Valencia','47':'Valladolid','48':'Bizkaia','49':'Zamora','50':'Zaragoza','51':'Ceuta','52':'Melilla'};

  // 州下拉的候选值（按优先级）：邮编反查的省名 > 州全名 > 州代码 > 区县
  function stateCandidates(idata) {
    const derived = [];
    const pc = String(idata.postcode || '');
    if (idata.country === 'FR') {
      let dep = null;
      const p3 = pc.slice(0, 3), p2 = pc.slice(0, 2);
      if (p3 === '200' || p3 === '201') dep = 'Corse-du-Sud';
      else if (p3 === '202' || p3 === '206') dep = 'Haute-Corse';
      else dep = FR_DEP[p3] || FR_DEP[p2] || null;
      if (dep) derived.push(dep);
    }
    if (idata.country === 'ES') { const prov = ES_PROV[pc.slice(0, 2)]; if (prov) derived.push(prov); }
    return [...derived, idata.state, idata.stateCode, idata.district].filter(Boolean);
  }

  // WHMCS 官方州名单（与 StatesDropdown.js 同源同序）：文字匹配失败时（如页面被浏览器翻译改了选项文字）按位置兜底
  const WHMCS_STATES = {"US": ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming"], "CA": ["Alberta", "British Columbia", "Manitoba", "New Brunswick", "Newfoundland", "Northwest Territories", "Nova Scotia", "Nunavut", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Yukon"], "GB": ["Avon", "Aberdeenshire", "Angus", "Argyll and Bute", "Barking and Dagenham", "Barnet", "Barnsley", "Bath and North East Somerset", "Bedfordshire", "Berkshire", "Bexley", "Birmingham", "Blackburn with Darwen", "Blackpool", "Blaenau Gwent", "Bolton", "Bournemouth", "Bracknell Forest", "Bradford", "Brent", "Bridgend", "Brighton and Hove", "Bromley", "Buckinghamshire", "Bury", "Caerphilly", "Calderdale", "Cambridgeshire", "Camden", "Cardiff", "Carmarthenshire", "Ceredigion", "Cheshire", "Cleveland", "City of Bristol", "City of Edinburgh", "City of Kingston upon Hull", "City of London", "Clackmannanshire", "Conwy", "Cornwall", "Coventry", "Croydon", "Cumbria", "Darlington", "Denbighshire", "Derby", "Derbyshire", "Devon", "Doncaster", "Dorset", "Dudley", "Dumfries and Galloway", "Dundee City", "Durham", "Ealing", "East Ayrshire", "East Dunbartonshire", "East Lothian", "East Renfrewshire", "East Riding of Yorkshire", "East Sussex", "Eilean Siar (Western Isles)", "Enfield", "Essex", "Falkirk", "Fife", "Flintshire", "Gateshead", "Glasgow City", "Gloucestershire", "Greenwich", "Gwynedd", "Hackney", "Halton", "Hammersmith and Fulham", "Hampshire", "Haringey", "Harrow", "Hartlepool", "Havering", "Herefordshire", "Hertfordshire", "Highland", "Hillingdon", "Hounslow", "Inverclyde", "Isle of Anglesey", "Isle of Wight", "Islington", "Kensington and Chelsea", "Kent", "Kingston upon Thames", "Kirklees", "Knowsley", "Lambeth", "Lancashire", "Leeds", "Leicester", "Leicestershire", "Lewisham", "Lincolnshire", "Liverpool", "London", "Luton", "Manchester", "Medway", "Merthyr Tydfil", "Merton", "Merseyside", "Middlesbrough", "Middlesex", "Midlothian", "Milton Keynes", "Monmouthshire", "Moray", "Neath Port Talbot", "Newcastle upon Tyne", "Newham", "Newport", "Norfolk", "North Ayrshire", "North East Lincolnshire", "North Lanarkshire", "North Lincolnshire", "North Somerset", "North Tyneside", "North Yorkshire", "Northamptonshire", "Northumberland", "North Humberside", "Nottingham", "Nottinghamshire", "Oldham", "Orkney Islands", "Oxfordshire", "Pembrokeshire", "Perth and Kinross", "Peterborough", "Plymouth", "Poole", "Portsmouth", "Powys", "Reading", "Redbridge", "Renfrewshire", "Rhondda Cynon Taff", "Richmond upon Thames", "Rochdale", "Rotherham", "Rutland", "Salford", "Sandwell", "Sefton", "Sheffield", "Shetland Islands", "Shropshire", "Slough", "Solihull", "Somerset", "South Ayrshire", "South Humberside", "South Gloucestershire", "South Lanarkshire", "South Tyneside", "Southampton", "Southend-on-Sea", "Southwark", "South Yorkshire", "St. Helens", "Staffordshire", "Stirling", "Stockport", "Stockton-on-Tees", "Stoke-on-Trent", "Suffolk", "Sunderland", "Surrey", "Sutton", "Swansea", "Swindon", "Tameside", "Telford and Wrekin", "The Scottish Borders", "The Vale of Glamorgan", "Thurrock", "Torbay", "Torfaen", "Tower Hamlets", "Trafford", "Tyne and Wear", "Wakefield", "Walsall", "Waltham Forest", "Wandsworth", "Warrington", "Warwickshire", "West Midlands", "West Dunbartonshire", "West Lothian", "West Sussex", "West Yorkshire", "Westminster", "Wigan", "Wiltshire", "Windsor and Maidenhead", "Wirral", "Wokingham", "Wolverhampton", "Worcestershire", "Wrexham", "York", "Co. Antrim", "Co. Armagh", "Co. Down", "Co. Fermanagh", "Co. Londonderry", "Co. Tyrone"], "DE": ["Baden-Wuerttemberg", "Bayern", "Berlin", "Brandenburg", "Bremen", "Hamburg", "Hessen", "Mecklenburg-Vorpommern", "Niedersachsen", "Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland", "Sachsen", "Sachsen-Anhalt", "Schleswig-Holstein", "Thueringen"], "FR": ["Ain", "Aisne", "Allier", "Alpes-de-Haute-Provence", "Hautes-Alpes", "Alpes-Maritimes", "Ardèche", "Ardennes", "Ariège", "Aube", "Aude", "Aveyron", "Bouches-du-Rhône", "Calvados", "Cantal", "Charente", "Charente-Maritime", "Cher", "Corrèze", "Corse-du-Sud", "Haute-Corse", "Côte-d'Or", "Côtes-d'Armor", "Creuse", "Dordogne", "Doubs", "Drôme", "Eure", "Eure-et-Loir", "Finistère", "Gard", "Haute-Garonne", "Gers", "Gironde", "Hérault", "Ille-et-Vilaine", "Indre", "Indre-et-Loire", "Isère", "Jura", "Landes", "Loir-et-Cher", "Loire", "Haute-Loire", "Loire-Atlantique", "Loiret", "Lot", "Lot-et-Garonne", "Lozère", "Maine-et-Loire", "Manche", "Marne", "Haute-Marne", "Mayenne", "Meurthe-et-Moselle", "Meuse", "Morbihan", "Moselle", "Nièvre", "Nord", "Oise", "Orne", "Pas-de-Calais", "Puy-de-Dôme", "Pyrénées-Atlantiques", "Hautes-Pyrénées", "Pyrénées-Orientales", "Bas-Rhin", "Haut-Rhin", "Rhône", "Haute-Saône", "Saône-et-Loire", "Sarthe", "Savoie", "Haute-Savoie", "Paris", "Seine-Maritime", "Seine-et-Marne", "Yvelines", "Deux-Sèvres", "Somme", "Tarn", "Tarn-et-Garonne", "Var", "Vaucluse", "Vendée", "Vienne", "Haute-Vienne", "Vosges", "Yonne", "Territoire de Belfort", "Essonne", "Hauts-de-Seine", "Seine-Saint-Denis", "Val-de-Marne", "Val-d'Oise", "Guadeloupe", "Martinique", "Guyane", "La Réunion", "Mayotte"], "ES": ["ARABA/ÁLAVA", "ALBACETE", "ALICANTE", "ALMERIA", "AVILA", "BADAJOZ", "ILLES BALEARS", "BARCELONA", "BURGOS", "CACERES", "CADIZ", "CASTELLON", "CIUDAD REAL", "CORDOBA", "CORUÑA, A", "CUENCA", "GIRONA", "GRANADA", "GUADALAJARA", "GIPUZKOA", "HUELVA", "HUESCA", "JAEN", "LEON", "LLEIDA", "RIOJA, LA", "LUGO", "MADRID", "MALAGA", "MURCIA", "NAVARRA", "OURENSE", "ASTURIAS", "PALENCIA", "PALMAS, LAS", "PONTEVEDRA", "SALAMANCA", "SANTA CRUZ DE TENERIFE", "CANTABRIA", "SEGOVIA", "SEVILLA", "SORIA", "TARRAGONA", "TERUEL", "TOLEDO", "VALENCIA", "VALLADOLID", "BIZKAIA", "ZAMORA", "ZARAGOZA", "CEUTA", "MELILLA"], "IT": ["AG", "AL", "AN", "AO", "AR", "AP", "AQ", "AT", "AV", "BA", "BT", "BL", "BN", "BG", "BI", "BO", "BZ", "BS", "BR", "CA", "CL", "CB", "CI", "CE", "CT", "CZ", "CH", "CO", "CS", "CR", "KR", "CN", "EN", "FM", "FE", "FI", "FG", "FC", "FR", "GE", "GO", "GR", "IM", "IS", "SP", "LT", "LE", "LC", "LI", "LO", "LU", "MB", "MC", "MN", "MS", "MT", "ME", "MI", "MO", "NA", "NO", "NU", "OT", "OR", "PD", "PA", "PR", "PV", "PG", "PU", "PE", "PC", "PI", "PT", "PN", "PZ", "PO", "RG", "RA", "RC", "RE", "RI", "RN", "RM", "RO", "SA", "VS", "SS", "SV", "SI", "SR", "SO", "SU", "TA", "TE", "TR", "TO", "OG", "TP", "TN", "TV", "TS", "UD", "VA", "VE", "VB", "VC", "VR", "VS", "VV", "VI", "VT"], "NL": ["Drenthe", "Flevoland", "Friesland", "Gelderland", "Groningen", "Limburg", "Noord-Brabant", "Noord-Holland", "Overijssel", "Utrecht", "Zeeland", "Zuid-Holland"], "IN": ["Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattīsgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal"], "BR": ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"], "AU": ["Australian Capital Territory", "New South Wales", "Northern Territory", "Queensland", "South Australia", "Tasmania", "Victoria", "Western Australia"]};

  // 文字匹配失败时的位置兜底：WHMCS 州下拉的选项顺序与官方名单严格一致（首项是占位符），
  // 选项数对得上才敢按序号选——浏览器翻译会把选项文字改掉（如 California→加利福尼亚州），但改不了顺序
  function fillStateByPosition(el, idata) {
    const list = WHMCS_STATES[idata.country];
    if (!list || el.options.length !== list.length + 1) return false;
    const cands = stateCandidates(idata).map((x) => normTxt(x));
    const idx = list.findIndex((name) => {
      const n = normTxt(name);
      return cands.some((c) => c === n || stripArticles(c) === stripArticles(n));
    });
    if (idx < 0) return false;
    setNativeValue(el, el.options[idx + 1].value);
    return el.selectedIndex === idx + 1;
  }

  /* ================= Daimonna 接口 ================= */
  // 生成：GET /web-api/v1/generate?country&regionId&cityId&districtId&postcodeId&residential&seed&requestId&strategy&q / mode=ip-region&ip
  // 地点：GET /web-api/v1/locations/search?country&field=region|city|district|postcode&regionId&cityId&q&limit&cursor
  // 快捷：GET /web-api/v1/config/country-shortcuts ；IP 定位：GET /web-api/v1/client-context?ip=
  async function fetchIdentity(country, opts = {}) {
    const requestId = uuid();
    const params = new URLSearchParams({
      requestId, country,
      residential: String(opts.residential ?? (country === 'CN')),
      seed: requestId.slice(0, 12),
      strategy: 'random',
    });
    const f = opts.filters || {};
    for (const k of ['regionId', 'cityId', 'districtId', 'postcodeId']) if (f[k]) params.set(k, f[k]);
    if (opts.keyword) params.set('q', opts.keyword);
    if (opts.ipMode) { params.set('mode', 'ip-region'); if (opts.ip) params.set('ip', opts.ip); }
    const json = await gmJson(`${API_BASE}/v1/generate?${params}`);
    const r = json?.data?.result;
    if (!r) throw new Error('接口返回异常：' + JSON.stringify(json).slice(0, 160));
    return { identity: normalize(r, json.data.country || country), matchLevel: json.data.filterMatchLevel || '' };
  }

  async function fetchLocationItems(country, field, extra = {}) {
    const items = [];
    let cursor = null;
    for (let page = 0; page < 4; page++) {
      const params = new URLSearchParams({ country, field, limit: '200', ...extra });
      if (cursor) params.set('cursor', cursor);
      const json = await gmJson(`${API_BASE}/v1/locations/search?${params}`);
      const data = json?.data || {};
      const batch = (data[PLURAL[field]] || []).filter((x) => !x.disabled);
      items.push(...batch);
      cursor = data.nextCursor;
      if (!cursor || batch.length === 0) break;
    }
    return items;
  }

  async function searchLocationItems(country, field, extra = {}, q = '') {
    const params = new URLSearchParams({ country, field, limit: '30', ...extra });
    if (q) params.set('q', q);
    const json = await gmJson(`${API_BASE}/v1/locations/search?${params}`);
    return ((json?.data || {})[PLURAL[field]] || []).filter((x) => !x.disabled);
  }

  let shortcutsCache = null;
  async function fetchShortcuts() {
    if (!shortcutsCache) {
      const json = await gmJson(`${API_BASE}/v1/config/country-shortcuts`);
      shortcutsCache = json?.data || {};
    }
    return shortcutsCache;
  }

  async function fetchClientContext(ip) {
    const params = ip ? `?ip=${encodeURIComponent(ip)}` : '';
    const json = await gmJson(`${API_BASE}/v1/client-context${params}`);
    return json?.data || null;
  }

  function normalize(r, country) {
    const p = r.profile || {};
    const a = r.address || {};
    const c = a.components || {};
    const ext = r.extensions || {};
    const card = r.card || {};
    const cc = a.countryCode || country;

    let firstName = '', lastName = '';
    const full = (p.fullName || '').trim();
    if (full.includes(' ')) {
      const parts = full.split(/\s+/);
      if (['JP', 'CN', 'TW', 'HK', 'KR'].includes(cc)) { lastName = parts[0]; firstName = parts.slice(1).join(' '); }
      else { firstName = parts[0]; lastName = parts.slice(1).join(' '); }
    } else if (/^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(full) && full.length >= 2) {
      lastName = full.slice(0, 1); firstName = full.slice(1);
    } else { firstName = full; }

    const streetLine = [c.houseNumber, c.street].filter(Boolean).join(' ').trim() || c.buildingName || '';
    const address1 = [streetLine, c.buildingName && streetLine !== c.buildingName ? c.buildingName : '', c.unit].filter(Boolean).join(', ');
    const city = c.locality || c.postalLocality || c.district || '';

    return {
      country: cc, countryName: COUNTRY_NAME[cc] || cc,
      fullName: full, firstName, lastName,
      gender: p.gender || '', email: p.email || '', phone: p.phone || '',
      phoneLocal: (p.phone || '').replace(/^\+\d+\s*/, ''),
      dob: p.dateOfBirth || '',
      address1, address2: c.district && c.district !== city ? c.district : (c.unit || ''),
      street: streetLine, city, district: c.district || '',
      state: c.admin1 || '', stateCode: c.admin1Code || '',
      postcode: c.postcode || '',
      formattedAddress: a.formattedAddress || a.nativeAddress || '',
      nativeAddress: a.nativeAddress || '',
      postalSingle: r.addressFormats?.en?.singleLine || r.addressFormats?.native?.singleLine || '',
      mapsUrl: a.googleMaps?.openUrl || '',
      company: ext.employment?.company || '', occupation: ext.employment?.occupation || '',
      username: ext.internet?.username || '',
      password: ext.internet?.testPassword || '',
      cardNetwork: card.network || '', cardNumber: card.number || '',
      cardExpiry: card.expiry || '', cardCvc: card.cvc || '',
    };
  }

  /* ================= 表单字段识别 ================= */
  const FIELD_RULES = [
    ['cardNumber', /cc[-_ ]?number|card[-_ ]?number|credit[-_ ]?card|卡号|信用卡/i, /^(cc-number)$/],
    ['cardExpiry', /cc[-_ ]?exp|card[-_ ]?expir|expiry|exp[-_ ]?date|有效期|到期/i, /^(cc-exp)$/],
    ['cardCvc', /cc[-_ ]?csc|cvc|cvv|security[-_ ]?code|安全码/i, /^(cc-csc)$/],
    ['email', /e[-_ ]?mail|邮箱|电子邮件/i, /^(email)$/],
    ['phone', /phone|mobile|tel\b|telephone|手机|电话|連絡/i, /^(tel|tel-national)$/],
    ['postcode', /postal|zip|post[-_ ]?code|邮编|郵便番号/i, /^(postal-code)$/],
    ['dob', /birth|dob|birthday|出生|生日/i, /^(bday)$/],
    ['username', /user[-_ ]?name|用户名|账号|帳號/i, /^(username)$/],
    ['password', /password|密码|密碼/i, /^(new-password|current-password)$/],
    ['firstName', /first[-_ ]?name|given[-_ ]?name|名(?!称)|名字/i, /^(given-name)$/],
    ['lastName', /last[-_ ]?name|family[-_ ]?name|surname|姓/i, /^(family-name)$/],
    ['fullName', /full[-_ ]?name|real[-_ ]?name|contact[-_ ]?name|姓名|收件人|收货人|联系人/i, /^(name|cc-name)$/],
    ['company', /company|organization|公司|單位|单位/i, /^(organization)$/],
    ['country', /country|国家|國家|地区|地區/i, /^(country|country-name)$/],
    ['state', /state|province|region|省|州|都道府县|縣|县/i, /^(address-level1)$/],
    ['city', /city|城市|市\b|市区町村/i, /^(address-level2)$/],
    ['address2', /address[-_ ]?(line)?[-_ ]?2|addr2|apartment|suite|unit|详细地址2|门牌|楼栋/i, /^(address-line2)$/],
    ['address1', /address|street|addr|街道|地址/i, /^(street-address|address-line1)$/],
  ];

  // WHMCS 注册/结账表单字段名写死（v6vps 等大量 VPS 商家都用 WHMCS），按 name 精确匹配最稳
  const WHMCS_NAME_MAP = {
    firstname: 'firstName', lastname: 'lastName', email: 'email',
    phonenumber: 'phone', companyname: 'company',
    address1: 'address1', address2: 'address2', city: 'city',
    state: 'state', postcode: 'postcode', country: 'country',
    password: 'password', password2: 'password',
  };

  function labelTextOf(el) {
    const parts = [];
    if (el.id) {
      const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lab) parts.push(lab.textContent);
    }
    const wrapLab = el.closest('label');
    if (wrapLab) parts.push(wrapLab.textContent);
    const parent = el.closest('div,td,li,section');
    if (parent) {
      const l = parent.querySelector(':scope > label, :scope > span, :scope > div');
      if (l && l !== el) parts.push(l.textContent);
    }
    return parts.join(' ').trim();
  }

  function classifyField(el) {
    const exact = WHMCS_NAME_MAP[(el.name || '').toLowerCase()];
    if (exact) return exact;
    const ac = (el.getAttribute('autocomplete') || '').trim();
    const hay = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), labelTextOf(el)].filter(Boolean).join(' ');
    for (const [key, , acRe] of FIELD_RULES) { if (ac && acRe.test(ac)) return key; }
    for (const [key, re] of FIELD_RULES) { if (re.test(hay)) return key; }
    if (el.type === 'email') return 'email';
    if (el.type === 'tel') return 'phone';
    if (el.type === 'date' && /birth|dob/i.test(hay)) return 'dob';
    return null;
  }

  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

  function collectFields() {
    const SKIP_TYPES = ['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'image', 'reset'];
    return [...document.querySelectorAll('input, select, textarea')].filter((el) => {
      if (el.closest('#daimonna-panel')) return false;
      if (SKIP_TYPES.includes(el.type)) return false;
      if (el.disabled || el.readOnly) return false;
      if (el.offsetParent === null) return false;
      return true;
    });
  }

  // 两段式填充：先设国家并等联动脚本重建州字段，再填其余字段，最后校验修复州/国家。
  // 起因：WHMCS 的 StatesDropdown.js 在国家 change 时会删掉旧州下拉、用隐藏输入框的值重建新下拉，
  // 若按 DOM 顺序先填州后切国家，刚填好的州会被重建清空（servitro 等大量 WHMCS 站点实测）。
  async function fillForm(idata, opts) {
    const values = {
      fullName: idata.fullName, firstName: idata.firstName, lastName: idata.lastName,
      email: idata.email, phone: idata.phone, postcode: idata.postcode, dob: idata.dob,
      username: idata.username, password: idata.password, company: idata.company,
      state: idata.state, city: idata.city,
      address1: idata.address1 || idata.formattedAddress, address2: idata.address2,
      country: idata.country,
      cardNumber: opts.withCard ? idata.cardNumber : '',
      cardExpiry: opts.withCard ? idata.cardExpiry : '',
      cardCvc: opts.withCard ? idata.cardCvc : '',
    };
    // 站点密码最低长度要求（data-min-length）：统一补足一次，保证密码与确认密码一致
    const pwdMin = Math.max(0, ...[...document.querySelectorAll('input[type="password"]')]
      .map((e) => parseInt(e.getAttribute('data-min-length') || '0', 10) || 0));
    if (values.password && pwdMin && values.password.length < pwdMin) {
      const pad = 'Aa1!xY9#Qq2@';
      let v = values.password;
      while (v.length < pwdMin) v += pad[v.length % pad.length];
      values.password = v;
    }

    let filled = 0; const detail = []; const doneKeys = new Set();
    const fillOne = (el, key) => {
      if (key === 'country') {
        if (el.tagName === 'SELECT') { if (setSelectValue(el, [idata.country, idata.countryName, idata.countryName.split(' ').pop()])) { filled++; detail.push('国家'); doneKeys.add('country'); return true; } }
        else if (setNativeValue(el, idata.country)) { filled++; detail.push('国家'); doneKeys.add('country'); return true; }
        return false;
      }
      if (key === 'state' && el.tagName === 'SELECT') {
        // WHMCS 州下拉的 option 没有 value 属性、值就是州全名；法/西等国还要靠邮编反查省名
        if (setSelectValue(el, stateCandidates(idata)) || fillStateByPosition(el, idata)) { filled++; detail.push('州/省'); doneKeys.add('state'); return true; }
        return false;
      }
      let val = values[key];
      if (key === 'phone' && el.type === 'tel') val = idata.phone;
      if (!val) return false;
      if (el.tagName === 'SELECT') { if (setSelectValue(el, [val])) { filled++; detail.push(key); doneKeys.add(key); return true; } return false; }
      if (setNativeValue(el, val)) {
        filled++;
        el.style.outline = '2px solid #22c55e';
        setTimeout(() => { el.style.outline = ''; }, 1800);
        detail.push(key); doneKeys.add(key); return true;
      }
      return false;
    };

    // 第一阶段：只设国家，触发站点自己的联动（如州下拉重建）
    let countrySet = false;
    for (const el of collectFields()) {
      if (classifyField(el) === 'country' && fillOne(el, 'country')) countrySet = true;
    }
    if (countrySet) await sleepMs(700); // 等联动脚本把州字段重建完

    // 第二阶段：重新扫描 DOM（州元素可能已被替换），填其余全部字段
    const usedFullNameFallback = new Set();
    for (const el of collectFields()) {
      const key = classifyField(el);
      if (!key || key === 'country') continue;
      if (!values[key] && (key === 'firstName' || key === 'lastName') && idata.fullName && !usedFullNameFallback.has(el.form)) {
        if (setNativeValue(el, idata.fullName)) { filled++; detail.push(key); usedFullNameFallback.add(el.form); }
        continue;
      }
      fillOne(el, key);
    }

    // 第三阶段：延迟校验——若州/国家被晚到的联动脚本再次清空，补填一次
    await sleepMs(350);
    for (const el of collectFields()) {
      const key = classifyField(el);
      if (key !== 'state' && key !== 'country') continue;
      const expected = key === 'state' ? [idata.state, idata.stateCode] : [idata.country, idata.countryName];
      const cur = el.tagName === 'SELECT'
        ? (el.value || el.options[el.selectedIndex]?.textContent || '')
        : el.value;
      const okNow = expected.some((x) => x && String(cur).trim().toLowerCase() === String(x).trim().toLowerCase());
      if (!okNow) fillOne(el, key);
    }
    // 州下拉存在、但名单里确实没有对应项（如英国给的是 England、WHMCS 只有郡名）时明确上报，别静默
    let stateUnmatched = '';
    if (!doneKeys.has('state')) {
      for (const el of collectFields()) {
        if (classifyField(el) !== 'state' || el.tagName !== 'SELECT') continue;
        const curT = normTxt(el.value || el.options[el.selectedIndex]?.textContent || '');
        const okNow = stateCandidates(idata).some((x) => normTxt(x) === curT);
        if (!okNow && el.options.length > 1) stateUnmatched = idata.state || idata.stateCode;
      }
    }
    return { filled, detail, stateUnmatched };
  }

  /* ================= UI 面板 ================= */
  // 隔离宿主：整个 UI 放进 Shadow DOM——站点 CSS 伸不进来、站点脚本也删不掉我们的样式。
  // 起因：部分站点（wedos 商城、openbt 等）会覆盖/清掉页面里的外来 style，面板被打回无样式裸 HTML 掉到页面最下方；
  // 另一些站点给 button 等元素设了白色字，面板没给按钮写死颜色时就被染成白字看不见（nic.ua 实测）。
  const uiHost = document.createElement('div');
  uiHost.id = 'daimonna-host';
  uiHost.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
  document.body.appendChild(uiHost);
  let uiRoot = uiHost;
  try { uiRoot = uiHost.attachShadow({ mode: 'open' }); } catch (e) { /* 极老浏览器退回普通容器 */ }
  const PANEL_CSS = `
    #daimonna-fab{position:fixed;right:18px;bottom:18px;z-index:2147483646;background:#2563eb;color:#fff;border:none;border-radius:999px;padding:11px 16px;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(37,99,235,.45);}
    #daimonna-fab:hover{background:#1d4ed8}
    #daimonna-panel{position:fixed;right:18px;bottom:66px;z-index:2147483646;width:356px;max-width:calc(100vw - 24px);background:#fff;color:#111827;color-scheme:light;border:1px solid #e5e7eb;border-radius:14px;box-shadow:0 16px 48px rgba(0,0,0,.22);font-size:13px;overflow:hidden;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;}
    #daimonna-panel.open{display:block}
    #daimonna-panel header{display:flex;justify-content:space-between;align-items:center;background:#eff6ff;padding:10px 12px;font-weight:700;}
    #daimonna-panel header button{background:none;border:none;cursor:pointer;font-size:16px;color:#6b7280;-webkit-text-fill-color:#6b7280;}
    #daimonna-panel .body{padding:12px;display:flex;flex-direction:column;gap:8px;max-height:68vh;overflow:auto;}
    #daimonna-panel .row{display:flex;gap:8px;align-items:center;}
    #daimonna-panel select,#daimonna-panel input[type="text"]{width:100%;padding:8px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#111827;-webkit-text-fill-color:#111827;font-size:13px;box-sizing:border-box;}
    #daimonna-panel select:disabled,#daimonna-panel input:disabled{background:#f3f4f6;color:#9ca3af;}
    #daimonna-panel .btn{flex:1;padding:9px 6px;border-radius:9px;border:1px solid #d1d5db;background:#fff;color:#111827;-webkit-text-fill-color:#111827;cursor:pointer;font-weight:600;font-size:13px;}
    #daimonna-panel .btn.primary{background:#2563eb;color:#fff;-webkit-text-fill-color:#fff;border-color:#2563eb;}
    #daimonna-panel .btn:disabled{opacity:.55;cursor:wait;}
    #daimonna-panel .btn.small{flex:0 0 auto;padding:5px 10px;font-size:12px;}
    #daimonna-panel label.chk{display:flex;gap:6px;align-items:center;color:#374151;cursor:pointer;}
    #daimonna-panel .flabel{color:#6b7280;font-size:12px;margin-bottom:-4px;}
    #daimonna-panel .combo{position:relative;}
    #daimonna-panel .combo-list{position:absolute;left:0;right:0;top:calc(100% + 4px);background:#fff;border:1px solid #d1d5db;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.18);max-height:190px;overflow:auto;z-index:30;display:none;}
    #daimonna-panel .combo-list.open{display:block}
    #daimonna-panel .combo-item{padding:7px 10px;cursor:pointer;display:flex;justify-content:space-between;gap:8px;}
    #daimonna-panel .combo-item:hover{background:#eff6ff}
    #daimonna-panel .combo-item .cnt{color:#9ca3af;font-size:11px;white-space:nowrap;}
    #daimonna-panel .combo-item.none{color:#9ca3af;cursor:default;}
    #daimonna-panel .chips{display:flex;flex-wrap:wrap;gap:5px;}
    #daimonna-panel .chip{border:1px solid #bfdbfe;background:#eff6ff;color:#1d4ed8;-webkit-text-fill-color:#1d4ed8;border-radius:999px;padding:3px 9px;font-size:12px;cursor:pointer;}
    #daimonna-panel .chip:hover{background:#dbeafe}
    #daimonna-panel .sect{border-top:1px dashed #e5e7eb;padding-top:8px;}
    #daimonna-panel .sect-title{font-weight:700;font-size:12px;color:#374151;margin-bottom:5px;}
    #daimonna-preview .item{display:flex;gap:6px;padding:3px 0;cursor:pointer;border-radius:6px;}
    #daimonna-preview .item:hover{background:#f3f4f6;}
    #daimonna-preview .k{color:#6b7280;flex:0 0 64px;}
    #daimonna-preview .v{word-break:break-all;font-weight:500;}
    #daimonna-panel .hist-item{display:flex;gap:6px;align-items:center;padding:4px 0;}
    #daimonna-panel .hist-item .info{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer;}
    #daimonna-panel .hist-item .info:hover{color:#2563eb}
    #daimonna-panel .hint{color:#9ca3af;font-size:12px;line-height:1.5;}
    #daimonna-panel a{color:#2563eb;}
  `;
  // 关键：构造式样式表（adoptedStyleSheets）不受站点 CSP 的 style-src 拦截；
  // 普通 <style> 元素在 maxmind 这类带 nonce 型 style-src 的站点会被 CSP 直接拦掉，
  // 面板随即失去全部样式、连 display:none 都没了，裸内容溢到页面上（用户实测「打开就不正常显示」）。
  try {
    if (uiRoot.host && 'adoptedStyleSheets' in uiRoot) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(PANEL_CSS);
      uiRoot.adoptedStyleSheets = [sheet];
    }
  } catch (e) { /* 不支持构造式样式表的老浏览器走下面的 <style> 兜底 */ }
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  uiRoot.appendChild(style);

  const fab = document.createElement('button');
  fab.id = 'daimonna-fab';
  fab.textContent = '🪪 地址填充';
  fab.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483646;background:#2563eb;color:#fff;-webkit-text-fill-color:#fff;border:none;border-radius:999px;padding:11px 16px;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 8px 24px rgba(37,99,235,.45);pointer-events:auto;';
  fab.style.display = 'none';
  uiRoot.appendChild(fab);

  const panel = document.createElement('div');
  panel.id = 'daimonna-panel';
  panel.innerHTML = `
    <header><span>Daimonna 身份生成 <small style="color:#6b7280;font-weight:400">v1.2.4</small></span><button id="dm-close" title="关闭">✕</button></header>
    <div class="body">
      <span class="flabel">国家 / 地区</span>
      <select id="dm-country">${COUNTRIES.map(([c, n]) => `<option value="${c}">${n}</option>`).join('')}</select>
      <span class="flabel">州 / 省（可选）</span>
      <select id="dm-region"><option value="">全部州/省</option></select>
      <span class="flabel">城市（可选，可输入搜索）</span>
      <div class="combo"><input type="text" id="dm-city" placeholder="全部城市" autocomplete="off"><div class="combo-list" id="dm-city-list"></div></div>
      <span class="flabel">区县（可选，可输入搜索）</span>
      <div class="combo"><input type="text" id="dm-district" placeholder="先选城市" autocomplete="off" disabled><div class="combo-list" id="dm-district-list"></div></div>
      <span class="flabel">邮编（可选，可输入搜索）</span>
      <div class="combo"><input type="text" id="dm-postcode" placeholder="先选城市" autocomplete="off" disabled><div class="combo-list" id="dm-postcode-list"></div></div>
      <div id="dm-shortcuts"></div>
      <span class="flabel">地址关键词（可选，必须出现在地址里，如 Seattle）</span>
      <input type="text" id="dm-keyword" placeholder="留空不限" autocomplete="off">
      <div class="row">
        <label class="chk"><input type="checkbox" id="dm-residential"> 住宅地址</label>
        <label class="chk"><input type="checkbox" id="dm-with-card"> 填充测试银行卡</label>
      </div>
      <div class="row">
        <button class="btn primary" id="dm-gen-fill">⚡ 生成并填充</button>
        <button class="btn" id="dm-gen-only">仅生成预览</button>
      </div>
      <div class="row">
        <button class="btn" id="dm-batch">批量生成 ×5</button>
        <button class="btn" id="dm-fill-last">填充当前这套</button>
        <button class="btn" id="dm-copy-all">复制全部</button>
      </div>
      <div class="sect">
        <div class="sect-title">📍 按 IP 地区生成</div>
        <div class="row">
          <input type="text" id="dm-ip" placeholder="IP 地址（留空 = 你当前 IP）" autocomplete="off">
          <button class="btn small" id="dm-ip-ctx">检测</button>
          <button class="btn small" id="dm-ip-gen">生成并填充</button>
        </div>
        <div class="hint" id="dm-ip-info"></div>
      </div>
      <div id="daimonna-preview" class="sect" style="display:none"></div>
      <div class="sect" id="dm-history-sect" style="display:none"><div class="sect-title">🕘 历史生成（点条目预览，点填充直接用）</div><div id="dm-history"></div></div>
      <div class="sect" id="dm-fav-sect" style="display:none"><div class="sect-title">⭐ 收藏（点条目预览，点填充直接用）</div><div id="dm-favorites"></div></div>
      <div class="row"><button class="btn" id="dm-fav-add">⭐ 收藏当前这套</button><button class="btn" id="dm-clear-hist">清空历史</button></div>
      <div class="row"><span class="flabel" style="margin:0">悬浮钮显示</span><select id="dm-show-mode" style="flex:1"><option value="auto">自动：仅注册/结账页出现</option><option value="always">总是显示</option></select></div>
      <div class="hint">快捷键 Alt+Shift+F 快速生成并填充；没出现悬浮钮时，点浏览器工具栏的油猴图标 → 本脚本菜单也能打开面板。预览里点任意行可复制。数据来自 address.daimonna.com，银行卡为测试数据、请勿用于真实支付。</div>
    </div>`;
  panel.style.cssText = 'position:fixed;right:18px;bottom:66px;z-index:2147483646;width:356px;max-width:calc(100vw - 24px);background:#fff;color:#111827;-webkit-text-fill-color:#111827;border:1px solid #e5e7eb;border-radius:14px;box-shadow:0 16px 48px rgba(0,0,0,.22);font-size:13px;overflow:hidden;display:none;pointer-events:auto;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;';
  uiRoot.appendChild(panel);

  /* ================= 状态 ================= */
  const countrySel = panel.querySelector('#dm-country');
  const regionSel = panel.querySelector('#dm-region');
  const keywordInput = panel.querySelector('#dm-keyword');
  const residentialChk = panel.querySelector('#dm-residential');
  const withCardChk = panel.querySelector('#dm-with-card');
  let current = GM_getValue('dm_last', null);
  let history = GM_getValue('dm_history', []);
  let favorites = GM_getValue('dm_favorites', []);

  countrySel.value = GM_getValue('dm_country', 'US');
  withCardChk.checked = GM_getValue('dm_with_card', false);
  residentialChk.checked = GM_getValue('dm_residential', countrySel.value === 'CN');
  withCardChk.addEventListener('change', () => GM_setValue('dm_with_card', withCardChk.checked));
  residentialChk.addEventListener('change', () => GM_setValue('dm_residential', residentialChk.checked));

  function currentFilters() {
    return {
      regionId: regionSel.value || null,
      cityId: cityCombo.selected?.id || null,
      districtId: districtCombo.selected?.id || null,
      postcodeId: postcodeCombo.selected?.id || null,
    };
  }
  function saveFilters() {
    GM_setValue('dm_filters', {
      country: countrySel.value,
      regionId: regionSel.value || null,
      city: cityCombo.selected, district: districtCombo.selected, postcode: postcodeCombo.selected,
    });
  }

  /* ================= 级联地点选择 ================= */
  async function loadRegions(restoreId) {
    regionSel.innerHTML = '<option value="">加载中…</option>';
    regionSel.disabled = true;
    try {
      const items = await fetchLocationItems(countrySel.value, 'region');
      regionSel.innerHTML = '<option value="">全部州/省</option>' + items.map((it) =>
        `<option value="${esc(it.id)}">${esc(it.label || it.value)}</option>`).join('');
      regionSel.disabled = false;
      if (restoreId && items.some((x) => String(x.id) === String(restoreId))) regionSel.value = String(restoreId);
    } catch (e) {
      regionSel.innerHTML = '<option value="">加载失败，点国家重选可重试</option>';
      regionSel.disabled = false;
    }
    onRegionChange(false);
  }

  function makeCombo(input, listEl, field, getExtra, onChange) {
    const combo = {
      selected: null,
      _timer: null,
      async load(q = '') {
        listEl.innerHTML = '<div class="combo-item none">加载中…</div>';
        listEl.classList.add('open');
        try {
          const items = await searchLocationItems(countrySel.value, field, getExtra(), q);
          if (!items.length) { listEl.innerHTML = '<div class="combo-item none">无匹配（可留空不限）</div>'; return; }
          listEl.innerHTML = items.map((it, i) => `<div class="combo-item" data-i="${i}"><span>${esc(it.label || it.value)}</span><span class="cnt">${it.availableCount ?? ''}</span></div>`).join('');
          listEl.querySelectorAll('.combo-item[data-i]').forEach((node) => node.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            combo.setSelected(items[Number(node.dataset.i)]);
            listEl.classList.remove('open');
          }));
        } catch (e) { listEl.innerHTML = '<div class="combo-item none">加载失败，稍后重试</div>'; }
      },
      setSelected(item) {
        combo.selected = item ? { id: String(item.id), value: item.value, label: item.label || item.value, regionId: item.regionId || null } : null;
        input.value = item ? (item.label || item.value) : '';
        onChange && onChange(combo.selected);
      },
      reset(placeholder, disabled) {
        combo.selected = null; input.value = ''; input.placeholder = placeholder; input.disabled = !!disabled;
        listEl.classList.remove('open');
      },
    };
    input.addEventListener('focus', () => { if (!input.disabled) combo.load(input.value.trim() === (combo.selected?.label || '') ? '' : input.value.trim()); });
    input.addEventListener('input', () => {
      if (combo.selected && input.value !== combo.selected.label) { combo.selected = null; onChange && onChange(null); }
      clearTimeout(combo._timer);
      combo._timer = setTimeout(() => combo.load(input.value.trim()), 300);
    });
    input.addEventListener('blur', () => setTimeout(() => listEl.classList.remove('open'), 150));
    return combo;
  }

  const cityCombo = makeCombo(panel.querySelector('#dm-city'), panel.querySelector('#dm-city-list'), 'city',
    () => (regionSel.value ? { regionId: regionSel.value } : {}),
    (sel) => {
      // 未选州时从城市自带 regionId 反填州
      if (sel && !regionSel.value && sel.regionId && [...regionSel.options].some((o) => o.value === String(sel.regionId))) {
        regionSel.value = String(sel.regionId);
      }
      districtCombo.reset('全部区县', !sel);
      postcodeCombo.reset('全部邮编', !sel);
      saveFilters();
    });
  const districtCombo = makeCombo(panel.querySelector('#dm-district'), panel.querySelector('#dm-district-list'), 'district',
    () => ({ ...(regionSel.value ? { regionId: regionSel.value } : {}), ...(cityCombo.selected ? { cityId: cityCombo.selected.id } : {}) }),
    () => saveFilters());
  const postcodeCombo = makeCombo(panel.querySelector('#dm-postcode'), panel.querySelector('#dm-postcode-list'), 'postcode',
    () => ({ ...(regionSel.value ? { regionId: regionSel.value } : {}), ...(cityCombo.selected ? { cityId: cityCombo.selected.id } : {}) }),
    () => saveFilters());

  function onRegionChange(cascade = true) {
    if (cascade) { cityCombo.reset('全部城市', false); districtCombo.reset('先选城市', true); postcodeCombo.reset('先选城市', true); }
    saveFilters();
  }
  regionSel.addEventListener('change', () => onRegionChange(true));

  /* ================= 快捷地区（与官网同源） ================= */
  async function renderShortcuts() {
    const box = panel.querySelector('#dm-shortcuts');
    box.innerHTML = '';
    try {
      const all = await fetchShortcuts();
      const cfg = all[countrySel.value];
      if (!cfg) return;
      const groups = [];
      if (cfg.specialAreas?.length) groups.push([cfg.specialAreaTitle?.['zh-CN'] || '特殊地区', cfg.specialAreas]);
      if (cfg.adminShortcuts?.length) groups.push(['快捷州/省', cfg.adminShortcuts]);
      if (cfg.popularCities?.length) groups.push(['热门城市', cfg.popularCities]);
      for (const [title, items] of groups) {
        const t = document.createElement('div');
        t.className = 'flabel'; t.textContent = title;
        const row = document.createElement('div');
        row.className = 'chips';
        for (const sc of items) {
          const chip = document.createElement('button');
          chip.className = 'chip';
          chip.textContent = sc.label?.['zh-CN'] || sc.label?.en || sc.value;
          chip.addEventListener('click', () => applyShortcut(sc));
          row.appendChild(chip);
        }
        box.appendChild(t); box.appendChild(row);
      }
    } catch (e) { /* 快捷区加载失败不影响主功能 */ }
  }

  async function applyShortcut(sc) {
    const o = sc.option || {};
    try {
      if (o.field === 'region') {
        if ([...regionSel.options].some((x) => x.value === String(o.id))) { regionSel.value = String(o.id); onRegionChange(true); }
        toast('已选州/省：' + (sc.label?.['zh-CN'] || o.value));
      } else if (o.field === 'city') {
        if (o.regionId && [...regionSel.options].some((x) => x.value === String(o.regionId))) {
          regionSel.value = String(o.regionId); cityCombo.reset('全部城市', false); districtCombo.reset('先选城市', true); postcodeCombo.reset('先选城市', true);
        }
        cityCombo.setSelected({ id: o.id, value: o.value, label: o.value, regionId: o.regionId || null });
        toast('已选城市：' + (sc.label?.['zh-CN'] || o.value));
      }
    } catch (e) { toast('快捷选择失败：' + e.message, false); }
  }

  /* ================= 预览 / 历史 / 收藏 ================= */
  function renderPreview(d) {
    const box = panel.querySelector('#daimonna-preview');
    const rows = [
      ['姓名', d.fullName], ['名/姓', `${d.firstName} / ${d.lastName}`],
      ['邮箱', d.email], ['电话', d.phone], ['生日', d.dob],
      ['地址', d.address1], ['城市', d.city], ['州/省', `${d.state} (${d.stateCode})`],
      ['邮编', d.postcode], ['国家', `${d.countryName}`],
      ['完整地址', d.formattedAddress], ['邮寄单行', d.postalSingle],
      ['公司', d.company], ['职业', d.occupation],
      ['用户名', d.username], ['密码', d.password],
      ['测试卡', `${d.cardNetwork} ${d.cardNumber} ${d.cardExpiry} CVC ${d.cardCvc}`],
    ].filter(([, v]) => v && !String(v).includes('undefined'));
    box.innerHTML = '<div class="sect-title">当前这套（点任意行复制）</div>' + rows.map(([k, v]) =>
      `<div class="item" data-v="${esc(v)}"><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`).join('')
      + (d.mapsUrl ? `<div class="item"><span class="k">地图</span><span class="v"><a href="${esc(d.mapsUrl)}" target="_blank" rel="noopener">在 Google 地图查看真实位置</a></span></div>` : '');
    box.style.display = 'block';
    box.querySelectorAll('.item[data-v]').forEach((it) => it.addEventListener('click', () => {
      GM_setClipboard(it.dataset.v); toast('已复制：' + it.dataset.v.slice(0, 40));
    }));
  }

  function renderList(el, sectEl, list, kind) {
    sectEl.style.display = list.length ? 'block' : 'none';
    el.innerHTML = '';
    list.forEach((d, i) => {
      const row = document.createElement('div');
      row.className = 'hist-item';
      row.innerHTML = `<span class="info" title="${esc(d.formattedAddress)}">${esc(d.fullName)} · ${esc(d.city || '')} ${esc(d.stateCode || '')} · ${esc(d.country)}</span>`;
      const fillBtn = document.createElement('button'); fillBtn.className = 'btn small'; fillBtn.textContent = '填充';
      fillBtn.addEventListener('click', () => { setCurrent(d); doFill(d); });
      const delBtn = document.createElement('button'); delBtn.className = 'btn small'; delBtn.textContent = '删';
      delBtn.addEventListener('click', () => {
        if (kind === 'history') { history.splice(i, 1); GM_setValue('dm_history', history); renderHistory(); }
        else { favorites.splice(i, 1); GM_setValue('dm_favorites', favorites); renderFavorites(); }
      });
      row.querySelector('.info').addEventListener('click', () => setCurrent(d));
      row.appendChild(fillBtn); row.appendChild(delBtn);
      el.appendChild(row);
    });
  }
  function renderHistory() { renderList(panel.querySelector('#dm-history'), panel.querySelector('#dm-history-sect'), history, 'history'); }
  function renderFavorites() { renderList(panel.querySelector('#dm-favorites'), panel.querySelector('#dm-fav-sect'), favorites, 'fav'); }
  function setCurrent(d) { current = d; GM_setValue('dm_last', d); renderPreview(d); }
  function pushHistory(d) {
    history = [d, ...history.filter((x) => x.formattedAddress !== d.formattedAddress || x.email !== d.email)].slice(0, 10);
    GM_setValue('dm_history', history); renderHistory();
  }

  /* ================= 生成与填充 ================= */
  async function doFill(d) {
    const { filled, detail, stateUnmatched } = await fillForm(d, { withCard: withCardChk.checked });
    const warn = stateUnmatched ? `；⚠️ 州下拉里没有「${stateUnmatched}」对应的选项，请手动选一下州` : '';
    toast(filled > 0 ? `✅ 已填充 ${filled} 个字段（${[...new Set(detail)].join('、')}）${warn}` : '⚠️ 这套已生成，但本页没识别到可填充的表单字段，可点预览逐行复制' + warn, filled > 0);
    return filled;
  }

  function genOpts() {
    return { filters: currentFilters(), residential: residentialChk.checked, keyword: keywordInput.value.trim() };
  }

  async function generate(fill, extra = {}) {
    await ensureInit();
    const btns = panel.querySelectorAll('.btn');
    btns.forEach((b) => b.disabled = true);
    try {
      toast('正在生成 ' + countrySel.value + ' 地址…');
      const { identity, matchLevel } = await fetchIdentity(countrySel.value, { ...genOpts(), ...extra });
      setCurrent(identity); pushHistory(identity);
      setPanelOpen(true);
      const note = matchLevel && matchLevel !== 'exact' ? '（所选地区无精确地址，已用最接近结果）' : '';
      if (fill) { await doFill(identity); if (note) toast('已生成并填充' + note); }
      else toast('✅ 已生成' + note + '，点任意行可复制');
      return identity;
    } catch (e) { toast('生成失败：' + e.message, false); return null; }
    finally { btns.forEach((b) => b.disabled = false); }
  }

  async function generateBatch() {
    await ensureInit();
    const btns = panel.querySelectorAll('.btn');
    btns.forEach((b) => b.disabled = true);
    let ok = 0;
    try {
      for (let i = 0; i < 5; i++) {
        toast(`批量生成中 ${i + 1}/5…`);
        try {
          const { identity } = await fetchIdentity(countrySel.value, genOpts());
          if (i === 0) setCurrent(identity);
          pushHistory(identity); ok++;
        } catch (e) { /* 单套失败跳过 */ }
      }
      setPanelOpen(true);
      toast(ok ? `✅ 批量生成完成 ${ok}/5 套，都在下方历史里，点「填充」即可用` : '批量生成全部失败，请检查网络', ok > 0);
    } finally { btns.forEach((b) => b.disabled = false); }
  }

  /* ================= 悬浮钮可见性：默认只在注册/结账页出现 ================= */
  let showMode = GM_getValue('dm_show_mode', 'auto');
  let forceShowFab = false;
  function detectSignupPage() {
    try {
      if (/(register|signup|sign-up|sign_up|checkout|billing|create[-_]?account|注册|结账|結帳)/i.test(location.pathname + location.search)) return true;
      let fillable = 0, hasPassword = false;
      for (const el of collectFields()) {
        if (el.type === 'password') hasPassword = true;
        if (classifyField(el)) fillable++;
        if (fillable >= 5) return true;
      }
      return hasPassword && fillable >= 4;
    } catch (e) { return false; }
  }
  function refreshFab() {
    fab.style.display = (showMode === 'always' || forceShowFab || detectSignupPage()) ? '' : 'none';
  }
  const showModeSel = panel.querySelector('#dm-show-mode');
  showModeSel.value = showMode;
  showModeSel.addEventListener('change', () => { showMode = showModeSel.value; GM_setValue('dm_show_mode', showMode); refreshFab(); });
  // 单页应用里表单是后加载的：监听 DOM 变化重新检测
  let fabTimer = null;
  new MutationObserver((muts) => {
    if (document.hidden) return;
    const relevant = muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1
      && (n.matches?.('form,input,select,textarea') || n.querySelector?.('form,input,select,textarea'))));
    if (!relevant) return;
    clearTimeout(fabTimer); fabTimer = setTimeout(refreshFab, 800);
  }).observe(document.body, { childList: true, subtree: true });
  // 油猴菜单：任何页面都能手动打开（点工具栏油猴图标 → 本脚本名下）
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('🪪 打开 Daimonna 面板', () => { forceShowFab = true; refreshFab(); setPanelOpen(true); });
    GM_registerMenuCommand('⚡ Daimonna 生成并填充', () => { generate(true); });
  }
  refreshFab();

  /* ================= 事件绑定 ================= */
  fab.addEventListener('click', () => setPanelOpen(!panel.classList.contains('open')));
  panel.querySelector('#dm-close').addEventListener('click', () => setPanelOpen(false));
  countrySel.addEventListener('change', () => {
    GM_setValue('dm_country', countrySel.value);
    residentialChk.checked = countrySel.value === 'CN';
    cityCombo.reset('全部城市', false); districtCombo.reset('先选城市', true); postcodeCombo.reset('先选城市', true);
    loadRegions(); renderShortcuts();
  });
  panel.querySelector('#dm-gen-fill').addEventListener('click', () => generate(true));
  panel.querySelector('#dm-gen-only').addEventListener('click', () => generate(false));
  panel.querySelector('#dm-batch').addEventListener('click', () => generateBatch());
  panel.querySelector('#dm-fill-last').addEventListener('click', () => { if (!current) return toast('还没有生成过，先点「生成并填充」', false); doFill(current); });
  panel.querySelector('#dm-copy-all').addEventListener('click', () => {
    if (!current) return toast('还没有生成过', false);
    GM_setClipboard([current.fullName, current.address1, `${current.city}, ${current.state} ${current.postcode}`, current.countryName, current.phone, current.email].filter(Boolean).join('\n'));
    toast('已复制全部信息');
  });
  panel.querySelector('#dm-fav-add').addEventListener('click', () => {
    if (!current) return toast('还没有可收藏的，先生成一套', false);
    if (favorites.some((x) => x.email === current.email && x.formattedAddress === current.formattedAddress)) return toast('这套已经在收藏里了');
    favorites = [current, ...favorites].slice(0, 20);
    GM_setValue('dm_favorites', favorites); renderFavorites();
    toast('⭐ 已收藏');
  });
  panel.querySelector('#dm-clear-hist').addEventListener('click', () => { history = []; GM_setValue('dm_history', history); renderHistory(); toast('历史已清空'); });

  panel.querySelector('#dm-ip-ctx').addEventListener('click', async () => {
    const info = panel.querySelector('#dm-ip-info');
    info.textContent = '检测中…';
    try {
      const ctx = await fetchClientContext(panel.querySelector('#dm-ip').value.trim() || undefined);
      if (!ctx) { info.textContent = '检测失败'; return; }
      info.textContent = `定位：${ctx.country || ''} · ${ctx.region || ''} · ${ctx.city || ''} · 邮编 ${ctx.postalCode || '未知'}${ctx.supported ? '' : '（该地区不支持生成）'}`;
      if (ctx.publicIp && !panel.querySelector('#dm-ip').value.trim()) panel.querySelector('#dm-ip').value = '';
    } catch (e) { info.textContent = '检测失败：' + e.message; }
  });
  panel.querySelector('#dm-ip-gen').addEventListener('click', async () => {
    const ip = panel.querySelector('#dm-ip').value.trim();
    await generate(true, { ipMode: true, ip: ip || undefined, filters: {} });
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyF') { e.preventDefault(); generate(true); }
  });

  /* ================= 初始化（懒加载） ================= */
  // 以前每个页面一打开就发两个接口请求（州列表+快捷配置），普通页面根本用不上；
  // 改为首次打开面板或首次生成时才初始化，非注册页上脚本几乎零存在感。
  let inited = false;
  function setPanelOpen(open) {
    panel.classList.toggle('open', open);
    panel.style.display = open ? 'block' : 'none';
    if (open) ensureInit();
  }
  async function ensureInit() {
    if (inited) return;
    inited = true;
    const saved = GM_getValue('dm_filters', null);
    await loadRegions(saved && saved.country === countrySel.value ? saved.regionId : null);
    if (saved && saved.country === countrySel.value) {
      if (saved.city) { cityCombo.setSelected(saved.city); }
      if (saved.city && saved.district) districtCombo.setSelected(saved.district);
      if (saved.city && saved.postcode) postcodeCombo.setSelected(saved.postcode);
    }
    renderShortcuts();
    if (current) renderPreview(current);
    renderHistory(); renderFavorites();
  }
})();
