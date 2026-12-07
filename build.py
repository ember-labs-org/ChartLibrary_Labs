"""Build the Ember chart library page from the two sheet exports.

Run from the repo root:  python3 scripts/build.py
Inputs (CSV exports of the "Wordpress Data Pull - Insights" sheet):
  data/reports.csv  (Sheet5: one row per report)
  data/charts.csv   (Sheet7: one row per Flourish chart)
Outputs:
  index.html   the page, with the chart data embedded
  data.json    the same data, read by scripts/render-images.mjs
"""
import pandas as pd, re, json, sys, os, unicodedata, collections

YEAR = 2026
HERE = os.path.dirname(os.path.abspath(__file__))
IN = sys.argv[1] if len(sys.argv) > 1 else 'data'
OUT = sys.argv[2] if len(sys.argv) > 2 else '.'
os.makedirs(OUT, exist_ok=True)

r = pd.read_csv(f'{IN}/reports.csv', dtype=str).fillna('')
c = pd.read_csv(f'{IN}/charts.csv', dtype=str).fillna('')
norm = lambda u: u.strip().rstrip('/').lower()
r['Date'] = pd.to_datetime(r['Date'])
rep = {norm(x.Link): x for _, x in r.iterrows()}
clean = lambda s: re.sub(r'\s+', ' ', s).strip()

# Ember datasets and data tools named in a chart's source line: key, label, page, pattern.
E = 'https://ember-energy.org/data/'
DATASETS = [
 ('ev', 'Monthly EV sales data', E + 'monthly-ev-sales-data', r'monthly ev sales data'),
 ('yearly', 'Yearly electricity data', E + 'yearly-electricity-data/', r'yearly (?:and monthly )?(?:electric\w* |generation |capacity )?data|monthly and yearly electric\w* data'),
 ('monthly', 'Monthly electricity data', E + 'monthly-electricity-data/', r'monthly (?:and yearly )?(?:electric\w* |generation )data|yearly and monthly electric\w* data'),
 ('explorer', 'Electricity Data Explorer', E + 'electricity-data-explorer', r'(?<!us )(?<!india )electricity[- ]data[- ]explorer'),
 ('targets', '2030 Global Renewable Target Tracker', E + '2030-global-renewable-target-tracker/', r'renewable target tracker'),
 ('cmm', 'Coal Mine Methane Data Tracker', E + 'coal-mine-methane-data-tracker/', r"ember(?:'s|’s)? coal mine methane (?:tracker|data)"),
 ('prices', 'European wholesale electricity price data', E + 'european-wholesale-electricity-price-data', r'european wholesale electricity price data|ember wholesale price data'),
 ('electrification', 'Europe electrification data', E + 'europe-electrification-data', r'europe(?:an)? electrification data'),
 ('china', 'China electricity data', E + 'china-electricity-data', r'china (?:province |provincial )?(?:generation |electricity )data'),
 ('india', 'India electricity data', E + 'india-electricity-data', r'india electricity data'),
 ('cleantech', 'China Cleantech Exports Data Explorer', E + 'china-cleantech-exports-data-explorer/', r'cleantech exports? data explorer'),
 ('solarexp', 'China’s solar PV exports', E + 'china-solar-exports-data/', r'solar pv exports? (?:data )?explorer'),
 ('capacity', 'Monthly wind and solar capacity data', E + 'monthly-wind-and-solar-capacity-data/', r'ember monthly capacity data|monthly wind and solar capacity'),
 # Ember data named without a page of its own (Ember hourly data is not public yet, so it gets no link)
 ('hub', 'Explore Ember data', E, r"ember electricity data(?! explorer)|ember(?:'s|’s)? (?:us|india) electricity data explorer"),
]
def datasets(src):
    s = src.lower(); found = [k for k, _, _, p in DATASETS if re.search(p, s)]
    if len(found) > 1 and 'hub' in found: found.remove('hub')
    return found

# The only manual corrections, keyed on Flourish ID.
OVERRIDES = {
    '27074849': {'ds': ['yearly']},   # source says only "Ember Electricity Data"; confirmed as yearly
    '30398147': {'nodl': True},       # the data centres calculator is a tool, not a picture
    '30577230': {'ds': ['yearly']},   # Singapore gas chart: source says only "Ember electricity data"; confirmed as yearly
}

def slug(s, n=60):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    if len(s) > n: s = s[:n].rsplit('-', 1)[0]
    return s

out = []
for _, x in c.iterrows():
    ps = sorted([rep[norm(u)] for u in x['Parent Reports'].split(',') if norm(u) in rep], key=lambda p: p.Date)
    if not ps or ps[0].Date.year != YEAR: continue
    p = ps[0]
    o = dict(id=x['Chart ID'], t=clean(x['Title']), s=clean(x['Subtitle']),
             src=clean(' '.join([x['Source Name'], x['Footer Note']])),
             rt=clean(p.Title), rs=clean(p.Subtitle), ru=p.Link.strip(), d=p.Date.strftime('%Y-%m-%d'),
             tg=clean(p['Taxonomy: explore']))
    o['ds'] = datasets(o['src'])
    # Untitled charts are usually A4 infographics (Interactive SVG) or tables: label them by kind and report
    if not o['t']:
        kind = 'Infographic' if x['Chart Type'] == 'Interactive SVG' else 'Table' if x['Chart Type'] == 'Table' else 'Chart'
        o['t'] = f"{kind}: {o['rt']}"
    o.update(OVERRIDES.get(o['id'], {}))
    base = slug(o['t']) or slug(p.Link.rstrip('/').rsplit('/', 1)[-1])
    o['img'] = f"ember-{base}-{o['id']}.png"
    out.append(o)
out.sort(key=lambda o: (o['d'], o['id']), reverse=True)

print(len(out), 'charts;', collections.Counter(k for o in out for k in o['ds']), '; with data link', sum(1 for o in out if o['ds']))
tpl = open(os.path.join(HERE, 'template.html'), encoding='utf-8').read()
data = json.dumps(out, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
ds = json.dumps({k: [l, u] for k, l, u, _ in DATASETS}, ensure_ascii=False)
open(f'{OUT}/index.html', 'w', encoding='utf-8').write(tpl.replace('/*__DATA__*/[]', data).replace('/*__DATASETS__*/{}', ds))
json.dump(out, open(f'{OUT}/data.json', 'w', encoding='utf-8'), ensure_ascii=False)
