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
  'Give up to 8 jobs, best fit first. roles has 3 to 5 job titles for this profile.',
  'tip is one practical sentence about applying. Write fit and tip in the language of the profile text.'
].join(' ');

const ROLES_PROMPT = [
  'You suggest job titles for job seekers in Bangladesh.',
  'Reply with ONLY a JSON object: {"roles":["3 to 5 job titles that fit this profile"],"tip":"one practical sentence about applying"}.',
  'Do not name companies, vacancies, salaries or deadlines. Write the tip in the language of the profile text.'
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

async function callGemini(env, body) {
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
    ? 'The free AI limit is reached for now. Try again later.'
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
  const jobs = Array.isArray(raw) ? raw.slice(0, 8) : [];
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

async function guide(payload, env) {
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
    systemInstruction: { parts: [{ text: GUIDE_PROMPT }] },
    contents: contents,
    generationConfig: { temperature: 0.4, maxOutputTokens: 2048 }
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

async function remoteJobs(skills) {
  const terms = String(skills).split(/[,;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 3);
  const seen = {};
  const out = [];
  const lists = await Promise.all(terms.map(async function (t) {
    try {
      const url = 'https://remotive.com/api/remote-jobs?limit=15&search=' + encodeURIComponent(t);
      const res = await fetch(url, { cf: { cacheTtl: REMOTE_TTL, cacheEverything: true } });
      if (!res.ok) return [];
      const d = await res.json();
      return Array.isArray(d.jobs) ? d.jobs : [];
    } catch (e) { return []; }
  }));
  for (const list of lists) {
    for (const j of list) {
      if (!j || seen[j.id] || !/^https:\/\/remotive\.com\//.test(String(j.url || ''))) continue;
      const loc = str(j.candidate_required_location, 80);
      if (loc && !REMOTE_OK.test(loc)) continue;
      seen[j.id] = true;
      out.push({
        title: str(j.title, 120), company: str(j.company_name, 100), location: loc || 'Worldwide',
        type: str(j.job_type, 40).replace(/_/g, ' '), salary: str(j.salary, 80),
        date: str(j.publication_date, 10), url: j.url
      });
    }
  }
  return out.slice(0, 8);
}

async function jobs(payload, env) {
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
  const data = await callGemini(env, {
    systemInstruction: { parts: [{ text: JOBS_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: ask }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096 }
  });
  if (data.failed) {
    // Web search is unavailable (often the free search quota). Fall back to role ideas only:
    // no vacancies are listed, the page shows search links for each role instead.
    const plain = await callGemini(env, {
      systemInstruction: { parts: [{ text: ROLES_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: ask }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 1024 }
    });
    const remote = await remotePromise;
    if (plain.failed) {
      if (!remote.length) return upstreamError(env, plain);
      return reply({ jobs: [], sources: [], roles: [], tip: '', remote: remote,
        note: 'The AI is busy right now, so here are remote jobs and search links only.' }, 200, env);
    }
    const p2 = parseJson(textOf(plain)) || {};
    return reply({
      jobs: [], sources: [], remote: remote,
      roles: (Array.isArray(p2.roles) ? p2.roles : []).slice(0, 5).map(function (r) { return str(r, 80); }).filter(Boolean),
      tip: str(p2.tip, 300),
      note: 'Live search of Bangladesh job sites is unavailable right now (' + data.status + '). Showing remote jobs, role ideas and search links instead.'
    }, 200, env);
  }

  const parsed = parseJson(textOf(data)) || {};
  const sources = groundedSources(data);
  return reply({
    jobs: cleanJobs(parsed.jobs, sources),
    remote: await remotePromise,
    roles: (Array.isArray(parsed.roles) ? parsed.roles : []).slice(0, 5).map(function (r) { return str(r, 80); }).filter(Boolean),
    tip: str(parsed.tip, 300),
    sources: sources.slice(0, 10)
  }, 200, env);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
    if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405, env);
    let payload;
    try { payload = await request.json(); } catch (e) { return reply({ error: 'Invalid JSON.' }, 400, env); }
    if (!env.GEMINI_API_KEY) return reply({ error: 'The Worker has no GEMINI_API_KEY secret yet.' }, 500, env);
    return payload && payload.mode === 'jobs' ? jobs(payload, env) : guide(payload || {}, env);
  }
};
