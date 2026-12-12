# Shared building blocks for the EU-AFRIC brochures, price lists and forms (HTML -> PDF with Chromium).
import os, html
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
IMG = 'file://' + ROOT + '/img/'
AS_AT = '12 December 2026'
PHONES = '+233 24 075 8924 &middot; +233 55 447 8701'
CSS = '''
@page{size:A4;margin:0}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font:10.2pt/1.45 "Fira Sans","DejaVu Sans",Arial,sans-serif;color:#1f2527;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3{font-family:"Bitter","DejaVu Serif",Georgia,serif;margin:0;color:#0a3a23;line-height:1.15}
h1{font-size:27pt}h2{font-size:15pt;margin:14px 0 6px}h3{font-size:11.5pt;margin:10px 0 4px}
p{margin:0 0 6px}
.page{width:210mm;height:297mm;position:relative;overflow:hidden;page-break-after:always;padding:14mm 14mm 22mm}
.page:last-child{page-break-after:auto}
.band{background:#0a3a23;color:#fff;padding:14mm;margin:-14mm -14mm 8mm;position:relative}
.band h1{color:#fff;margin-top:8px}.band .sub{color:#dcebe1;font-size:12pt;margin-top:8px;max-width:150mm}
.band .eb{color:#f1c64a;letter-spacing:.16em;text-transform:uppercase;font-size:8pt;font-weight:700}
.logo{background:#fff;border-radius:8px;padding:5px 9px;display:inline-block}.logo img{height:15mm;display:block}
.hero{width:100%;height:78mm;object-fit:cover;border-radius:8px;border:2px solid #d4a017}
.cap{font-size:7.5pt;color:#566063;margin:3px 0 8px}
.gold{height:3px;background:#d4a017;margin:6px 0 10px;width:46px;border-radius:2px}
.g2{display:grid;grid-template-columns:1fr 1fr;gap:10px 14px}.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.card{border:1px solid #e2e7e3;border-radius:8px;padding:8px 10px;background:#f7f9f6}
.card b{color:#0a3a23}
ul{margin:4px 0 8px;padding-left:15px}li{margin:2px 0}
ul.tick{list-style:none;padding:0}ul.tick li{padding-left:15px;position:relative}ul.tick li:before{content:"";position:absolute;left:1px;top:.45em;width:8px;height:4px;border-left:2px solid #d4a017;border-bottom:2px solid #d4a017;transform:rotate(-45deg)}
table{border-collapse:collapse;width:100%;font-size:9.2pt;margin:6px 0}
th{background:#0a3a23;color:#fff;text-align:left;padding:5px 7px}td{padding:5px 7px;border-bottom:1px solid #e2e7e3;vertical-align:top}
td.n,th.n{text-align:right;white-space:nowrap}
tr:nth-child(even) td{background:#f7f9f6}
.note{border-left:3px solid #d4a017;background:#fff8e3;padding:6px 9px;font-size:8.6pt;color:#4a3a00;margin:8px 0}
.price{font:700 17pt "Bitter",serif;color:#0f5a36}
.foot{position:absolute;left:0;right:0;bottom:0;background:#252b2e;color:#cfd6d2;font-size:7.6pt;padding:5mm 14mm;border-top:3px solid #d4a017;display:flex;justify-content:space-between;gap:8px}
.foot b{color:#f1c64a}
.tag{display:inline-block;background:#d4a017;color:#1b1b1b;font-weight:700;font-size:7pt;letter-spacing:.08em;text-transform:uppercase;padding:2px 7px;border-radius:99px}
/* forms */
.ft{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #d4a017;padding-bottom:6px;margin-bottom:8px}
.ft h1{font-size:17pt}.ft .logo img{height:11mm}
.sec{background:#0a3a23;color:#fff;font-weight:700;padding:3px 8px;margin:9px 0 5px;font-size:9pt;letter-spacing:.05em;text-transform:uppercase}
.row{display:grid;gap:8px 12px;margin:0 0 5px}.c2{grid-template-columns:1fr 1fr}.c3{grid-template-columns:1fr 1fr 1fr}.c1{grid-template-columns:1fr}
.fld{border-bottom:1px solid #566063;min-height:7.2mm;position:relative;padding-top:7px}
.fld span{position:absolute;left:0;top:0;font-size:6.9pt;color:#566063;text-transform:uppercase;letter-spacing:.04em}
.fld.tall{min-height:13mm}
.boxes{display:flex;align-items:flex-end;gap:2px;font-size:7pt;color:#566063}
.boxes i{display:inline-block;width:5.2mm;height:6.4mm;border:1px solid #566063;margin-right:0}
.boxes u{text-decoration:none;font-weight:700;color:#0a3a23;padding:0 2px 1px;font-size:9pt}
.chk{display:inline-block;margin-right:12px;font-size:9pt}.chk:before{content:"";display:inline-block;width:3.2mm;height:3.2mm;border:1px solid #1f2527;margin-right:4px;vertical-align:-2px}
.small{font-size:8pt;color:#566063}
.office{border:1.5px dashed #566063;padding:6px 9px;margin-top:9px;font-size:8.2pt}
'''
def foot():
    return f'<div class="foot"><div><b>EU-AFRIC Technologies Ltd</b> &middot; C.C. Lokko Street 4, East Legon, Accra, Ghana</div><div>{PHONES} &middot; info@eatl.co.com &middot; eatl.co.com</div></div>'
