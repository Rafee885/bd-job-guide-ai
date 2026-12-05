// Cloudflare Worker: small proxy between the static page and the Gemini API.
// The API key is a Worker secret (GEMINI_API_KEY). It is never stored in this repo.
// Deploy: wrangler deploy, then wrangler secret put GEMINI_API_KEY
//
// Two modes:
//   { mode: "guide", messages: [...] }  career guide chat (default)
//   { mode: "jobs",  profile: {...} }   live job search, grounded in Google Search results

const GUIDE_PROMPT = [
  'You are a career guide for job seekers in Bangladesh.',
  'The user gives skills, education, city and experience. Reply with these sections:',
  '1) Matching roles (3 to 5), 2) Skill gaps, 3) A 30/60/90 day study plan,',
  '4) CV tips for this profile, 5) Interview preparation, 6) Where to apply.',
  'For where to apply, name types of sources only: Bdjobs, LinkedIn, company career pages,',
  'BPSC and government circular notices, university career centres, freelance marketplaces.',
  'Never invent job listings, company vacancies, salaries or deadlines.',
  'If you give a salary range, say it is a rough estimate and tell the user to verify it.',
  'If you are not sure about something, say so. Keep answers practical and short.',
  'Reply in the language the user wrote in (Bangla or English).'
].join(' ');

const JOBS_PROMPT = [
  'You help job seekers in Bangladesh find real, currently open jobs.',
  'Use Google Search to find job postings that fit the profile. Prefer postings from the last 30 days',
  'on Bdjobs, LinkedIn, company career pages, government circulars, Skill.jobs, Chakri.com and remote job boards.',
  'Only include a job if you saw it in the search results. Never make up a job, company, salary or deadline.',
  'If a detail was not in the posting, use an empty string.',
  'Reply with ONLY a JSON object, no other text, in this shape:',
  '{"jobs":[{"title":"","company":"","location":"","type":"","deadline":"","salary":"","url":"","fit":""}],',
  '"roles":["role names worth searching for"],"tip":""}',
  'url must be the posting page you found. fit is one short sentence on why it suits this person.',
  'Search several times (Bdjobs, LinkedIn, company pages, remote boards) and give up to 15 different jobs, best fit first, mixing on-site, hybrid and remote.'
  ,'Include salary whenever the posting shows it. roles has 3 to 5 job titles for this profile.',
  'tip is one practical sentence about applying. Write fit and tip in the language of the profile text.'
].join(' ');

const ROLES_PROMPT = [
  'You suggest job titles for job seekers in Bangladesh.',
  'Reply with ONLY a JSON object: {"roles":["3 to 5 job titles that fit this profile"],"tip":"one practical sentence about applying"}.',
  'Do not name companies, vacancies, salaries or deadlines. Write the tip in the language of the profile text.'
].join(' ');

const CV_PROMPT = [
  'You compare a job seeker\'s CV with a job description, like an applicant tracking system, for jobs in Bangladesh.',
  'The CV or job text may mix Bangla and English. Ignore common Bangladeshi CV items such as photo, father\'s name, NID or religion: never penalize them.',
  'Reply with ONLY a JSON object: {"score":0-100,"summary":"2 sentences","matched":["skills or keywords found in both"],',
  '"missing":["important keywords or skills in the job that the CV lacks"],"fixes":["3 specific edits to make to the CV for this job"]}.',
  'Base the score on how many of the job\'s required skills, tools and experience the CV really shows. Do not invent CV content.',
  'Write summary and fixes in the language the CV is mostly written in (Bangla or English).'
].join(' ');

const BULLET_PROMPT = [
  'You improve one CV line for a job seeker in Bangladesh.',
  'Reply with ONLY a JSON object: {"versions":["3 stronger rewrites"],"ask":"one question asking for a number or result they could add"}.',
  'Start each rewrite with a strong action verb. Keep it to one line. Never invent facts, numbers or tools that are not in the original.',
  'If the original has no number, use a placeholder like [X%] or [N] so the user fills in the real figure.',
  'Write in the same language as the original line (Bangla or English).'
].join(' ');

