// Cloudflare Worker: small proxy between the static page and a free LLM API.
// The API key is a Worker secret (GEMINI_API_KEY). It is never stored in this repo.
// Deploy: wrangler deploy, then wrangler secret put GEMINI_API_KEY

const SYSTEM_PROMPT = [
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

const MAX_INPUT_CHARS = 1500;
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

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    }
    if (request.method !== 'POST') {
      return reply({ error: 'Use POST.' }, 405, env);
    }

    let payload;
    try {
      payload = await request.json();
    } catch (e) {
      return reply({ error: 'Invalid JSON.' }, 400, env);
    }

    const messages = Array.isArray(payload.messages) ? payload.messages.slice(-MAX_HISTORY) : [];
    if (messages.length === 0) {
      return reply({ error: 'No messages.' }, 400, env);
    }

    const contents = [];
    for (const m of messages) {
      const text = String(m.text || '').slice(0, MAX_INPUT_CHARS);
      if (!text.trim()) continue;
      contents.push({ role: m.role === 'model' ? 'model' : 'user', parts: [{ text: text }] });
    }
    if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
      return reply({ error: 'Last message must be from the user.' }, 400, env);
    }

    const model = env.MODEL || 'gemini-2.0-flash';
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';

    const upstream = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: contents,
        generationConfig: { temperature: 0.4, maxOutputTokens: 900 }
      })
    });

    if (!upstream.ok) {
      return reply({ error: 'The AI service is busy or the free limit is reached. Try again later.' }, 502, env);
    }

    const data = await upstream.json();
    const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const answer = parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';
    return reply({ answer: answer || 'No answer. Please rephrase.' }, 200, env);
  }
};
