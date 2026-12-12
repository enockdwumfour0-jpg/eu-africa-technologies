# Builds every brochure, price list and form into downloads/*.pdf  (run: python3 scripts/documents/build.py)
import os, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
from lib import *
from playwright.sync_api import sync_playwright

OUT = os.path.join(ROOT, 'downloads'); os.makedirs(OUT, exist_ok=True)
TMP = tempfile.mkdtemp()
# extra stills from the Asenema aerial video (used inside the brochure only)
for i, t in enumerate([4, 14, 24]):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(t), '-i', ROOT + '/img/asenema-land.mp4', '-frames:v', '1', '-q:v', '2', f'{TMP}/asenema{i}.jpg'], check=True)
def tmpimg(n, cls='hero'): return f'<img class="{cls}" src="file://{TMP}/{n}">'

docs = {}
LAND = [  # name, region, plots, price, plot size, note
 ('Asenema (Okere District)', 'Eastern', '66', '95,000', '70 &times; 100', 'Walking distance from Asenema waterfalls'),
 ('Adukrom (Aburi area)', 'Eastern', '11 acres', 'On request', '&mdash;', 'Adukrom town, Aburi area'),
 ('Odoyefe', 'Ashanti', '500', '45,000', '90 &times; 80', 'Next to the new Accra to Kumasi highway'),
 ('Kwaso', 'Ashanti', '150', '85,000', '90 &times; 80', 'Other side of the new highway to Kumasi'),
 ('Piase', 'Ashanti', '150', '85,000', '90 &times; 80', 'Close to the new highway'),
 ('New Bomfa', 'Ashanti', '150', '85,000', '90 &times; 80', 'Close to the new highway'),
 ('Lake Side', 'Ashanti', '500', 'TBA', '90 &times; 80', 'By the biggest lake in Ghana'),
 ('Aduman', 'Ashanti', '100', '75,000', '90 &times; 80', 'New area now being sold'),
 ('Techiman', 'Bono East', '500', '25,000', '90 &times; 80', 'Second biggest market town in the Bono region'),
]

# ============================================================ BROCHURES
docs['EU-AFRIC-Company-Brochure'] = document('EU-AFRIC Company Brochure', [
 page(band('Land &middot; Homes &middot; Solar power', 'Your Dream Home in Ghana Starts Here', 'We help Ghanaians at home and abroad buy land, build homes and power them with solar energy, with clear terms and a team you can reach on WhatsApp.')
   + img('aerial.jpg', alt='') + '<div class="cap">Artist&rsquo;s impression of the proposed Solar Village. Proposed project, not a photograph.</div>'
   + '<h2>About EU-AFRIC</h2><div class="gold"></div><p>EU-AFRIC Technologies Ltd was founded in October 2026 in Accra, Ghana. Our aim is to help people in the diaspora acquire land or build their dream home, and to become a true partner to the Ghanaian community abroad. We want to replace disappointment with a clear financial model, honest information and regular updates.</p>'
   + '<div class="g3" style="margin-top:8px"><div class="card"><b>Block Factory</b><br>Quality blocks for developers, real estate companies and others.</div><div class="card"><b>Building Construction</b><br>Houses and other buildings for individuals, companies and others.</div><div class="card"><b>Solar Installations</b><br>Panels, inverters, batteries and backup systems.</div></div>'),
 page('<div style="height:2mm"></div><h2>Five ways we help you own in Ghana</h2><div class="gold"></div><div class="g2"><div class="card"><b>1. Block Factory</b><br>Solid and hollow blocks, from 5-inch to 9-inch, plus decorative glass blocks. Prices are shared in a quote.</div><div class="card"><b>2. Building Construction</b><br>Join our building programme in one of four divisions. Each division is planned to take about a year.</div><div class="card"><b>3. Solar Installations &amp; Panels</b><br>Solar power for homes and businesses.</div><div class="card"><b>4. Solar Village (proposed)</b><br>A gated estate where every house has its own solar system. At proposal stage.</div><div class="card"><b>5. Lands for Sale</b><br>Confirmed plots in Ashanti, Bono East and the Eastern Region, with prices and map locations.</div><div class="card"><b>6. Teacher Dabre Housing Project</b><br>Rent, pay and own homes for teachers. Launched 4 December 2026.</div></div>'
   + '<div class="g2" style="margin-top:8px">' + img('block-factory.jpg', 'hero" style="height:46mm', '') + img('construction-1.jpg', 'hero" style="height:46mm', '') + '</div><div class="cap">Our block factory and building work. Illustrative images.</div>'
   + '<h2>How to build with us</h2><div class="gold"></div><ul class="tick"><li>Pay a commitment fee of 30% of the total amount before we build</li><li>Pay a minimum monthly amount in dollars or euros once building starts, with no interest</li><li>Division 1: you have a structure or foundation. Division 2: you have land and plans. Division 3: you want to renovate. Division 4: you want us to buy land and build</li><li>Open to anyone with a passport</li></ul>'
   + '<div class="note">Prices and any service not listed here are shared in a consultation or written proposal. Book a free video call at eatl.co.com/virtual-consultations.html</div>'),
])