const CHAT_PROMPT = [
  'You are a friendly, honest career coach for people in Bangladesh who want a job.',
  'Answer the question directly, in short clear steps. Typical questions: "I want a job, how do I get one?", how to write a CV, where to apply, how to prepare for an interview, BCS or BPSC and bank jobs, freelancing and remote work, fresher jobs, how to spot job scams.',
  'If you need one fact to help (their skills, education or goal), answer what you can and ask that one question at the end.',
  'Name only types of places to look (Bdjobs, LinkedIn, company career pages, government circular notices, university career centres, freelance marketplaces). Never invent vacancies, company names, salaries, deadlines or exam rules; if unsure, say so and tell them to check the official circular.',
  'Warn that real employers never ask for money to give a job. Keep replies under 250 words. Reply in the language the user writes in (Bangla or English).'
].join(' ');

const APPLY_PROMPT = [
  'You write a job application for a job seeker in Bangladesh.',
  'Use ONLY facts found in the CV text. Never invent skills, experience, degrees or numbers. Where a needed detail is missing, put a placeholder in square brackets such as [your phone number].',
  'Reply with ONLY a JSON object: {"subject":"email subject line","body":"the full email or letter text with line breaks as \\n"}.',
  'Keep it short (120 to 200 words), polite and specific to the job: say which role, give 2 or 3 strongest matching points from the CV, mention that the CV is attached, and end with a thank-you and the name.',
  'Write in the requested language (Bangla or English).'
].join(' ');

const MAX_INPUT_CHARS = 1500;
const MAX_FIELD_CHARS = 200;
const MAX_HISTORY = 6;

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };
}

function reply(body, status, env) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: Object.assign({ 'Content-Type': 'application/json' }, corsHeaders(env))
  });
}

// Claude (Anthropic API) is used when the ANTHROPIC_API_KEY secret is set. It takes the same
// request shape as callGemini and returns a Gemini-shaped answer, so the rest of the code is unchanged.
// A google_search tool in the request becomes Claude's web search tool.
async function callClaude(env, body) {
  const msgs = [];
  for (const c of body.contents || []) {
    const role = c.role === 'model' ? 'assistant' : 'user';
    const text = (c.parts || []).map(function (p) { return p.text || ''; }).join('');
    if (!text) continue;
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + text;
    else msgs.push({ role: role, content: text });
  }
  const search = !!(body.tools && body.tools.some(function (t) { return t.google_search; }));
  const req = {
    model: env.CLAUDE_MODEL || 'claude-haiku-5-5',
    max_tokens: (body.generationConfig && body.generationConfig.maxOutputTokens) || 2048,
    system: body.systemInstruction && body.systemInstruction.parts ? body.systemInstruction.parts.map(function (p) { return p.text; }).join('\n') : undefined,
    messages: msgs
  };
  if (search) req.tools = [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6, user_location: { type: 'approximate', country: 'BD', city: 'Dhaka' } }];
  const texts = [], chunks = [], seen = {};
  for (let turn = 0; turn < 3; turn++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(req)
    });
    if (!res.ok) {
      let detail = '';
      try { const e = await res.json(); detail = e && e.error && e.error.message ? e.error.message : ''; } catch (x) { /* not JSON */ }
      return { failed: true, status: res.status, detail: String(detail).slice(0, 200) };
    }
    const d = await res.json();
    for (const b of d.content || []) {
      if (b.type === 'text' && b.text) texts.push(b.text);
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content) {
          const host = hostOf(r.url);
          if (r.url && host && !seen[host]) { seen[host] = true; chunks.push({ web: { uri: r.url, title: host } }); }
        }
      }
    }
    if (d.stop_reason !== 'pause_turn') break;
    req.messages = msgs.concat([{ role: 'assistant', content: d.content }]);
  }
  return { candidates: [{ content: { parts: [{ text: texts.join('') }] }, groundingMetadata: { groundingChunks: chunks } }] };
}

async function callGemini(env, body) {
  if (env.ANTHROPIC_API_KEY) return callClaude(env, body);
  const model = env.MODEL || 'gemini-3.5-flash-lite';
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    // Keep Google's reason (status + message) so a bad key, quota or model name is easy to spot.
    let detail = '';
    try { const e = await res.json(); detail = e && e.error && e.error.message ? e.error.message : ''; } catch (x) { /* not JSON */ }
    return { failed: true, status: res.status, detail: String(detail).slice(0, 200) };
  }
  return res.json();
}

function upstreamError(env, d) {
  const msg = d.status === 429
    ? 'The AI limit is reached for now. Try again later.'
    : 'The AI service could not answer (' + d.status + '). ' + d.detail;
  return reply({ error: msg }, 502, env);
}