def logo():
    return f'<span class="logo"><img src="{IMG}logo.png"></span>'
def band(eyebrow, title, sub=''):
    return f'<div class="band">{logo()}<div class="eb" style="margin-top:10px">{eyebrow}</div><h1>{title}</h1>' + (f'<div class="sub">{sub}</div>' if sub else '') + '</div>'
def page(body, footer=True):
    return f'<div class="page">{body}{foot() if footer else ""}</div>'
def document(title, pages):
    return f'<!doctype html><html><head><meta charset="utf-8"><title>{html.escape(title)}</title><style>{CSS}</style></head><body>{"".join(pages)}</body></html>'
def img(name, cls='hero', alt=''):
    return f'<img class="{cls}" src="{IMG}{name}" alt="{html.escape(alt)}">'
# ---- form helpers
def fld(label, tall=False): return f'<div class="fld{" tall" if tall else ""}"><span>{label}</span></div>'
def row(n, *labels, tall=False): return f'<div class="row c{n}">' + ''.join(fld(l, tall) for l in labels) + '</div>'
def ghana_card(strict=True):
    boxes = '<div class="boxes"><u>GHA</u>-' + '<i></i>'*9 + '-<i></i></div>'
    return f'<div class="row c2"><div class="fld"><span>{("Ghana Card number (required)" if strict else "Ghana Card number (if you have one)")} &nbsp; GHA-000000000-0</span><div style="margin-top:7px">{boxes}</div></div>{fld("Date of birth (DD / MM / YYYY)")}</div>{"" if strict else row(2, "If no Ghana Card: passport or other ID type", "ID number")}'
def sec(t): return f'<div class="sec">{t}</div>'
def chk(*items): return ''.join(f'<span class="chk">{i}</span>' for i in items)
def form_head(title, sub):
    return f'<div class="ft"><div><h1>{title}</h1><div class="small">{sub}</div></div>{logo()}</div>'
def identity_block(strict=True):
    return (sec('1. Personal and identity details (all fields are required)' if strict else '1. Personal details (the Ghana Card is optional; the address is required)') +
        row(2, 'Full name (as on Ghana Card)' if strict else 'Full name (as on your ID)', 'Other names / aliases (if any)') + ghana_card(strict) +
        row(3, 'Nationality', 'Gender', 'Occupation') +
        row(1, 'Residential address (house number, street, area, town / city)', tall=True) +
        row(3, 'Ghana Post digital address (e.g. GA-123-4567)', 'Postal address', 'Country of residence') +
        row(3, 'Phone number', 'WhatsApp number', 'Email address'))
def nok_block(n=2):
    return (sec(f'{n}. Next of kin / emergency contact') + row(3, 'Full name', 'Relationship', 'Phone number') + row(1, 'Address of next of kin'))
def declaration(n, extra='', strict=True):
    return (sec(f'{n}. Declaration and consent') +
      '<p class="small">I confirm that the information given is true and complete and that the identification number above (if given) is my own. I agree that EU-AFRIC Technologies Ltd may keep and use my personal data to process this application and to contact me, in line with its Privacy Policy (eatl.co.com/privacy.html) and the Data Protection Act, 2012 (Act 843). ' + extra + '</p>' +
      row(3, 'Signature or thumbprint', 'Full name in capitals', 'Date (DD / MM / YYYY)', tall=True))
def office_use(extra='', strict=True):
    return f'<div class="office"><b>For office use only.</b> Reference no.: ____________ &nbsp; Received by: ______________ &nbsp; Date: ____________<br>Original ID sighted and number checked: {chk("Yes","No")} &nbsp; Copy of ID (front and back) attached: {chk("Yes","No")} {extra}</div>'