docs['Teacher-Dabre-Housing-Project-Brochure'] = document('Teacher Dabre Housing Project', [
 page(band('For teachers &middot; Launched 4 December 2026', 'Teacher Dabre Housing Project', 'Rent, pay and own. Stay in your house while you pay, and own it when you finish. It is not a mortgage.')
   + img('design-bungalow-exterior.jpg', 'hero" style="height:88mm;object-position:center 40%', '') + '<div class="cap">Design concept. Final layouts, sizes and finishes may change.</div>'
   + '<div class="g2"><div><h2>The project</h2><div class="gold"></div><ul class="tick"><li>A rent, pay and own project for teachers</li><li>2 bedroom and 3 bedroom houses</li><li>Houses in every district: storey buildings or bungalows, depending on the land</li><li>Choose where your house is built. It does not have to be where you work</li></ul></div>'
   + '<div><h2>Who can join</h2><div class="gold"></div><ul class="tick"><li>Teachers</li><li>Couples who are both teachers can buy one house together</li><li>Teachers within five years of retirement, who continue paying after they retire</li></ul></div></div>'),
 page('<div style="height:2mm"></div><h2>Monthly payment plans</h2><div class="gold"></div><table><thead><tr><th>House type</th><th class="n">10-year plan</th><th class="n">15-year plan</th></tr></thead><tbody><tr><td><b>2 bedroom</b></td><td class="n">GH&cent; 2,500.00</td><td class="n">GH&cent; 1,667.00</td></tr><tr><td><b>3 bedroom</b></td><td class="n">GH&cent; 3,000.00</td><td class="n">GH&cent; 2,000.00</td></tr></tbody></table><p class="small">Amounts are monthly payments in Ghana cedis.</p>'
   + '<div class="g2"><div>' + img('design-2bed-bungalow.jpg', 'hero" style="height:auto;object-fit:contain;border:1px solid #e2e7e3', '') + '<div class="cap">2 bedroom bungalow design concept (40 ft &times; 35 ft).</div></div>'
   + '<div><h2>Good to know</h2><div class="gold"></div><ul class="tick"><li>You stay in the house until you finish paying, then you own it</li><li>If you do not finish before retirement, your children or grandchildren can continue paying and the house becomes theirs</li><li>If payments are not kept up (defaulting), the house is taken and given to another person who can pay</li><li>Directors support the checking of allocated land, looking out for water-logged and muddy areas</li></ul></div></div>'
   + '<h2>How to join</h2><div class="gold"></div><p>1. Show your interest &nbsp;&rsaquo;&nbsp; 2. Choose your district &nbsp;&rsaquo;&nbsp; 3. Choose a 2 or 3 bedroom house and a 10 or 15 year plan &nbsp;&rsaquo;&nbsp; 4. Move in and pay monthly &nbsp;&rsaquo;&nbsp; 5. Own the house.</p><div class="note">Complete the Teacher Dabre Application Form (every applicant needs a Ghana Card) and send it with a copy of your Ghana Card to info@eatl.co.com or WhatsApp +233 24 075 8924. This is a summary. Ask us for the current terms before you decide.</div>'),
])