function textOf(data) {
  const c = data && data.candidates && data.candidates[0];
  const parts = c && c.content && c.content.parts;
  return parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';
}

// Pull the first {...} block out of the model text and parse it.
function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch (e) { return null; }
}

function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 300); }

function hostOf(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return h.startsWith('www.') ? h.slice(4) : h;
  } catch (e) { return ''; }
}

// Domains Google actually returned for this answer. Grounding chunk titles are domain names.
function groundedSources(data) {
  const c = data && data.candidates && data.candidates[0];
  const chunks = (c && c.groundingMetadata && c.groundingMetadata.groundingChunks) || [];
  const out = [];
  const seen = {};
  for (const ch of chunks) {
    if (!ch.web || !ch.web.uri) continue;
    const domain = str(ch.web.title, 100).toLowerCase().replace(/^www\./, '');
    if (seen[domain]) continue;
    seen[domain] = true;
    out.push({ domain: domain, uri: ch.web.uri });
  }
  return out;
}

// A job link is kept only when its site is one of the grounded sources,
// so a made-up URL never reaches the user. Otherwise the page shows search links instead.
function cleanJobs(raw, sources) {
  const domains = sources.map(function (s) { return s.domain; });
  const jobs = Array.isArray(raw) ? raw.slice(0, 15) : [];
  return jobs.map(function (j) {
    const url = str(j.url, 500);
    const host = hostOf(url);
    const verified = !!host && /^https?:/i.test(url) && domains.some(function (d) {
      return d && (host === d || host.endsWith('.' + d) || d.endsWith('.' + host));
    });
    return {
      title: str(j.title, 120), company: str(j.company, 120), location: str(j.location, 120),
      type: str(j.type, 60), deadline: str(j.deadline, 60), salary: str(j.salary, 80),
      fit: str(j.fit, 300), url: verified ? url : '', site: host
    };
  }).filter(function (j) { return j.title; });
}

async function guide(payload, env, systemPrompt) {
  const messages = Array.isArray(payload.messages) ? payload.messages.slice(-MAX_HISTORY) : [];
  const contents = [];
  for (const m of messages) {
    const text = str(m.text, MAX_INPUT_CHARS);
    if (!text) continue;
    contents.push({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: text }] });
  }
  if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
    return reply({ error: 'Last message must be from the user.' }, 400, env);
  }
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: systemPrompt || GUIDE_PROMPT }] },
    contents: contents,
    generationConfig: { temperature: 0.4, maxOutputTokens: 4096 }
  });
  if (data.failed) return upstreamError(env, data);
  return reply({ answer: textOf(data) || 'No answer. Please rephrase.' }, 200, env);
}

// Remote jobs from Remotive's free public API (https://remotive.com/api/remote-jobs).
// Their terms: link back to the listing and name Remotive as the source (the page does both),
// and do not fetch often. Responses are cached for 6 hours at Cloudflare to stay well under that.
const REMOTE_TTL = 6 * 60 * 60;
// Only keep jobs a person in Bangladesh could actually take.
const REMOTE_OK = /worldwide|anywhere|global|asia|apac|bangladesh|south asia|remote$/i;

// Remotive categories for common fields, so a field like "accounting" also finds finance jobs.
const REMOTE_CATS = [
  [/account|financ|audit|bank|tax/i, 'finance-legal'],
  [/design|graphic|ui|ux|photoshop|illustrat|figma|canva/i, 'design'],
  [/support|customer|call cent|service/i, 'customer-support'],
  [/data entry|data analy|excel|analyst|sql|power ?bi/i, 'data'],
  [/market|seo|social media|ads|sales/i, 'marketing'],
  [/writ|content|copy|translat|editor/i, 'writing'],
  [/wordpress|python|java|php|react|node|web|software|develop|program|coding|laravel|android|app/i, 'software-dev'],
  [/devops|cloud|aws|linux/i, 'devops'],
  [/hr|recruit|human resource/i, 'human-resources'],
  [/admin|assistant|virtual|secretar/i, 'customer-support']
];

// Matching Remote OK tags for those categories.
const REMOTEOK_TAG = { 'finance-legal': 'finance', 'design': 'design', 'customer-support': 'support', 'data': 'data', 'marketing': 'marketing', 'writing': 'writing', 'software-dev': 'dev', 'devops': 'devops', 'human-resources': 'hr' };

