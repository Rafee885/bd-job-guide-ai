# BD Job Guide AI

A free AI career guide for job seekers in Bangladesh. You enter your skills, education, city and experience. It replies with:

1. Matching roles
2. Skill gaps
3. A 30/60/90 day study plan
4. CV tips
5. Interview preparation
6. Where to apply (types of sources, such as Bdjobs, LinkedIn, company career pages and government circulars)

It works in Bangla and English.

## Find jobs mode

The "Find jobs for me" button asks the Worker to search the web (Gemini with Google Search grounding) for open jobs that fit your profile. You get job cards with company, location and deadline when the posting shows them, plus search links for Bdjobs, LinkedIn, Google Jobs and Skill.jobs.

- A job link is shown only if its site appeared in the search results. Otherwise you get search links, never a made-up link.
- Postings can be old or closed, so open the link and check before you apply. Never pay anyone to get a job.

## Live listings

Search shows, in this order:

1. Jobs posted by employers on the Post a job tab (free, reviewed by the owner in the #admin page, expire after 45 days).
2. Jobs found by AI web search (needs the ANTHROPIC_API_KEY secret, or Gemini with search billing).
3. Remote jobs from Remotive, Jobicy and Remote OK (each card links back to its source, cached 6 hours). Free APIs give about 7 to 20 per field.
4. One-click searches on Bdjobs, LinkedIn and Google Jobs.

## AI provider

If the ANTHROPIC_API_KEY secret is set, every tool uses Claude (default model claude-haiku-5-5, change with CLAUDE_MODEL) and job search uses Claude web search. Otherwise it uses Gemini (GEMINI_API_KEY, MODEL). Anthropic API use is billed per use and is separate from a Claude subscription.
## What it does not do

- It does not scrape job sites. Jobs come from public web search results.
- It does not invent salaries or deadlines. Any salary range is a rough estimate to verify.
- It does not store user data.

## How it works

- index.html: static chat page, hosted free on GitHub Pages.
- worker/worker.js: Cloudflare Worker that adds the system prompt, limits input size and calls a free LLM API. The API key is a Worker secret, never committed.

## Run it yourself

1. Get a free Gemini API key.
2. Deploy the Worker: wrangler deploy, then wrangler secret put GEMINI_API_KEY.
3. Optional: set ALLOWED_ORIGIN to your Pages URL so only your page can call the Worker.
4. Set WORKER_URL in index.html to your Worker URL.
5. Turn on GitHub Pages for the main branch.

Free tiers have rate limits and can change, so check the provider terms.

## Roadmap

- CV text review mode
- Bangla-first interface
- Saved study plan export (PDF)
- Mock interview mode

## Author

Rayhan Zaman Rafee, https://github.com/Rafee885