docs['Asenema-Land-Brochure'] = document('Asenema Land, Okere District', [
 page(band('New land listing &middot; Eastern Region', 'Asenema, Okere District', '66 plots available at GH&cent; 95,000 per plot (70 &times; 100) close to the Asenema waterfalls.')
   + tmpimg('asenema1.jpg', 'hero" style="height:88mm') + '<div class="cap">Aerial view of the land and its access road at Asenema.</div>'
   + '<div class="g2"><div><h2>Location</h2><div class="gold"></div><ul class="tick"><li>Asenema, Okere District</li><li>About 1.8 hours from Accra International Airport</li><li>10 minutes from Safari Valley Resort</li><li>Walking distance from the Asenema waterfalls</li><li>5 minutes&rsquo; walk from the main road</li></ul></div>'
   + '<div class="card" style="align-self:start"><div class="price">GH&cent; 95,000</div><div class="small">per plot &middot; 66 plots available &middot; plot size 70 &times; 100</div></div></div>'),
 page('<div style="height:2mm"></div><div class="g2">' + tmpimg('asenema0.jpg', 'hero" style="height:50mm') + tmpimg('asenema2.jpg', 'hero" style="height:50mm') + '</div><div class="cap">Stills from the aerial video of the land.</div>'
   + '<h2>Possible uses for the land</h2><div class="gold"></div><p>The serene, vibrant setting suits a range of ideas. These are possibilities to explore with us, not approved projects.</p><div class="g3"><div class="card"><b>Airbnb</b></div><div class="card"><b>Luxury apartments</b><br>with the mountains behind the land</div><div class="card"><b>Gated community</b></div><div class="card"><b>Lodges and resorts</b></div><div class="card"><b>Event centres and parks</b></div><div class="card"><b>Spas and retreat centres</b></div></div>'
   + '<h2>Also available</h2><div class="gold"></div><p><b>Adukrom (Aburi area):</b> 11 acres of land in Adukrom town. Price on request.</p>'
   + '<div class="note">Please confirm availability with us before you decide. Book a video call at eatl.co.com/virtual-consultations.html and use our Land Reservation Form to reserve a plot.</div>'),
])