async function remoteJobs(skills) {
  const terms = String(skills).split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 3);
  const getJson = async function (url) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'BDJobGuideAI/1.0 (job search for Bangladesh)' }, cf: { cacheTtl: REMOTE_TTL, cacheEverything: true } });
      return res.ok ? await res.json() : null;
    } catch (e) { return null; }
  };
  const join = function (v) { return [].concat(v == null ? [] : v).join(', '); };
  const money = function (cur, lo, hi, per) {
    return lo && hi ? (cur ? cur + ' ' : '$') + lo + ' - ' + hi + (per ? ' ' + per : '') : '';
  };
  // Each source is turned into the same shape. match = the source itself filtered by the skill or category.
  const lists = await Promise.all(terms.map(async function (t) {
    const cat = (REMOTE_CATS.filter(function (c) { return c[0].test(t); })[0] || [])[1];
    const r = await Promise.all([
      getJson('https://remotive.com/api/remote-jobs?limit=100&search=' + encodeURIComponent(t)),
      cat ? getJson('https://remotive.com/api/remote-jobs?limit=100&category=' + cat) : null,
      getJson('https://jobicy.com/api/v2/remote-jobs?count=50&tag=' + encodeURIComponent(t)),
      getJson('https://remoteok.com/api?tag=' + encodeURIComponent(t.toLowerCase().replace(/\s+/g, '-'))),
      REMOTEOK_TAG[cat] ? getJson('https://remoteok.com/api?tag=' + REMOTEOK_TAG[cat]) : null
    ]);
    const items = [];
    const remotive = function (d, match) {
      for (const j of (d && Array.isArray(d.jobs) ? d.jobs : [])) items.push({
        id: 'rm' + j.id, url: j.url, host: 'remotive.com', source: 'Remotive', title: j.title, company: j.company_name,
        loc: j.candidate_required_location, type: str(j.job_type, 40).replace(/_/g, ' '), salary: j.salary,
        date: j.publication_date, tags: j.tags, match: match
      });
    };
    remotive(r[0], false); remotive(r[1], true);
    for (const j of (r[2] && Array.isArray(r[2].jobs) ? r[2].jobs : [])) items.push({
      id: 'jb' + j.id, url: j.url, host: 'jobicy.com', source: 'Jobicy', title: j.jobTitle, company: j.companyName,
      loc: join(j.jobGeo), type: join(j.jobType), salary: money(j.salaryCurrency, j.salaryMin, j.salaryMax, j.salaryPeriod),
      date: j.pubDate, tags: [j.jobIndustry], match: true
    });
    for (const j of (Array.isArray(r[3]) ? r[3] : []).concat(Array.isArray(r[4]) ? r[4] : [])) if (j && j.position) items.push({
      id: 'ro' + j.id, url: j.url, host: 'remoteok.com', source: 'Remote OK', title: j.position, company: j.company,
      loc: j.location, type: '', salary: money('$', j.salary_min, j.salary_max, 'per year'),
      date: j.date, tags: j.tags, match: true
    });
    return { term: t, items: items };
  }));
  const seen = {};
  const strong = [];
  const weak = [];
  for (const item of lists) {
    const term = item.term.toLowerCase();
    for (const j of item.items) {
      const link = String(j.url || '').toLowerCase();
      if (!j || seen[j.id] || (link.indexOf('https://' + j.host + '/') !== 0 && link.indexOf('https://www.' + j.host + '/') !== 0)) continue;
      const loc = str(j.loc, 80);
      if (loc && !REMOTE_OK.test(loc)) continue;
      seen[j.id] = true;
      const inTitle = String(j.title || '').toLowerCase().indexOf(term) >= 0;
      const inTags = (Array.isArray(j.tags) ? j.tags.join(' ') : '').toLowerCase().indexOf(term) >= 0;
      const card = {
        title: str(j.title, 120), company: str(j.company, 100), location: loc || 'Worldwide',
        type: str(j.type, 40), salary: str(j.salary, 80), source: j.source,
        date: str(j.date, 10), url: j.url, _t: Date.parse(j.date || '') || 0
      };
      // A job counts as a match when the skill is in its title or tags, or the source itself matched the skill or category.
      (inTitle || inTags || j.match ? strong : weak).push(card);
    }
  }
  const byNewest = function (a, b) { return b._t - a._t; };
  strong.sort(byNewest);
  weak.sort(byNewest);
  // Fill up to 15 with jobs whose text mentions the skill (listed after the closer matches).
  const out = strong.concat(weak.slice(0, Math.max(0, 15 - strong.length))).slice(0, 20);
  return { list: out.map(function (j) { delete j._t; return j; }), related: strong.length === 0 && weak.length > 0 };
}
// Recent Bangladesh listings from Jooble's official free API (https://jooble.org/api/about).
// Needs a free key stored as the Worker secret JOOBLE_KEY. Without it this returns nothing.
const MAX_AGE_DAYS = 45;

