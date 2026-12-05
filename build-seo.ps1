# Builds the search landing pages (jobs/<slug>/index.html), sitemap.xml and robots.txt.
# Run from this folder: powershell -ExecutionPolicy Bypass -File build-seo.ps1
$ErrorActionPreference = 'Stop'
$base = 'https://rafee885.github.io/bd-job-guide-ai/'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$today = (Get-Date).ToString('yyyy-MM-dd')

# slug, search term, page title label, intro, what to learn, where to look
$pages = @(
 @('wordpress-jobs-in-bangladesh','WordPress','WordPress jobs in Bangladesh',
   'WordPress developers and site builders are hired by agencies, online shops and freelance clients. Many roles can be done from home, and some pay in dollars.',
   'Show two or three real sites you built. Learn themes, Elementor or Gutenberg, WooCommerce basics, speed and security basics.',
   'Search Bdjobs and LinkedIn for WordPress, and check remote boards for client work. A small portfolio matters more than a long CV.'),
 @('accounting-jobs-in-bangladesh','Accounting','Accounting jobs in Bangladesh',
   'Accounts, audit and finance roles are posted by banks, factories, NGOs and private companies. Fresh graduates usually start as accounts executive or assistant.',
   'Be strong in Excel, Tally or another accounting tool, VAT and tax basics, and reconciliation. Professional courses such as ICAB or ACCA help.',
   'Bdjobs, LinkedIn, bank and company career pages, and government circulars. Always check the deadline.'),
 @('graphic-design-jobs-in-bangladesh','Graphic design','Graphic design jobs in Bangladesh',
   'Graphic designers work in agencies, in-house teams, publishers and online brands. Remote and freelance design work is common for people with a good portfolio.',
   'Learn Photoshop, Illustrator, Figma or Canva, layout and typography. Build a portfolio of 6 to 10 finished pieces.',
   'Bdjobs, LinkedIn and Facebook design groups. Always send a portfolio link with your application.'),
 @('data-entry-jobs-in-bangladesh','Data entry','Data entry jobs in Bangladesh',
   'Data entry is often a first job for freshers, but it is also where most job scams happen. Real employers never ask you to pay a fee to get the job.',
   'Typing speed and accuracy, Excel, Google Sheets and basic English. A typing test result helps.',
   'Bdjobs, company career pages and trusted remote boards. Be careful with any offer that asks for a registration fee.'),
 @('customer-support-jobs-in-bangladesh','Customer support','Customer support jobs in Bangladesh',
   'Call centre, chat support and customer success roles are hired for by telecoms, e-commerce shops, banks and outsourcing companies. Many remote support jobs need strong English.',
   'Clear spoken and written communication, patience, and a basic knowledge of tools like Zendesk or Freshdesk.',
   'Bdjobs, LinkedIn and remote job boards. Prepare for a short typing and communication test.'),
 @('python-jobs-in-bangladesh','Python','Python jobs in Bangladesh',
   'Python is used for backend development, data work, automation and AI. Software companies, startups and remote employers all hire Python developers.',
   'Python basics, Git, one framework such as Django or FastAPI, SQL, and a few projects on GitHub.',
   'LinkedIn, Bdjobs, company career pages and remote job boards. Put your GitHub link at the top of your CV.'),
 @('web-developer-jobs-in-bangladesh','Web developer','Web developer jobs in Bangladesh',
   'Web developers are hired by software firms, agencies and startups, and many companies hire remotely. Frontend, backend and full stack roles all exist.',
   'HTML, CSS and JavaScript, one framework such as React, Git, and basic backend and database knowledge.',
   'LinkedIn, Bdjobs, startup career pages and remote boards. Link a live project in your application.'),
 @('digital-marketing-jobs-in-bangladesh','Digital marketing','Digital marketing jobs in Bangladesh',
   'Digital marketers run social media, ads, SEO and email for shops, agencies and brands. Facebook and Google ads skills are in demand.',
   'Facebook and Google Ads, basic SEO, content planning and reading simple analytics reports.',
   'Bdjobs, LinkedIn and agency career pages. Show results from a real or practice campaign.'),
 @('content-writing-jobs-in-bangladesh','Content writing','Content writing jobs in Bangladesh',
   'Content writers work for agencies, publishers and brands, in English or Bangla. Remote freelance writing is common.',
   'Clear writing, research, SEO basics and a few published samples or a blog.',
   'LinkedIn, Bdjobs and freelance marketplaces. Send two or three samples with every application.'),
 @('fresher-jobs-in-bangladesh','Fresher','Fresher jobs in Bangladesh',
   'Fresh graduates can start with entry-level roles in banks, telecoms, factories, software firms and trainee programs. Many companies run management trainee and internship intakes.',
   'A clean one-page CV, a clear career goal, basic computer skills and English communication.',
   'Bdjobs, LinkedIn, company trainee programs and government circulars. Apply early and prepare for tests.'),
 @('remote-jobs-for-bangladeshis','Remote','Remote jobs for Bangladeshis',
   'Remote jobs let you work for companies abroad from home. Only some listings accept people in Bangladesh, so check the location line on each one.',
   'Good written English, a stable internet connection, a portfolio or proof of work, and the ability to work across time zones.',
   'Remote job boards such as Remotive, Jobicy and Remote OK, which this site searches for you.'),
 @('bcs-and-government-job-preparation','BCS','BCS and government job preparation',
   'BCS and other government jobs are filled through public circulars and written, MCQ and viva tests. Preparation starts months before the circular.',
   'Bangla, English, Bangladesh affairs, international affairs, general science, mental ability and maths. Practise with past questions.',
   'Official BPSC and ministry circulars. Never pay anyone for a government job.')
)