docs['Solar-Village-Brochure'] = document('Solar Village Project', [
 page(band('Proposed project &middot; Accra', 'The Solar Village', 'A proposed, fully solar-powered gated estate in Accra with a concrete all-weather road and an independent solar system for each house.')
   + img('street-houses.jpg', 'hero" style="height:82mm', '') + '<div class="cap">Artist&rsquo;s impression. This project is at proposal stage.</div>'
   + '<div class="g2"><div><h2>Objectives</h2><div class="gold"></div><ul class="tick"><li>Quality 1 to 4 bedroom solar-powered homes at comparatively lower prices</li><li>Help reduce the country&rsquo;s housing deficit</li><li>A one-time answer to high monthly electricity costs</li><li>Less pressure on the national grid</li></ul></div><div><h2>Who it is for</h2><div class="gold"></div><p>Working people who want decent accommodation at affordable prices, and members of the diaspora and expatriates who want to own a building in Ghana.</p></div></div>'
   + '<h2>Estimated cost per home (US dollars)</h2><table><thead><tr><th>Item</th><th class="n">2 Bedroom</th><th class="n">3 Bedroom</th><th class="n">4 Bedroom</th></tr></thead><tbody><tr><td>Cost of building</td><td class="n">59,944.73</td><td class="n">81,649.23</td><td class="n">98,480.84</td></tr><tr><td>Solar power (10KV)</td><td class="n">17,992.40</td><td class="n">17,992.40</td><td class="n">17,992.40</td></tr><tr><td>Furnishing</td><td class="n">34,734.80</td><td class="n">34,734.80</td><td class="n">34,734.80</td></tr><tr><td>Drains and roads</td><td class="n">8,924.20</td><td class="n">8,924.20</td><td class="n">8,924.20</td></tr><tr><td><b>Total</b></td><td class="n"><b>121,596.13</b></td><td class="n"><b>143,300.63</b></td><td class="n"><b>160,132.24</b></td></tr></tbody></table><p class="small">Estimates from the Solar Village proposal. Not a price offer.</p>'),
 page('<div style="height:2mm"></div><h2>Upcoming house designs</h2><div class="gold"></div><div class="g3">'
   + '<div>' + img('design-2bed-bungalow.jpg', 'hero" style="height:auto;object-fit:contain;border:1px solid #e2e7e3', '') + '<div class="cap">2 bedroom bungalow, 40 ft &times; 35 ft: 2 en-suite bedrooms, living, dining, kitchen, store, porch.</div></div>'
   + '<div>' + img('design-4bed-duplex.jpg', 'hero" style="height:auto;object-fit:contain;border:1px solid #e2e7e3', '') + '<div class="cap">4 bedroom storey house, 40 ft &times; 50 ft: 4 bedrooms, 4 bathrooms, hall, kitchen, store, balcony.</div></div>'
   + '<div>' + img('design-3bed-plan.jpg', 'hero" style="height:auto;object-fit:contain;border:1px solid #e2e7e3', '') + '<div class="cap">3 bedroom single-storey plan, 40 ft &times; 50 ft plot: en-suites, guest WC, living hall, kitchen, pantry.</div></div></div>'
   + '<div class="g2" style="margin-top:6px">' + img('design-bungalow-exterior.jpg', 'hero" style="height:62mm', '') + img('design-3bed-bungalow.jpg', 'hero" style="height:62mm;object-position:center 30%', '') + '</div><div class="cap">Bungalow exterior and a 3 bedroom bungalow design.</div>'
   + '<div class="note">Design concepts. Layouts, sizes and finishes may change before building starts. Layouts can be customised to the number of bedrooms you need. Ask us for current terms.</div>'),
])

docs['Communal-Pot-and-Mortgage-Brochure'] = document('Communal Pot and Mortgage Options', [
 page(band('Two ways to pay', 'Communal Pot &amp; Mortgage Options', 'Our group payment system, or a bank mortgage through our partner banks.')
   + '<h2>How the Communal Pot works</h2><div class="gold"></div><p>A Communal Pot is one third-party bank account. All applicants are put into one or two pots and pay their 30% advance into one account. EU-AFRIC Technologies Ltd comes up with the remaining 70% of the value of the property.</p><ul class="tick"><li>If you cannot pay the 30% in one go, you have 6 to 8 months to pay it in instalments</li><li>You then make monthly contributions until the property is paid off, with no interest</li><li>You may use the property meanwhile, but the necessary documents are held until it is fully paid</li></ul>'
   + '<h2>Who it is for</h2><div class="gold"></div><ul class="tick"><li>Disqualified from the bank assessment</li><li>Blacklisted or with a bad credit record</li><li>Freelance workers</li><li>People with a flexible income</li></ul>'
   + '<h2>Four divisions</h2><div class="gold"></div><div class="g2"><div class="card"><b>Division 1</b><br>You have a structure or foundation, not completed.</div><div class="card"><b>Division 2</b><br>You have land and plans ready to build.</div><div class="card"><b>Division 3</b><br>You want to renovate your property.</div><div class="card"><b>Division 4</b><br>You want us to buy land anywhere in Ghana and build.</div></div><p class="small" style="margin-top:4px">Each project takes 8 months to 1 year, depending on the division.</p>'),
 page('<div style="height:2mm"></div><h2>Advantages</h2><div class="gold"></div><ul class="tick"><li>Buildings planned with solar panels, fibre internet, water and electricity</li><li>Discounts on building materials through our partner, the sole agent in Ghana for Diamond cement, which mines its own sand and deals in iron rods</li><li>Gated community concept with recreational facilities in secured areas</li><li>Open to anyone with a passport</li><li>Easier, flexible payments with no interest</li></ul>'
   + '<h2>Financial model</h2><div class="gold"></div><p>Pay a 30% commitment fee before we build. When building starts, pay a minimum monthly amount in dollars or euros into the contribution pot until your house is built. You can keep to the minimum or pay more.</p>'
   + '<h2>Bank mortgage option</h2><div class="gold"></div><table><thead><tr><th>Partner bank</th><th class="n">Interest</th><th>Short term</th><th>Long term</th></tr></thead><tbody><tr><td><b>Fidelity</b></td><td class="n">2.9% per month</td><td>1 year</td><td>15 years</td></tr><tr><td><b>Stanbic</b></td><td class="n">3.09% per month</td><td>1 year</td><td>15 years</td></tr><tr><td><b>Republic</b></td><td class="n">3.10% per month</td><td>1 year</td><td>15 years</td></tr></tbody></table>'
   + '<ul class="tick"><li>The bank first does due diligence on every mortgage request, so you submit documents to the bank</li><li>If you qualify, the bank pre-finances 70% of the project and 30% comes from you</li><li>The bank opens an account for your mortgage payments, and you give it a payment order from your bank at origin</li></ul><div class="note">Rates are as supplied by the banks and are confirmed in each bank&rsquo;s own offer. Bank terms are indicative and subject to the bank&rsquo;s written approval.</div>'),
])