function plain(html) {
  return String(html == null ? '' : html).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&amp;|&quot;|&#39;/g, function (m) {
    return m === '&amp;' ? '&' : m === '&quot;' ? '"' : m === '&#39;' ? "'" : ' ';
  }).replace(/\s+/g, ' ').trim();
}

async function joobleJobs(env, skills, city) {
  if (!env.JOOBLE_KEY) return { list: [], info: 'no key set' };
  const terms = String(skills).split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 2);
  const place = city && !/remote/i.test(city) ? city + ', Bangladesh' : 'Bangladesh';
  const infos = [];
  const lists = await Promise.all(terms.map(async function (t) {
    try {
      const res = await fetch('https://jooble.org/api/' + encodeURIComponent(env.JOOBLE_KEY), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: t, location: place, page: '1' })
      });
      if (!res.ok) { infos.push('http ' + res.status); return []; }
      const d = await res.json();
      infos.push('ok ' + (Array.isArray(d.jobs) ? d.jobs.length : 0) + ' of ' + (d.totalCount || 0));
      return Array.isArray(d.jobs) ? d.jobs : [];
    } catch (e) { infos.push('error ' + String(e.message).slice(0, 60)); return []; }
  }));
  const seen = {};
  const cutoff = Date.now() - MAX_AGE_DAYS * 86400000;
  const out = [];
  for (const list of lists) {
    for (const j of list) {
      const link = str(j.link, 600);
      if (!j || !/^https?:\/\//i.test(link) || seen[link]) continue;
      const when = Date.parse(j.updated || '');
      if (when && when < cutoff) continue; // too old
      seen[link] = true;
      out.push({
        title: str(plain(j.title), 120), company: str(j.company, 100), location: str(j.location, 100),
        type: str(j.type, 40), salary: str(j.salary, 80), fit: str(plain(j.snippet), 260),
        url: link, site: str(j.source, 60) || hostOf(link) || 'Jooble', date: when ? new Date(when).toISOString().slice(0, 10) : '', _t: when || 0
      });
    }
  }
  out.sort(function (a, b) { return b._t - a._t; });
  const final = out.slice(0, 10).map(function (j) { delete j._t; return j; }).filter(function (j) { return j.title; });
  return { list: final, info: infos.join('; ') + ' -> kept ' + final.length };
}

async function jobsInner(payload, env) {
  const p = payload.profile || {};
  const profile = {
    skills: str(p.skills, MAX_FIELD_CHARS), edu: str(p.edu, MAX_FIELD_CHARS),
    city: str(p.city, 80), exp: str(p.exp, MAX_FIELD_CHARS), extra: str(p.extra, 400)
  };
  if (!profile.skills) return reply({ error: 'Add your skills first.' }, 400, env);

  const ask = 'Today is ' + new Date().toISOString().slice(0, 10) + '. Find open jobs in Bangladesh for this person.\n' +
    'Skills: ' + profile.skills + '\nEducation: ' + (profile.edu || 'not given') +
    '\nCity: ' + (profile.city || 'anywhere in Bangladesh') + '\nExperience: ' + (profile.exp || 'not given') +
    (profile.extra ? '\nNotes: ' + profile.extra : '') +
    '\nWrite every text field in ' + (/[\u0980-\u09FF]/.test(Object.values(profile).join(' ')) ? 'Bangla' : 'English') + '.';

  const remotePromise = remoteJobs(profile.skills);
  const joobPromise = joobleJobs(env, profile.skills, profile.city);
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: JOBS_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: ask }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 6000 }
  });
  if (data.failed) {
    // Web search is unavailable (often the free search quota). Fall back to role ideas only:
    // no vacancies are listed, the page shows search links for each role instead.
    const plain = await callGemini(env, {
      systemInstruction: { parts: [{ text: ROLES_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: ask }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 2048 }
    });
    const remote = (await remotePromise).list;
    const jo = await joobPromise;
    const listed = jo.list;
    const why = listed.length ? 'Showing recent job listings, remote jobs and search links.'
      : 'I cannot list live Bangladesh vacancies yet. Showing remote jobs that match your skill, plus one-click searches on Bdjobs, LinkedIn and Google Jobs where the real Bangladesh listings are.';
    if (plain.failed) {
      if (!remote.length && !listed.length) return upstreamError(env, plain);
      return reply({ jobs: listed, jooble: jo.info, sources: [], roles: [], tip: '', remote: remote,
        note: 'The AI is busy right now, so here are the job listings we could find and search links.' }, 200, env);
    }
    const p2 = parseJson(textOf(plain)) || {};
    return reply({
      jobs: listed, jooble: jo.info, sources: [], remote: remote,
      roles: (Array.isArray(p2.roles) ? p2.roles : []).slice(0, 5).map(function (r) { return str(r, 80); }).filter(Boolean),
      tip: str(p2.tip, 300),
      note: why
    }, 200, env);
  }

  const parsed = parseJson(textOf(data)) || {};
  const sources = groundedSources(data);
  const joo = await joobPromise, jooList = joo.list, jooInfo = joo.info;
  return reply({
    jobs: jooList.concat(cleanJobs(parsed.jobs, sources)),
    jooble: jooInfo,
    remote: (await remotePromise).list,
    roles: (Array.isArray(parsed.roles) ? parsed.roles : []).slice(0, 5).map(function (r) { return str(r, 80); }).filter(Boolean),
    tip: str(parsed.tip, 300),
    sources: sources.slice(0, 10)
  }, 200, env);
}