$tpl = @'
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>@TITLE@ - BD Job Guide AI</title>
<meta name="description" content="@DESC@">
<link rel="canonical" href="@URL@">
<meta property="og:type" content="website">
<meta property="og:title" content="@TITLE@">
<meta property="og:description" content="@DESC@">
<meta property="og:url" content="@URL@">
<meta property="og:site_name" content="BD Job Guide AI by Rafee Labs">
<meta property="og:image" content="@BASE@og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#006a4e">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"BD Job Guide AI","item":"@BASE@"},{"@type":"ListItem","position":2,"name":"@TITLE@","item":"@URL@"}]}</script>
<style>
body{margin:0;font:17px/1.6 system-ui,Segoe UI,Arial,sans-serif;background:#f4f7f5;color:#14201b}
main{max-width:720px;margin:0 auto;padding:28px 18px 60px}
a{color:#006a4e}
h1{font-size:30px;line-height:1.2;margin:8px 0 12px}
h2{font-size:20px;margin:28px 0 6px}
.btn{display:inline-block;background:#006a4e;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600;margin:10px 0}
.box{background:#fff;border:1px solid #dde6e1;border-radius:12px;padding:16px 18px;margin:14px 0}
.small{color:#5b6b64;font-size:15px}
ul{padding-left:20px}
</style>
</head>
<body>
<main>
<p><a href="@BASE@">&larr; BD Job Guide AI</a></p>
<h1>@TITLE@</h1>
<p>@INTRO@</p>
<a class="btn" href="@BASE@?q=@Q@">Search live @LABEL@ jobs now</a>
<p class="small">Free. No sign-up. Shows remote jobs, links to Bangladesh job sites and jobs posted by employers.</p>
<h2>What to learn</h2>
<div class="box">@LEARN@</div>
<h2>Where to look</h2>
<div class="box">@WHERE@</div>
<h2>Stay safe</h2>
<div class="box">A real employer never asks you to pay a fee, deposit or "registration" money to get a job. Check the company and the deadline before you apply.</div>
<h2>More tools</h2>
<ul>
<li><a href="@BASE@#cv">Check my CV against a job</a></li>
<li><a href="@BASE@#apply">Write a job application</a></li>
<li><a href="@BASE@#ask">Ask the AI how to get a job</a></li>
<li><a href="@BASE@#post">Employers: post a job for free</a></li>
</ul>
<p class="small">A Rafee Labs project, made by Rayhan Zaman Rafee in Bangladesh. <a href="https://github.com/Rafee885">GitHub</a></p>
</main>
</body>
</html>
'@

function Esc($s) { return [System.Net.WebUtility]::HtmlEncode($s) }

$urls = @($base)
foreach ($p in $pages) {
  $slug = $p[0]; $label = $p[1]; $title = $p[2]
  $dir = Join-Path $root ('jobs\' + $slug)
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $url = $base + 'jobs/' + $slug + '/'
  $desc = $p[3]
  if ($desc.Length -gt 155) { $desc = $desc.Substring(0, 152) + '...' }
  $html = $tpl.Replace('@TITLE@', (Esc $title)).Replace('@DESC@', (Esc $desc)).Replace('@URL@', $url).Replace('@BASE@', $base)
  $html = $html.Replace('@INTRO@', (Esc $p[3])).Replace('@LEARN@', (Esc $p[4])).Replace('@WHERE@', (Esc $p[5]))
  $html = $html.Replace('@Q@', [Uri]::EscapeDataString($label)).Replace('@LABEL@', (Esc $label.ToLower()))
  [IO.File]::WriteAllText((Join-Path $dir 'index.html'), $html, $utf8)
  $urls += $url
}

$sm = '<?xml version="1.0" encoding="UTF-8"?>' + "`n" + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + "`n"
foreach ($u in $urls) { $sm += "  <url><loc>$u</loc><lastmod>$today</lastmod></url>`n" }
$sm += '</urlset>' + "`n"
[IO.File]::WriteAllText((Join-Path $root 'sitemap.xml'), $sm, $utf8)
[IO.File]::WriteAllText((Join-Path $root 'robots.txt'), "User-agent: *`nAllow: /`nSitemap: ${base}sitemap.xml`n", $utf8)
Write-Host ('Built ' + $pages.Count + ' pages, sitemap.xml and robots.txt')