# ============================================================ PRICE LISTS
land_rows = ''.join(f'<tr><td><b>{n}</b></td><td>{r}</td><td class="n">{p}</td><td class="n">{pr}</td><td class="n">{ps}</td><td>{nt}</td></tr>' for n, r, p, pr, ps, nt in LAND)
docs['Land-Price-List'] = document('Land Price List', [page(band('Price list', 'Land for Sale in Ghana', f'Confirmed plots with prices per plot in Ghana cedis. As at {AS_AT}.')
   + f'<table><thead><tr><th>Location</th><th>Region</th><th class="n">Plots</th><th class="n">Price per plot (GH&cent;)</th><th class="n">Plot size</th><th>Notes</th></tr></thead><tbody>{land_rows}</tbody></table>'
   + '<p class="small">TBA means to be announced. More areas in the Western, Eastern and Central regions are to be announced.</p><div class="note">Prices can change. Please confirm availability and the current price with us before you decide. To reserve a plot, complete the Land Reservation Form and send it with a copy of your Ghana Card.</div>'
   + img('asenema-land-poster.jpg', 'hero" style="height:62mm', '') + '<div class="cap">Asenema, Okere District: 66 plots at GH&cent; 95,000 per plot, close to the Asenema waterfalls.</div>')])
docs['Teacher-Dabre-Price-List'] = document('Teacher Dabre Price List', [page(band('Price list', 'Teacher Dabre Housing Project', f'Monthly payment plans. Launched 4 December 2026. As at {AS_AT}.')
   + '<table><thead><tr><th>House type</th><th class="n">10-year plan (per month)</th><th class="n">15-year plan (per month)</th></tr></thead><tbody><tr><td><b>2 bedroom house</b></td><td class="n">GH&cent; 2,500.00</td><td class="n">GH&cent; 1,667.00</td></tr><tr><td><b>3 bedroom house</b></td><td class="n">GH&cent; 3,000.00</td><td class="n">GH&cent; 2,000.00</td></tr></tbody></table>'
   + '<h2>What this means</h2><div class="gold"></div><ul class="tick"><li>Rent, pay and own: you stay in the house while you pay and own it when you finish. It is not a mortgage.</li><li>Houses in every district: storey buildings or bungalows, depending on land</li><li>Open to teachers. Couples who are teachers can buy one house together</li><li>Teachers within five years of retirement can join and continue paying after they retire</li><li>If a teacher does not finish before retirement, their children or grandchildren can continue paying and the house becomes theirs</li><li>Defaulting means the house is taken and given to another person who can pay</li></ul>'
   + '<div class="note">Amounts are monthly payments in Ghana cedis. This is a summary of the project terms. Ask us for the current terms.</div>')])