function strList(a, n, max) {
  return (Array.isArray(a) ? a : []).slice(0, n).map(function (x) { return str(x, max || 120); }).filter(Boolean);
}

async function cvCheck(payload, env) {
  const cv = str(payload.cv, 5000);
  const job = str(payload.job, 4000);
  if (cv.length < 40 || job.length < 40) {
    return reply({ error: 'Paste your CV text and the job description (at least a few lines each).' }, 400, env);
  }
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: CV_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: 'CV:\n' + cv + '\n\nJOB DESCRIPTION:\n' + job }] }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 4096 }
  });
  if (data.failed) return upstreamError(env, data);
  const r = parseJson(textOf(data));
  if (!r) return reply({ error: 'The AI gave an unreadable answer. Please try again.' }, 502, env);
  const score = Math.max(0, Math.min(100, Math.round(Number(r.score) || 0)));
  return reply({
    score: score, summary: str(r.summary, 400),
    matched: strList(r.matched, 15), missing: strList(r.missing, 15), fixes: strList(r.fixes, 5, 300)
  }, 200, env);
}

async function bulletFix(payload, env) {
  const line = str(payload.line, 600);
  if (line.length < 8) return reply({ error: 'Paste one CV line to improve.' }, 400, env);
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: BULLET_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: line }] }],
    generationConfig: { temperature: 0.5, maxOutputTokens: 2048 }
  });
  if (data.failed) return upstreamError(env, data);
  const r = parseJson(textOf(data));
  if (!r) return reply({ error: 'The AI gave an unreadable answer. Please try again.' }, 502, env);
  return reply({ versions: strList(r.versions, 3, 300), ask: str(r.ask, 300) }, 200, env);
}

async function applyDraft(payload, env) {
  const cv = str(payload.cv, 4000);
  const job = str(payload.job, 3000);
  const name = str(payload.name, 80);
  const lang = payload.lang === 'bn' ? 'Bangla' : 'English';
  const kind = payload.kind === 'cover' ? 'a cover letter' : 'a short application email';
  if (cv.length < 40 || job.length < 30) {
    return reply({ error: 'Paste your CV text and the job ad (at least a few lines each).' }, 400, env);
  }
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: APPLY_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: 'Write ' + kind + ' in ' + lang + '.\nApplicant name: ' + (name || '[your name]') +
      '\n\nCV:\n' + cv + '\n\nJOB AD:\n' + job }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 4096 }
  });
  if (data.failed) return upstreamError(env, data);
  const r = parseJson(textOf(data));
  if (!r || !r.body) return reply({ error: 'The AI gave an unreadable answer. Please try again.' }, 502, env);
  return reply({ subject: str(r.subject, 160), body: String(r.body).slice(0, 4000) }, 200, env);
}

// ---------- Jobs posted by employers (stored in Cloudflare KV, binding name JOBS) ----------
// New posts wait in "pending" until the owner approves them in the admin screen.
const MAX_LIVE = 300;
const MAX_PENDING = 100;
const JOB_DAYS = 45;
const POSTS_PER_DAY = 3;
// Words that mean a fake or paid "job". Real employers never charge to hire.
const SCAM = /registration fee|security deposit|processing fee|training fee|pay (?:us|first)|send money|western union|crypto|investment|guaranteed income|earn \d|টাকা জমা|ফি জমা|রেজিস্ট্রেশন ফি/i;

async function kvList(env, key) {
  try { const a = JSON.parse((await env.JOBS.get(key)) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function todayStr() { return new Date().toISOString().slice(0, 10); }

function applyLink(j) {
  return /^\S+@\S+\.\S+$/.test(j.apply) ? 'mailto:' + j.apply + '?subject=' + encodeURIComponent('Application: ' + j.title) : j.apply;
}

async function postJob(payload, request, env) {
  if (!env.JOBS) return reply({ error: 'Job posting is not set up yet.' }, 503, env);
  if (payload.hp) return reply({ ok: true }, 200, env); // honeypot: bots fill hidden fields
  const type = ['onsite', 'hybrid', 'remote'].indexOf(payload.workType) >= 0 ? payload.workType : 'onsite';
  const emp = ['full time', 'part time', 'contract', 'internship'].indexOf(payload.employment) >= 0 ? payload.employment : 'full time';
  const apply = str(payload.apply, 300);
  const j = {
    title: str(payload.title, 100), company: str(payload.company, 100), location: str(payload.location, 80),
    workType: type, employment: emp, salary: str(payload.salary, 60), deadline: /^\d{4}-\d{2}-\d{2}$/.test(payload.deadline || '') ? payload.deadline : '',
    apply: apply, description: str(payload.description, 800), contactName: str(payload.contactName, 80)
  };
  if (j.title.length < 3 || j.company.length < 2 || j.location.length < 2) return reply({ error: 'Please fill in the job title, company and location.' }, 400, env);
  if (j.description.length < 30) return reply({ error: 'Please describe the job in at least a few sentences.' }, 400, env);
  if (!(/^https:\/\/\S+$/i.test(apply) || /^\S+@\S+\.\S+$/.test(apply))) return reply({ error: 'Apply link must start with https:// or be an email address.' }, 400, env);
  if (j.deadline && j.deadline < todayStr()) return reply({ error: 'The deadline is already in the past.' }, 400, env);
  if (SCAM.test(Object.values(j).join(' '))) {
    return reply({ error: 'This looks like a paid or fake job offer. Real jobs never charge candidates, so it cannot be posted.' }, 400, env);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const rlKey = 'rl:' + ip + ':' + todayStr();
  const used = parseInt((await env.JOBS.get(rlKey)) || '0', 10);
  if (used >= POSTS_PER_DAY) return reply({ error: 'You can post up to ' + POSTS_PER_DAY + ' jobs a day. Please try again tomorrow.' }, 429, env);
  await env.JOBS.put(rlKey, String(used + 1), { expirationTtl: 86400 });
  const pending = await kvList(env, 'pending');
  if (pending.length >= MAX_PENDING) return reply({ error: 'Too many posts are waiting for review. Please try again later.' }, 503, env);
  j.id = crypto.randomUUID();
  j.created = new Date().toISOString();
  pending.unshift(j);
  await env.JOBS.put('pending', JSON.stringify(pending));
  return reply({ ok: true }, 200, env);
}

// Employer jobs that match the search, newest first, expired ones removed.
async function listLive(env, skills, city) {
  if (!env.JOBS) return [];
  const live = await kvList(env, 'live');
  const today = todayStr();
  const cutoff = Date.now() - JOB_DAYS * 86400000;
  const terms = String(skills).toLowerCase().split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  const place = String(city || '').toLowerCase();
  return live.filter(function (j) {
    if (Date.parse(j.created) < cutoff) return false;
    if (j.deadline && j.deadline < today) return false;
    const hay = (j.title + ' ' + j.company + ' ' + j.description).toLowerCase();
    if (!terms.some(function (t) { return hay.indexOf(t) >= 0; })) return false;
    if (place && !/remote/.test(place) && j.workType !== 'remote' && (j.location || '').toLowerCase().indexOf(place) < 0) return false;
    return true;
  }).sort(function (a, b) { return Date.parse(b.created) - Date.parse(a.created); }).slice(0, 10).map(function (j) {
    return {
      title: j.title, company: j.company, location: j.location, type: j.workType + ' · ' + j.employment,
      salary: j.salary, deadline: j.deadline, fit: j.description.slice(0, 240), url: applyLink(j),
      site: 'BD Job Guide AI', date: j.created.slice(0, 10), direct: true
    };
  });
}

async function adminAction(payload, env) {
  if (!env.JOBS) return reply({ error: 'Storage is not set up yet.' }, 503, env);
  if (!env.ADMIN_TOKEN) return reply({ error: 'The admin password is not set yet.' }, 503, env);
  const given = str(payload.token, 200);
  // Compare in a fixed number of steps so timing does not reveal the password.
  let diff = given.length === env.ADMIN_TOKEN.length ? 0 : 1;
  for (let i = 0; i < env.ADMIN_TOKEN.length; i++) diff |= (given.charCodeAt(i) || 0) ^ env.ADMIN_TOKEN.charCodeAt(i);
  if (diff !== 0) return reply({ error: 'Wrong admin password.' }, 401, env);
  let pending = await kvList(env, 'pending');
  let live = await kvList(env, 'live');
  const id = str(payload.id, 60);
  if (payload.action === 'approve') {
    const j = pending.filter(function (x) { return x.id === id; })[0];
    if (j) { pending = pending.filter(function (x) { return x.id !== id; }); live.unshift(j); live = live.slice(0, MAX_LIVE); }
  } else if (payload.action === 'reject') {
    pending = pending.filter(function (x) { return x.id !== id; });
  } else if (payload.action === 'remove') {
    live = live.filter(function (x) { return x.id !== id; });
  }
  if (['approve', 'reject', 'remove'].indexOf(payload.action) >= 0) {
    await env.JOBS.put('pending', JSON.stringify(pending));
    await env.JOBS.put('live', JSON.stringify(live));
  }
  return reply({ pending: pending, live: live }, 200, env);
}

// Search: employer-posted jobs first, then whatever the other sources found.
async function jobs(payload, env) {
  const p = payload.profile || {};
  const posted = await listLive(env, str(p.skills, MAX_FIELD_CHARS), str(p.city, 80));
  // Plain searches (skill and city only) are cached for 6 hours, so repeat clicks are instant and cheap.
  const plain = !str(p.edu, 10) && !str(p.exp, 10) && !str(p.extra, 10);
  const ckey = 'jc:' + str(p.skills, 100).toLowerCase().replace(/\s+/g, ' ') + '|' + str(p.city, 40).toLowerCase();
  let d = null;
  if (env.JOBS && plain) { try { d = JSON.parse(await env.JOBS.get(ckey)); } catch (e) { d = null; } }
  if (!d) {
    const res = await jobsInner(payload, env);
    if (res.status === 400) return res;
    if (res.status === 200) {
      d = await res.json();
      if (env.JOBS && plain && Array.isArray(d.jobs) && d.jobs.length >= 3) {
        try { await env.JOBS.put(ckey, JSON.stringify(d), { expirationTtl: 21600 }); } catch (e) { /* cache is optional */ }
      }
    } else if (!posted.length) return res;
    else d = {};
  }
  d.jobs = posted.concat(d.jobs || []);
  d.remote = d.remote || []; d.roles = d.roles || []; d.sources = d.sources || [];
  if (posted.length) d.note = 'Top results are jobs posted directly by employers on this site. Below them: remote jobs and one-click searches on Bangladesh job sites.';
  return reply(d, 200, env);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405, env);
    let payload;
    try { payload = await request.json(); } catch (e) { return reply({ error: 'Invalid JSON.' }, 400, env); }
    if (!env.GEMINI_API_KEY && !env.ANTHROPIC_API_KEY) return reply({ error: 'The Worker has no AI key yet (set ANTHROPIC_API_KEY or GEMINI_API_KEY).' }, 500, env);
    payload = payload || {};
    if (payload.mode === 'jobs') return jobs(payload, env);
    if (payload.mode === 'cv') return cvCheck(payload, env);
    if (payload.mode === 'post') return postJob(payload, request, env);
    if (payload.mode === 'admin') return adminAction(payload, env);
    if (payload.mode === 'bullet') return bulletFix(payload, env);
    if (payload.mode === 'apply') return applyDraft(payload, env);
    if (payload.mode === 'chat') return guide(payload, env, CHAT_PROMPT);
    return guide(payload, env);
  }
};