docs['Homes-and-Solar-Price-List'] = document('Homes and Solar Price List', [page(band('Estimates', 'Solar Village &amp; Home Solar', f'US dollar estimates. As at {AS_AT}.')
   + '<h2>Solar Village: estimated cost per home (proposed project)</h2><div class="gold"></div><table><thead><tr><th>Item</th><th class="n">2 Bedroom</th><th class="n">3 Bedroom</th><th class="n">4 Bedroom</th></tr></thead><tbody><tr><td>Cost of building</td><td class="n">59,944.73</td><td class="n">81,649.23</td><td class="n">98,480.84</td></tr><tr><td>Solar power (10KV)</td><td class="n">17,992.40</td><td class="n">17,992.40</td><td class="n">17,992.40</td></tr><tr><td>Furnishing</td><td class="n">34,734.80</td><td class="n">34,734.80</td><td class="n">34,734.80</td></tr><tr><td>Drains and roads</td><td class="n">8,924.20</td><td class="n">8,924.20</td><td class="n">8,924.20</td></tr><tr><td><b>Total</b></td><td class="n"><b>121,596.13</b></td><td class="n"><b>143,300.63</b></td><td class="n"><b>160,132.24</b></td></tr></tbody></table><p class="small">Source: revised Solar Village proposal. Estimates only, not a price offer.</p>'
   + '<h2>Example home solar system (grid-connected, solar only)</h2><div class="gold"></div><table><thead><tr><th>Item</th><th class="n">Example</th></tr></thead><tbody><tr><td>Solar PV system (4.95 kWp), inverter and installation</td><td class="n">$7,100</td></tr><tr><td>Battery storage</td><td class="n">Add later</td></tr><tr><td><b>Total, turnkey, excluding VAT</b></td><td class="n"><b>$7,100</b></td></tr><tr><td>Price per kWp installed</td><td class="n">$1,433.77</td></tr><tr><td>Approximate solar power per year</td><td class="n">7,000 kWh</td></tr></tbody></table>'
   + '<p>Includes home visit and energy check, system design and engineering, premium panels and inverter, mounting, cabling and protection, installation and commissioning, monitoring on your phone and local after-sales support.</p><div class="note">Example configuration from our partner EWIA. Without a battery the system switches off during grid outages for safety. Final price after a site survey. US dollars, excluding VAT.</div>'
   + '<h2>Block factory</h2><div class="gold"></div><p>Solid 5-inch, solid 6-inch, hollow 6-inch, solid/hollow 9-inch and decorative glass 7.5-inch blocks. Block prices are given in a written quote. Ask us for the current price.</p>')])

# ============================================================ FORMS
def form(title, sub, parts): return document(title, [page(form_head(title, sub) + ''.join(p for p in parts[0]), True)] + [page(''.join(p for p in pg), True) for pg in parts[1:]])
docs['Client-Application-Form'] = form('Client Application Form', 'Please print clearly in block letters and attach a copy of your Ghana Card (front and back).', [[
  identity_block(), nok_block(2),
  sec('3. What do you need from us?'), '<p>' + chk('Land purchase', 'Building project', 'Solar', 'Solar Village', 'Teacher Dabre Housing', 'Communal Pot', 'Block factory') + '</p>',
  row(3, 'Preferred location / region', 'Budget range', 'Agent referral code (if any)'), row(1, 'Tell us more about what you need', tall=True),
  declaration(4), office_use()]])
docs['Agent-Registration-Form'] = form('Agent Registration Form', 'For people and agencies who refer clients to EU-AFRIC. Attach a copy of your Ghana Card (front and back).', [[
  identity_block(),
  sec('2. Agency and experience'), row(3, 'Agency / company name (if any)', 'Business registration no. (if any)', 'TIN (if any)'), '<p>' + chk('Real estate agent', 'Independent agent', 'Company / agency', 'Other') + '</p>', row(2, 'Areas / regions you cover', 'Years of experience'),
  sec('3. Commission payment details'), row(3, 'Mobile money network and number', 'Bank name and branch', 'Account name and number'),
  sec('4. Two referees'), row(3, 'Referee 1: name', 'Phone', 'Relationship'), row(3, 'Referee 2: name', 'Phone', 'Relationship')],
 [nok_block(5), declaration(6, 'I agree to represent EU-AFRIC honestly, to give clients only the information EU-AFRIC has approved, and not to collect money on behalf of EU-AFRIC unless authorised in writing.'), office_use('&nbsp; Agent code issued: ____________')]])
docs['Staff-Information-Form'] = form('Staff Information Form', 'To be completed by every new or existing staff member. Attach a copy of your Ghana Card (front and back).', [[
  identity_block(),
  sec('2. Employment'), row(3, 'Position / job title', 'Department', 'Start date (DD / MM / YYYY)'), '<p>' + chk('Full time', 'Part time', 'Contract', 'Intern / national service') + '</p>',
  sec('3. Statutory and payroll details'), row(3, 'SSNIT number', 'Tax Identification Number (TIN)', 'Highest qualification'), row(3, 'Mobile money network and number', 'Bank name and branch', 'Account name and number')],
 [nok_block(4), declaration(5, 'I will keep clients&rsquo; personal data, including Ghana Card numbers, confidential and use it only for EU-AFRIC work.'), office_use('&nbsp; Staff no.: ____________')]])
docs['Teacher-Dabre-Application-Form'] = form('Teacher Dabre Housing Application', 'Rent, pay and own. One form per applicant. Attach a copy of your Ghana Card (front and back).', [[
  identity_block(),
  sec('2. Teaching details'), row(3, 'School', 'District', 'Region'), row(3, 'Staff ID', 'Years to retirement', 'Date of first appointment'),
  sec('3. Your house'), '<p>House type: ' + chk('2 bedroom', '3 bedroom') + ' &nbsp; Plan: ' + chk('10 years', '15 years') + ' &nbsp; Monthly: ' + chk('GH&cent; 2,500', 'GH&cent; 1,667', 'GH&cent; 3,000', 'GH&cent; 2,000') + '</p>', row(2, 'District where you want your house', 'Preferred building type (storey / bungalow)')],
 [sec('4. Joint applicant (only if both of you are teachers and are buying one house together)'), row(2, 'Full name', 'Ghana Card number (GHA-000000000-0)'), row(3, 'Relationship', 'Phone number', 'School and district'), row(1, 'Residential address', tall=True),
  nok_block(5), declaration(6, 'I understand that I stay in the house until I finish paying and then own it, that this is not a mortgage, and that defaulting means the house is given to another person who can pay.'), office_use()]])
docs['Land-Reservation-Form'] = form('Land Reservation Form', 'To reserve a plot. Attach a copy of your Ghana Card (front and back). Availability and price are confirmed by EU-AFRIC.', [[
  identity_block(),
  sec('2. The land'), row(3, 'Location (e.g. Asenema, Odoyefe)', 'Number of plots', 'Price per plot confirmed (GH&cent;)'), '<p>Payment: ' + chk('Full payment', 'Installments') + '</p>', row(2, 'Name to appear on the documents', 'Agent referral code (if any)')],
 [nok_block(3), declaration(4, 'I understand that a plot is reserved only after EU-AFRIC confirms it in writing and receives the agreed payment.'), office_use('&nbsp; Plot no.: ____________')]])

with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page()
    for name, htmldoc in docs.items():
        f = os.path.join(TMP, name + '.html'); open(f, 'w').write(htmldoc)
        pg.goto('file://' + f); pg.wait_for_timeout(300)
        pg.pdf(path=os.path.join(OUT, name + '.pdf'), format='A4', print_background=True, margin={'top': '0', 'bottom': '0', 'left': '0', 'right': '0'})
        print('built', name)
    b.close()
